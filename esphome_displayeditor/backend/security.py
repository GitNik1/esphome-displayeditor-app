"""Ingress boundary and small in-memory API rate limiter."""

from __future__ import annotations

import threading
import time
from collections import defaultdict, deque
from dataclasses import dataclass


@dataclass(frozen=True)
class RateLimitDecision:
    allowed: bool
    retry_after: int = 0


class RateLimiter:
    """Sliding-window limits for one single-process app instance."""

    def __init__(
        self,
        read_limit: int,
        write_limit: int,
        window_seconds: int = 60,
        *,
        asset_limit: int | None = None,
    ) -> None:
        self.read_limit = read_limit
        self.write_limit = write_limit
        #: Image/font reads get their own, larger budget: a page full of
        #: images (or an animated image's frames) must not use up the
        #: budget that saving and loading depend on.
        self.asset_limit = asset_limit if asset_limit is not None else 5 * read_limit
        self.window_seconds = window_seconds
        self._requests: dict[tuple[str, str], deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()
        self._next_sweep: float | None = None

    def _sweep(self, cutoff: float) -> None:
        """Drop every bucket whose newest request has left the window.

        Identities are keyed by client address on the unauthenticated MCP
        pre-auth limiter, so without this every address that ever knocked
        kept its entry for the life of the process. Runs at most once per
        window, so its cost stays proportional to the identities active in
        roughly the last two windows. Caller holds the lock."""
        stale = [key for key, queue in self._requests.items() if not queue or queue[-1] <= cutoff]
        for key in stale:
            del self._requests[key]

    def check(
        self,
        identity: str,
        *,
        write: bool,
        asset: bool = False,
        now: float | None = None,
    ) -> RateLimitDecision:
        timestamp = time.monotonic() if now is None else now
        buckets = [("asset", self.asset_limit)] if asset else [("api", self.read_limit)]
        if write:
            buckets.append(("write", self.write_limit))

        cutoff = timestamp - self.window_seconds
        with self._lock:
            if self._next_sweep is None or timestamp >= self._next_sweep:
                self._sweep(cutoff)
                self._next_sweep = timestamp + self.window_seconds
            queues: list[tuple[deque[float], int]] = []
            for bucket, limit in buckets:
                queue = self._requests[(identity, bucket)]
                while queue and queue[0] <= cutoff:
                    queue.popleft()
                if len(queue) >= limit:
                    retry_after = max(1, int(self.window_seconds - (timestamp - queue[0]) + 0.999))
                    return RateLimitDecision(False, retry_after)
                queues.append((queue, limit))
            for queue, _limit in queues:
                queue.append(timestamp)
        return RateLimitDecision(True)
