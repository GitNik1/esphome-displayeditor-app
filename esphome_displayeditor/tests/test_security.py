from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path

from fastapi.testclient import TestClient

from backend.app import create_app
from backend.security import RateLimiter
from backend.settings import Settings, capabilities


def make_settings(
    tmp_path: Path,
    *,
    default_role: str = "viewer",
    user_roles: tuple[tuple[str, str], ...] = (),
    read_only: bool = False,
    api_limit: int = 240,
    write_limit: int = 60,
) -> Settings:
    config_root = tmp_path / "esphome"
    config_root.mkdir()
    (config_root / "display.yaml").write_text(
        "esphome:\n  name: display\n", encoding="utf-8"
    )
    return Settings(
        access_level="read" if read_only else "write",
        max_file_size=1024 * 1024,
        protect_sensitive_paths=True,
        config_root=config_root,
        data_root=tmp_path / "data",
        default_role=default_role,
        user_roles=user_roles,
        api_rate_limit_per_minute=api_limit,
        write_rate_limit_per_minute=write_limit,
    )


def test_hierarchical_role_capabilities(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)

    assert capabilities(settings, "viewer")["configuration.read"]
    assert not capabilities(settings, "viewer")["configuration.write_draft"]
    assert capabilities(settings, "editor")["configuration.write_draft"]
    assert not capabilities(settings, "editor")["configuration.publish"]
    assert capabilities(settings, "publisher")["configuration.publish"]
    assert not capabilities(settings, "publisher")["audit.read"]
    assert capabilities(settings, "administrator")["audit.read"]
    assert capabilities(settings, "viewer")["device.states"]
    assert not capabilities(settings, "viewer")["device.manage"]
    assert capabilities(settings, "administrator")["device.manage"]
    assert not capabilities(settings, "administrator")["device.control"]
    assert not capabilities(settings, "viewer")["mcp.read"]
    assert not capabilities(settings, "viewer")["mcp.manage"]
    assert capabilities(settings, "administrator")["mcp.manage"]


def test_mcp_capability_is_opt_in_and_read_only(tmp_path: Path) -> None:
    settings = replace(
        make_settings(tmp_path),
        mcp_mode="lan",
        mcp_access_token="a" * 32,
    )

    assert capabilities(settings, "viewer")["mcp.read"]
    assert not capabilities(settings, "administrator")["mcp.write"]

    writable = replace(settings, mcp_access="project_write")
    assert not capabilities(writable, "viewer")["mcp.write"]
    assert capabilities(writable, "editor")["mcp.write"]
    assert not capabilities(
        replace(writable, access_level="read"), "administrator"
    )["mcp.write"]


def test_read_access_level_overrides_administrator_role(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, default_role="administrator", read_only=True)

    granted = capabilities(settings, "administrator")
    assert granted["configuration.read"]
    assert not granted["configuration.write_draft"]
    assert not granted["configuration.publish"]


def test_none_access_level_disables_filesystem_but_keeps_runtime(tmp_path: Path) -> None:
    settings = replace(
        make_settings(tmp_path, default_role="administrator"),
        access_level="none",
    )
    granted = capabilities(settings, "administrator")
    assert not granted["configuration.list"]
    assert not granted["configuration.read"]
    assert granted["device.info"]

    client = TestClient(create_app(settings, serve_frontend=False))
    denied = client.get(
        "/api/v1/configurations", headers={"X-Remote-User-Id": "admin"}
    )
    assert denied.status_code == 403
    assert denied.json()["error"] == "capability_unavailable"


def test_user_assignment_overrides_default_role(tmp_path: Path) -> None:
    settings = make_settings(
        tmp_path,
        default_role="viewer",
        user_roles=(("editor-id", "editor"), ("admin-id", "administrator")),
    )

    assert settings.role_for("unknown") == "viewer"
    assert settings.role_for("editor-id") == "editor"
    assert settings.role_for("admin-id") == "administrator"


