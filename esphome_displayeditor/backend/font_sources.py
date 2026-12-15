"""Safe, explicit downloads for versioned web-font revisions."""

from __future__ import annotations

import hashlib
import ipaddress
import io
import re
import socket
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from urllib.parse import urljoin, urlsplit

import requests
from fontTools.ttLib import TTFont, TTLibError
from requests.adapters import HTTPAdapter
from urllib3.connection import HTTPConnection, HTTPSConnection
from urllib3.connectionpool import HTTPConnectionPool, HTTPSConnectionPool
from urllib3.exceptions import ConnectTimeoutError, NameResolutionError, NewConnectionError
from urllib3.util.connection import create_connection

from .errors import ApiError
from .filesystem import FilesystemBackend


_FONT_MAGICS = (b"\x00\x01\x00\x00", b"OTTO", b"true", b"typ1")
_SAFE_ID = re.compile(r"[^A-Za-z0-9_-]+")

#: The MDI webfont this add-on vendors for the "mdi_local" option - lets the
#: icon catalog preview and the "Add MDI icons" pin both work with no
#: internet access. Lives under frontend/, not backend/, so the exact same
#: file is also reachable by the browser (frontend/ is mounted as static
#: files) without a second copy to keep in sync.
BUNDLED_MDI_FONT_PATH = (
    Path(__file__).resolve().parent.parent / "frontend" / "vendor" / "materialdesignicons-webfont.ttf"
)
#: Same check as designer_core/yamlexport.py's _is_mdi_webfont_url() -
#: duplicated rather than imported, since that module is a verbatim,
#: desktop-shared copy and this is an add-on-only concern.
_MDI_WEBFONT_PATTERN = re.compile(r"materialdesignicons-webfont\.ttf(\?.*)?$", re.IGNORECASE)


def is_mdi_webfont_url(url: str) -> bool:
    return bool(_MDI_WEBFONT_PATTERN.search(str(url or "").strip()))


class _UnsafeFontHost(Exception):
    """A font host resolved to an address outside the public internet.

    Deliberately not an OSError: urllib3 and requests wrap OSErrors into
    their own connection errors, while this one has to reach
    FontSourceService unchanged so it can be reported as a 422.
    """


def _resolve_public(host: str, port: int | None) -> list[str]:
    """Resolve ``host`` and return its addresses, refusing every result
    unless all of them are global. Name-resolution failures propagate as
    OSError (socket.gaierror)."""
    infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    if not infos:
        raise socket.gaierror("Font host could not be resolved.")
    addresses: list[str] = []
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0].split("%", 1)[0])
        except ValueError as exc:
            raise _UnsafeFontHost("Font host resolved to an invalid address.") from exc
        if not ip.is_global:
            raise _UnsafeFontHost("Private or local font hosts are not allowed.")
        if str(ip) not in addresses:
            addresses.append(str(ip))
    return addresses


def _connect_public(connection: HTTPConnection):
    """Open the socket for one urllib3 connection to a checked address.

    Checking the host once before the request is not enough: urllib3 would
    resolve the name a second time to connect, and a DNS server that
    answers with a public address first and a private one second (DNS
    rebinding) would steer the download into the local network. Here the
    name is resolved exactly once, every address is checked, and the socket
    is opened to the checked IP literal. TLS still verifies the certificate
    against the original host name, which urllib3 keeps on the connection.
    """
    host = getattr(connection, "_dns_host", connection.host)
    try:
        addresses = _resolve_public(host, connection.port)
    except socket.gaierror as exc:
        raise NameResolutionError(connection.host, connection, exc) from exc
    except OSError as exc:
        raise NewConnectionError(
            connection, f"Failed to establish a new connection: {exc}"
        ) from exc

    failure: Exception | None = None
    for address in addresses:
        try:
            sock = create_connection(
                (address, connection.port),
                connection.timeout,
                source_address=connection.source_address,
                socket_options=connection.socket_options,
            )
        except TimeoutError as exc:
            failure = ConnectTimeoutError(
                connection,
                f"Connection to {connection.host} timed out. (connect timeout={connection.timeout})",
            )
            failure.__cause__ = exc
        except OSError as exc:
            failure = NewConnectionError(
                connection, f"Failed to establish a new connection: {exc}"
            )
            failure.__cause__ = exc
        else:
            return sock
    raise failure or NewConnectionError(connection, "Font host has no address.")


class _PublicHTTPConnection(HTTPConnection):
    def _new_conn(self):
        return _connect_public(self)


class _PublicHTTPSConnection(HTTPSConnection):
    def _new_conn(self):
        return _connect_public(self)


