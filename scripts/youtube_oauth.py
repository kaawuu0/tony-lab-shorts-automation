"""YouTube Data API v3 OAuth2 helper for The Tony Lab.

Runs a local loopback HTTP server on 127.0.0.1:8085, opens the Google OAuth2
consent URL via browser/xdg-open, exchanges the authorization code for a
refresh token, and verifies the target channel.
"""
from __future__ import annotations

import argparse
import http.server
import json
import os
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path
from typing import Any

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels"
SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.readonly",
    "https://www.googleapis.com/auth/youtube.force-ssl",
]
REDIRECT_PORT = 8085
REDIRECT_URI = f"http://127.0.0.1:{REDIRECT_PORT}/callback"
DEFAULT_TIMEOUT = 20.0
OAUTH_CALLBACK_TIMEOUT_SEC = 300.0

PERMANENT_OAUTH_ERRORS = frozenset({
    "invalid_grant",
    "invalid_client",
    "unauthorized_client",
    "invalid_request",
    "unsupported_grant_type",
    "invalid_scope",
    "access_denied",
})


class YouTubeAuthError(RuntimeError):
    """Raised when YouTube OAuth2 authentication or token refresh fails."""

    def __init__(
        self,
        message: str,
        *,
        code: int | None = None,
        error_reason: str = "",
        permanent: bool = True,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.error_reason = error_reason
        self.permanent = permanent


class YouTubeTransientAuthError(YouTubeAuthError):
    """Raised on transient OAuth/network failures (429, 5xx, timeouts, DNS)."""

    def __init__(self, message: str, *, code: int | None = None, error_reason: str = "") -> None:
        super().__init__(message, code=code, error_reason=error_reason, permanent=False)


def _extract_oauth_error(body: str) -> tuple[str, str]:
    try:
        parsed = json.loads(body)
    except Exception:
        return "", body.strip()[:240]
    if not isinstance(parsed, dict):
        return "", body.strip()[:240]
    err = parsed.get("error")
    desc = parsed.get("error_description") or ""
    if isinstance(err, dict):
        reason = ""
        errs = err.get("errors") or []
        if errs and isinstance(errs[0], dict):
            reason = str(errs[0].get("reason") or "")
        desc = str(err.get("message") or desc)
        return reason, desc[:240]
    return str(err or "").strip(), str(desc or "").strip()[:240]


def _format_permanent_hint(reason: str) -> str:
    if reason == "invalid_grant":
        return "YOUTUBE_REFRESH_TOKEN is expired or revoked; re-run `python scripts/youtube_oauth.py` and update the secret."
    if reason in ("invalid_client", "unauthorized_client"):
        return "YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET rejected by Google OAuth; verify credentials and OAuth consent app."
    if reason == "invalid_scope":
        return "OAuth scope missing or rejected; re-run `python scripts/youtube_oauth.py`."
    return ""


def _post_form(url: str, data: dict[str, str], *, timeout: float = DEFAULT_TIMEOUT) -> dict[str, Any]:
    encoded = urllib.parse.urlencode(data).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=encoded,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        reason, desc = _extract_oauth_error(body)
        if exc.code == 429 or exc.code >= 500:
            raise YouTubeTransientAuthError(
                f"Transient OAuth HTTP {exc.code} from {url} ({reason or 'server_error'}): {desc}",
                code=exc.code,
                error_reason=reason,
            ) from exc
        hint = _format_permanent_hint(reason)
        suffix = f" — {hint}" if hint else ""
        permanent = exc.code in (400, 401, 403) or reason in PERMANENT_OAUTH_ERRORS
        err_cls = YouTubeAuthError if permanent else YouTubeTransientAuthError
        raise err_cls(
            f"OAuth HTTP {exc.code} from {url} ({reason or 'error'}): {desc}{suffix}",
            code=exc.code,
            error_reason=reason,
        ) from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise YouTubeTransientAuthError(f"Transient OAuth network error contacting {url}: {exc}") from exc

    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise YouTubeTransientAuthError(f"Invalid JSON from OAuth endpoint {url}: {raw[:200]}") from exc
    if not isinstance(payload, dict):
        raise YouTubeTransientAuthError(f"Unexpected OAuth response payload type from {url}")
    return payload


def refresh_access_token(
    client_id: str,
    client_secret: str,
    refresh_token: str,
    *,
    timeout: float = DEFAULT_TIMEOUT,
) -> str:
    """Exchange a stored OAuth2 refresh_token for a fresh short-lived access token."""
    cid = (client_id or "").strip()
    csec = (client_secret or "").strip()
    rtok = (refresh_token or "").strip()
    if not (cid and csec and rtok):
        raise YouTubeAuthError(
            "Missing YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET / YOUTUBE_REFRESH_TOKEN",
            error_reason="missing_credentials",
            permanent=True,
        )
    payload = _post_form(
        TOKEN_URL,
        {
            "client_id": cid,
            "client_secret": csec,
            "refresh_token": rtok,
            "grant_type": "refresh_token",
        },
        timeout=timeout,
    )
    token = payload.get("access_token")
    if not isinstance(token, str) or not token.strip():
        raise YouTubeAuthError(
            f"Token refresh did not return access_token (keys={sorted(payload.keys())})",
            error_reason="missing_access_token",
            permanent=False,
        )
    return token.strip()


def fetch_channel_info(access_token: str, *, timeout: float = DEFAULT_TIMEOUT) -> dict[str, Any]:
    """Fetch authenticated YouTube channel metadata via YouTube Data API v3."""
    tok = (access_token or "").strip()
    if not tok:
        raise YouTubeAuthError("Missing access token for channel lookup", error_reason="missing_access_token")
    params = urllib.parse.urlencode({"part": "snippet,statistics,status", "mine": "true"})
    req = urllib.request.Request(
        f"{CHANNELS_URL}?{params}",
        headers={"Authorization": f"Bearer {tok}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        reason, desc = _extract_oauth_error(body)
        if exc.code == 429 or exc.code >= 500:
            raise YouTubeTransientAuthError(
                f"Channel lookup transiently failed ({exc.code} {reason}): {desc}",
                code=exc.code,
                error_reason=reason,
            ) from exc
        raise YouTubeAuthError(
            f"Channel lookup failed ({exc.code} {reason}): {desc}",
            code=exc.code,
            error_reason=reason,
            permanent=exc.code in (401, 403),
        ) from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise YouTubeTransientAuthError(f"Channel lookup network error: {exc}") from exc

    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise YouTubeTransientAuthError(f"Invalid JSON from channel lookup: {raw[:200]}") from exc
    if not isinstance(payload, dict):
        raise YouTubeTransientAuthError("Unexpected channel lookup payload type")
    return payload


def _atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
            fh.flush()
            try:
                os.fsync(fh.fileno())
            except OSError:
                pass
        os.replace(tmp_path, path)
    except Exception:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass
        raise


def run_oauth_flow(client_id: str, client_secret: str, env_file: Path) -> None:
    """Start local loopback receiver and open Google OAuth consent screen."""
    auth_code_box: dict[str, str] = {}

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path != "/callback":
                self.send_response(404)
                self.end_headers()
                return
            qs = urllib.parse.parse_qs(parsed.query)
            if "error" in qs:
                auth_code_box["error"] = qs["error"][0]
                msg = b"<h2>OAuth Cancelled or Failed</h2><p>You can close this tab.</p>"
            elif "code" in qs:
                auth_code_box["code"] = qs["code"][0]
                msg = b"<h2>YouTube Connected!</h2><p>Authorization received. Return to Antigravity.</p>"
            else:
                msg = b"<h2>Missing authorization code.</h2>"
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(msg)

        def log_message(self, format: str, *args) -> None:
            return

    params = urllib.parse.urlencode(
        {
            "client_id": client_id,
            "redirect_uri": REDIRECT_URI,
            "response_type": "code",
            "scope": " ".join(SCOPES),
            "access_type": "offline",
            "prompt": "consent",
        }
    )
    url = f"{AUTH_URL}?{params}"

    class ReusableHTTPServer(http.server.HTTPServer):
        allow_reuse_address = True

    server = ReusableHTTPServer(("127.0.0.1", REDIRECT_PORT), Handler)
    server.timeout = OAUTH_CALLBACK_TIMEOUT_SEC
    timed_out = {"value": False}
    server.handle_timeout = lambda: timed_out.__setitem__("value", True)  # type: ignore[method-assign]
    print(f"Opening Google OAuth URL in browser:\n{url}\n", flush=True)
    try:
        webbrowser.open(url)
    except Exception:
        pass

    try:
        while "code" not in auth_code_box and "error" not in auth_code_box and not timed_out["value"]:
            server.handle_request()
    finally:
        server.server_close()

    if timed_out["value"]:
        raise SystemExit(f"OAuth timed out waiting for callback after {int(OAUTH_CALLBACK_TIMEOUT_SEC)}s.")
    if "error" in auth_code_box:
        raise SystemExit(f"OAuth failed: {auth_code_box['error']}")

    tokens = _post_form(
        TOKEN_URL,
        {
            "code": auth_code_box["code"],
            "client_id": client_id,
            "client_secret": client_secret,
            "redirect_uri": REDIRECT_URI,
            "grant_type": "authorization_code",
        },
    )
    refresh_token = tokens.get("refresh_token")
    if not refresh_token:
        raise SystemExit(
            "No refresh_token returned. Revoke app access in Google Account > Security "
            "and re-run with prompt=consent."
        )

    existing: dict[str, str] = {}
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                existing[k.strip()] = v.strip()

    existing["YOUTUBE_CLIENT_ID"] = client_id
    existing["YOUTUBE_CLIENT_SECRET"] = client_secret
    existing["YOUTUBE_REFRESH_TOKEN"] = str(refresh_token)
    _atomic_write_text(env_file, "\n".join(f"{k}={v}" for k, v in existing.items()) + "\n")
    try:
        os.chmod(env_file, 0o600)
    except OSError:
        pass

    info = fetch_channel_info(str(tokens["access_token"]))
    items = info.get("items", [])
    if not items:
        print("Warning: Authenticated Google account has NO YouTube channel yet.")
        print("Open https://www.youtube.com/create_channel and create the channel first.")
    else:
        ch = items[0]
        sn = ch.get("snippet", {})
        print(
            f"Connected channel: {sn.get('title')} ({sn.get('customUrl', 'no handle')}) "
            f"| country={sn.get('country', 'unset')} | id={ch.get('id')}"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="YouTube OAuth2 setup & verification")
    parser.add_argument("--client-id", default=os.environ.get("YOUTUBE_CLIENT_ID", ""))
    parser.add_argument("--client-secret", default=os.environ.get("YOUTUBE_CLIENT_SECRET", ""))
    parser.add_argument("--refresh-token", default=os.environ.get("YOUTUBE_REFRESH_TOKEN", ""))
    parser.add_argument("--env-file", default=".env")
    parser.add_argument("--verify", action="store_true", help="Verify existing refresh token")
    args = parser.parse_args()

    if args.verify:
        if not (args.client_id and args.client_secret and args.refresh_token):
            raise SystemExit("Need YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, YOUTUBE_REFRESH_TOKEN")
        access = refresh_access_token(args.client_id, args.client_secret, args.refresh_token)
        info = fetch_channel_info(access)
        print(json.dumps(info, indent=2))
        return

    if not (args.client_id and args.client_secret):
        raise SystemExit("Pass --client-id and --client-secret (or set env vars)")
    run_oauth_flow(args.client_id, args.client_secret, Path(args.env_file))


if __name__ == "__main__":
    main()