def test_settings_load_role_assignments_and_limits(tmp_path: Path, monkeypatch) -> None:
    options = tmp_path / "options.json"
    options.write_text(
        json.dumps(
            {
                "default_role": "editor",
                "user_roles": [{"user_id": "publisher-id", "role": "publisher"}],
                "api_rate_limit_per_minute": 500,
                "write_rate_limit_per_minute": 25,
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("ESPHOME_OPTIONS_PATH", str(options))
    monkeypatch.setenv("ESPHOME_CONFIG_ROOT", str(tmp_path / "esphome-loaded"))
    monkeypatch.setenv("ESPHOME_DATA_ROOT", str(tmp_path / "data-loaded"))

    settings = Settings.load()

    assert settings.default_role == "editor"
    assert settings.role_for("publisher-id") == "publisher"
    assert settings.role_for("unknown") == "editor"
    assert settings.api_rate_limit_per_minute == 500
    assert settings.write_rate_limit_per_minute == 25


def test_invalid_options_fail_closed(tmp_path: Path, monkeypatch) -> None:
    options = tmp_path / "invalid-options.json"
    options.write_text(
        json.dumps(
            {
                "access_level": "unexpected",
                "default_role": "root",
                "api_rate_limit_per_minute": "broken",
                "write_rate_limit_per_minute": None,
                "runtime_provider": "unexpected",
                "mcp_mode": "public-internet",
                "mcp_access": "unrestricted",
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("ESPHOME_OPTIONS_PATH", str(options))

    settings = Settings.load()

    assert settings.access_level == "read"
    assert settings.default_role == "viewer"
    assert settings.api_rate_limit_per_minute == 240
    assert settings.write_rate_limit_per_minute == 60
    assert settings.runtime_provider == "disabled"
    assert settings.mcp_mode == "disabled"
    assert settings.mcp_access == "read_only"


def test_legacy_profile_options_are_migrated_to_access_level(tmp_path: Path, monkeypatch) -> None:
    """An instance configured before the profile/read_only/builder_provider
    consolidation must keep behaving the same way without a manual step."""
    options = tmp_path / "legacy-options.json"
    options.write_text(
        json.dumps({"profile": "full", "read_only": False, "builder_provider": "device_builder"}),
        encoding="utf-8",
    )
    monkeypatch.setenv("ESPHOME_OPTIONS_PATH", str(options))

    settings = Settings.load()

    assert settings.access_level == "write_with_builder"


def test_rate_limiter_has_separate_write_budget() -> None:
    limiter = RateLimiter(read_limit=4, write_limit=2, window_seconds=60)

    assert limiter.check("user", write=True, now=0).allowed
    assert limiter.check("user", write=True, now=1).allowed
    denied = limiter.check("user", write=True, now=2)
    assert not denied.allowed
    assert denied.retry_after == 58
    assert limiter.check("user", write=True, now=61).allowed


def test_rate_limiter_forgets_identities_once_their_window_has_passed() -> None:
    """The MCP pre-auth limiter is keyed by client address: one-off callers
    must not pile up for the life of the process."""
    limiter = RateLimiter(read_limit=2, write_limit=2, window_seconds=60)

    for address in range(500):
        assert limiter.check(f"host-{address}", write=True, now=1).allowed
    assert limiter.check("busy", write=False, now=50).allowed
    assert limiter.check("busy", write=False, now=55).allowed
    assert len(limiter._requests) == 1001

    # The next check after a full window sweeps the stale callers only.
    assert not limiter.check("busy", write=False, now=62).allowed
    assert set(limiter._requests) == {("busy", "api")}


def test_rate_limiter_gives_asset_reads_their_own_budget() -> None:
    """A page full of images - or a missing animated-image frame requested
    again and again - must not use up the budget saving depends on."""
    limiter = RateLimiter(read_limit=2, write_limit=2, window_seconds=60, asset_limit=3)

    for second in range(3):
        assert limiter.check("user", write=False, asset=True, now=second).allowed
    assert not limiter.check("user", write=False, asset=True, now=3).allowed
    assert limiter.check("user", write=True, now=4).allowed
    assert limiter.check("user", write=False, now=5).allowed


def test_asset_flood_does_not_block_writes(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, api_limit=2)
    client = TestClient(create_app(settings, serve_frontend=False),
                        headers={"X-Remote-User-Id": "user"})

    for _ in range(5):
        assert client.get("/api/v1/designer/assets/read/images/missing.png").status_code == 404
    assert client.put("/api/v1/configurations/display.yaml/draft",
                      json={"content": "esphome:\n  name: x\n"}).status_code != 429


def test_backend_enforces_roles_and_audits_denials(tmp_path: Path) -> None:
    settings = make_settings(
        tmp_path,
        user_roles=(
            ("editor-id", "editor"),
            ("publisher-id", "publisher"),
            ("admin-id", "administrator"),
        ),
    )
    client = TestClient(create_app(settings, serve_frontend=False))
    draft_url = "/api/v1/configurations/display.yaml/draft"

    viewer_capabilities = client.get(
        "/api/v1/capabilities", headers={"X-Remote-User-Id": "unknown"}
    ).json()
    assert viewer_capabilities["role"] == "viewer"
    assert not viewer_capabilities["capabilities"]["configuration.write_draft"]
    assert client.put(
        draft_url,
        headers={"X-Remote-User-Id": "unknown"},
        json={"content": "esphome:\n  name: forbidden\n"},
    ).status_code == 403

    saved = client.put(
        draft_url,
        headers={"X-Remote-User-Id": "editor-id"},
        json={"content": "esphome:\n  name: changed\n"},
    )
    assert saved.status_code == 200

    active = client.get("/api/v1/configurations/display.yaml").json()
    denied = client.post(
        "/api/v1/configurations/display.yaml/publish",
        headers={"X-Remote-User-Id": "editor-id"},
        json={"expected_revision": active["revision"]},
    )
    assert denied.status_code == 403
    assert denied.json()["details"]["required_role"] == "publisher"
    assert not capabilities(settings, "publisher")["firmware.upload"]

    assert client.get(
        "/api/v1/audit", headers={"X-Remote-User-Id": "editor-id"}
    ).status_code == 403
    events = client.get(
        "/api/v1/audit", headers={"X-Remote-User-Id": "admin-id"}
    ).json()["events"]
    assert any(event["action"] == "configuration.draft.save" for event in events)
    assert any(event["action"] == "authorization.denied" for event in events)


def test_api_rate_limit_returns_stable_429(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, api_limit=2)
    client = TestClient(create_app(settings, serve_frontend=False))

    assert client.get("/api/v1/health").status_code == 200
    assert client.get("/api/v1/health").status_code == 200
    denied = client.get("/api/v1/health")
    assert denied.status_code == 429
    assert denied.json()["error"] == "rate_limit_exceeded"
    assert int(denied.headers["Retry-After"]) >= 1


def test_production_app_rejects_non_ingress_source(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ESPHOME_CONFIG_ROOT", str(tmp_path / "esphome"))
    monkeypatch.setenv("ESPHOME_DATA_ROOT", str(tmp_path / "data"))
    monkeypatch.setenv("ESPHOME_OPTIONS_PATH", str(tmp_path / "missing-options.json"))
    (tmp_path / "esphome").mkdir()

    client = TestClient(create_app(serve_frontend=False))
    denied = client.get(
        "/api/v1/health", headers={"X-Remote-User-Id": "spoofed-admin"}
    )

    assert denied.status_code == 403
    assert denied.json()["error"] == "ingress_required"
    assert denied.headers["Cache-Control"] == "no-store"


def test_container_health_check_from_loopback_is_answered(tmp_path: Path, monkeypatch) -> None:
    """The Dockerfile HEALTHCHECK probes 127.0.0.1 from inside the container;
    it was refused like any other non-Ingress client, so the container stayed
    "unhealthy". Only that one read-only route is let through."""
    monkeypatch.setenv("ESPHOME_CONFIG_ROOT", str(tmp_path / "esphome"))
    monkeypatch.setenv("ESPHOME_DATA_ROOT", str(tmp_path / "data"))
    monkeypatch.setenv("ESPHOME_OPTIONS_PATH", str(tmp_path / "missing-options.json"))
    (tmp_path / "esphome").mkdir()
    app = create_app(serve_frontend=False)

    for host in ("127.0.0.1", "::1"):
        loopback = TestClient(app, client=(host, 40000))
        assert loopback.get("/api/v1/health").status_code == 200
        assert loopback.get("/api/v1/system").status_code == 403
        assert loopback.get("/api/v1/configurations").status_code == 403
        assert loopback.post("/api/v1/health").status_code == 403
    outside = TestClient(app, client=("192.168.1.20", 40000))
    assert outside.get("/api/v1/health").status_code == 403
