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
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path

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


def _post_form(url: str, data: dict[str, str]) -> dict:
    encoded = urllib.parse.urlencode(data).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=encoded,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code} from {url}: {body}") from exc


def refresh_access_token(client_id: str, client_secret: str, refresh_token: str) -> str:
    """Exchange a stored OAuth2 refresh_token for a fresh short-lived access token."""
    payload = _post_form(
        TOKEN_URL,
        {
            "client_id": client_id,
            "client_secret": client_secret,
            "refresh_token": refresh_token,
            "grant_type": "refresh_token",
        },
    )
    token = payload.get("access_token")
    if not token:
        raise RuntimeError(f"Token refresh did not return access_token: {payload}")
    return token


def fetch_channel_info(access_token: str) -> dict:
    """Fetch authenticated YouTube channel metadata via YouTube Data API v3."""
    params = urllib.parse.urlencode({"part": "snippet,statistics,status", "mine": "true"})
    req = urllib.request.Request(
        f"{CHANNELS_URL}?{params}",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Channel lookup failed ({exc.code}): {body}") from exc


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
    print(f"Opening Google OAuth URL in browser:\n{url}\n", flush=True)
    try:
        webbrowser.open(url)
    except Exception:
        pass

    while "code" not in auth_code_box and "error" not in auth_code_box:
        server.handle_request()
    server.server_close()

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

    existing = {}
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                existing[k.strip()] = v.strip()

    existing["YOUTUBE_CLIENT_ID"] = client_id
    existing["YOUTUBE_CLIENT_SECRET"] = client_secret
    existing["YOUTUBE_REFRESH_TOKEN"] = refresh_token
    env_file.write_text(
        "\n".join(f"{k}={v}" for k, v in existing.items()) + "\n",
        encoding="utf-8",
    )
    os.chmod(env_file, 0o600)

    info = fetch_channel_info(tokens["access_token"])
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