class _PublicHTTPConnectionPool(HTTPConnectionPool):
    ConnectionCls = _PublicHTTPConnection


class _PublicHTTPSConnectionPool(HTTPSConnectionPool):
    ConnectionCls = _PublicHTTPSConnection


class _PublicOnlyAdapter(HTTPAdapter):
    """Transport adapter whose connections only ever reach global addresses."""

    def init_poolmanager(self, *args, **kwargs) -> None:
        super().init_poolmanager(*args, **kwargs)
        self.poolmanager.pool_classes_by_scheme = {
            "http": _PublicHTTPConnectionPool,
            "https": _PublicHTTPSConnectionPool,
        }


def _public_only_session() -> requests.Session:
    session = requests.Session()
    adapter = _PublicOnlyAdapter()
    session.mount("http://", adapter)
    session.mount("https://", adapter)
    return session


class FontSourceService:
    """Check and download public HTTP(S) font sources on user request.

    Redirect targets and every resolved address are checked before each
    request, and the default session connects only to addresses it has
    checked itself (see ``_connect_public``), so DNS rebinding between the
    check and the connection cannot reach the local network. Environment
    proxy settings are intentionally ignored so a configured proxy cannot
    turn this endpoint into an internal-network request primitive.
    """

    def __init__(
        self,
        filesystem: FilesystemBackend,
        *,
        max_size: int,
        session: requests.Session | None = None,
    ) -> None:
        self.filesystem = filesystem
        self.max_size = min(max(int(max_size), 64 * 1024), 16 * 1024 * 1024)
        self.session = session or _public_only_session()
        self.session.trust_env = False

    @staticmethod
    def _validate_url(url: str) -> str:
        parsed = urlsplit(str(url).strip())
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            raise ApiError("invalid_font_url", "Font URL must use http or https.", 422)
        if parsed.username or parsed.password:
            raise ApiError("invalid_font_url", "Font URL must not contain credentials.", 422)
        try:
            port = parsed.port
        except ValueError as exc:
            raise ApiError("invalid_font_url", "Font URL contains an invalid port.", 422) from exc
        try:
            _resolve_public(parsed.hostname, port)
        except _UnsafeFontHost as exc:
            raise ApiError("invalid_font_url", str(exc), 422) from exc
        except OSError as exc:
            raise ApiError("font_source_unavailable", "Font host could not be resolved.", 502) from exc
        return parsed.geturl()

    def _request(self, method: str, url: str, *, headers: dict[str, str] | None = None, stream: bool = False):
        current = url
        for _ in range(6):
            current = self._validate_url(current)
            try:
                response = self.session.request(
                    method,
                    current,
                    headers=headers or {},
                    allow_redirects=False,
                    stream=stream,
                    timeout=(8, 30),
                )
            except _UnsafeFontHost as exc:
                # The name resolved differently at connect time than during
                # _validate_url (DNS rebinding); nothing was sent.
                raise ApiError("invalid_font_url", str(exc), 422) from exc
            except requests.RequestException as exc:
                raise ApiError("font_source_unavailable", "Font source could not be reached.", 502) from exc
            if response.status_code not in {301, 302, 303, 307, 308}:
                return response, current
            location = response.headers.get("Location", "").strip()
            response.close()
            if not location:
                raise ApiError("font_source_unavailable", "Font source returned an invalid redirect.", 502)
            current = urljoin(current, location)
        raise ApiError("font_source_unavailable", "Font source redirected too often.", 502)

    @staticmethod
    def _metadata(response, final_url: str) -> dict:
        size = response.headers.get("Content-Length", "")
        try:
            parsed_size = max(0, int(size))
        except (TypeError, ValueError):
            parsed_size = 0
        return {
            "url": final_url,
            "etag": response.headers.get("ETag", "").strip(),
            "last_modified": response.headers.get("Last-Modified", "").strip(),
            "size": parsed_size,
            "checked_at": datetime.now(timezone.utc).isoformat(),
        }

    def check(
        self,
        url: str,
        *,
        etag: str = "",
        last_modified: str = "",
        sha256: str = "",
    ) -> dict:
        headers: dict[str, str] = {}
        if etag:
            headers["If-None-Match"] = etag
        if last_modified:
            headers["If-Modified-Since"] = last_modified
        response, final_url = self._request("HEAD", url, headers=headers)
        try:
            if response.status_code == 304:
                return {"changed": False, **self._metadata(response, final_url)}
            if response.status_code in {405, 501} or response.status_code >= 400:
                # Some raw/CDN endpoints do not implement useful HEAD
                # semantics. A bounded GET provides a deterministic fallback.
                response.close()
                downloaded = self._download(url)
                return {
                    "changed": not sha256 or downloaded["sha256"] != sha256,
                    **{key: downloaded[key] for key in ("url", "etag", "last_modified", "size", "checked_at", "sha256")},
                }
            metadata = self._metadata(response, final_url)
            current_etag = metadata["etag"]
            current_modified = metadata["last_modified"]
            if etag and current_etag:
                changed = etag != current_etag
            elif last_modified and current_modified:
                changed = last_modified != current_modified
            else:
                downloaded = self._download(url)
                return {
                    "changed": not sha256 or downloaded["sha256"] != sha256,
                    **{key: downloaded[key] for key in ("url", "etag", "last_modified", "size", "checked_at", "sha256")},
                }
            return {"changed": changed, **metadata, "sha256": sha256}
        finally:
            response.close()

    def _download(self, url: str) -> dict:
        response, final_url = self._request("GET", url, stream=True)
        try:
            if response.status_code >= 400:
                raise ApiError("font_source_unavailable", "Font source returned an error.", 502)
            declared = response.headers.get("Content-Length", "")
            try:
                if declared and int(declared) > self.max_size:
                    raise ApiError("file_too_large", "Font exceeds the configured download limit.", 413)
            except ValueError:
                pass
            chunks: list[bytes] = []
            size = 0
            digest = hashlib.sha256()
            for chunk in response.iter_content(64 * 1024):
                if not chunk:
                    continue
                size += len(chunk)
                if size > self.max_size:
                    raise ApiError("file_too_large", "Font exceeds the configured download limit.", 413)
                digest.update(chunk)
                chunks.append(chunk)
            content = b"".join(chunks)
            if not content.startswith(_FONT_MAGICS):
                raise ApiError("invalid_font", "Downloaded source is not a TrueType/OpenType font.", 422)
            metadata = self._metadata(response, final_url)
            metadata.update(content=content, size=size, sha256=digest.hexdigest())
            return metadata
        finally:
            response.close()

    def update(self, font_id: str, url: str) -> dict:
        downloaded = self._download(url)
        safe_id = _SAFE_ID.sub("_", str(font_id).strip()).strip("_-") or "font"
        source_suffix = PurePosixPath(urlsplit(downloaded["url"]).path).suffix.lower()
        suffix = ".otf" if source_suffix == ".otf" or downloaded["content"].startswith(b"OTTO") else ".ttf"
        name = f"{safe_id[:63]}-{downloaded['sha256'][:12]}{suffix}"
        stored = self.filesystem.write_font_asset(name, downloaded.pop("content"), max_size=self.max_size)
        return {**downloaded, "path": stored["path"]}

    def pin_bundled_mdi(self, font_id: str, url: str) -> dict:
        """Same result shape as update(), but copies the MDI font this
        add-on already ships instead of reaching out to GitHub - the
        "mdi_local" option's whole point is that this step needs no
        internet access at all. `url` is recorded as-is (the frontend's
        MDI_WEBFONT_URL) purely for the font source metadata shown in the
        UI - it is never actually fetched here."""
        try:
            content = BUNDLED_MDI_FONT_PATH.read_bytes()
        except OSError as exc:
            raise ApiError(
                "font_source_unavailable", "Bundled MDI font is missing from this add-on build.", 500,
            ) from exc
        digest = hashlib.sha256(content).hexdigest()
        safe_id = _SAFE_ID.sub("_", str(font_id).strip()).strip("_-") or "font"
        name = f"{safe_id[:63]}-{digest[:12]}.ttf"
        stored = self.filesystem.write_font_asset(name, content, max_size=self.max_size)
        return {
            "url": url,
            "etag": "",
            "last_modified": "",
            "size": len(content),
            "checked_at": datetime.now(timezone.utc).isoformat(),
            "sha256": digest,
            "path": stored["path"],
        }

    def glyph_coverage(self, path: str, codepoints: list[int]) -> dict:
        """Report whether requested Unicode codepoints exist in a local font."""
        content, content_type = self.filesystem.read_asset(path)
        if content_type not in {"font/ttf", "font/otf"}:
            raise ApiError("invalid_font", "Selected asset is not a font.", 422)
        try:
            font = TTFont(io.BytesIO(content), lazy=True)
            cmap = set((font.getBestCmap() or {}).keys())
        except (TTLibError, OSError, ValueError) as exc:
            raise ApiError("invalid_font", "Font character table could not be read.", 422) from exc
        finally:
            if "font" in locals():
                font.close()
        available = [value for value in codepoints if value in cmap]
        missing = [value for value in codepoints if value not in cmap]
        return {
            "path": path,
            "available": available,
            "missing": missing,
            "available_count": len(available),
            "missing_count": len(missing),
        }
