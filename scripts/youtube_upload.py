"""Resumable YouTube Data API v3 Short uploader for The Tony Lab."""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from youtube_oauth import refresh_access_token

UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos"
THUMB_URL = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set"
CHUNK_SIZE = 4 * 1024 * 1024  # 4 MiB (multiple of 256 KiB required by YouTube resumable API)


def _get_access_token() -> str:
    client_id = os.environ.get("YOUTUBE_CLIENT_ID", "").strip()
    client_secret = os.environ.get("YOUTUBE_CLIENT_SECRET", "").strip()
    refresh_token = os.environ.get("YOUTUBE_REFRESH_TOKEN", "").strip()
    if not (client_id and client_secret and refresh_token):
        raise RuntimeError("Missing YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET / YOUTUBE_REFRESH_TOKEN")
    return refresh_access_token(client_id, client_secret, refresh_token)


def upload_video(
    video_path: Path,
    *,
    title: str,
    description: str,
    tags: list[str],
    category_id: str = "27",
    privacy_status: str = "public",
    notify_subscribers: bool = True,
    is_short: bool = True,
) -> dict[str, Any]:
    """Upload an MP4 video via YouTube Data API v3 resumable upload."""
    if not video_path.exists():
        raise FileNotFoundError(f"Video not found: {video_path}")

    access_token = _get_access_token()
    file_size = video_path.stat().st_size

    clean_desc = description.strip()
    if is_short and "#shorts" not in clean_desc.lower():
        clean_desc = f"{clean_desc}\n\n#shorts"

    metadata = {
        "snippet": {
            "title": title[:100],
            "description": clean_desc[:5000],
            "tags": [t.lstrip("#") for t in tags][:15],
            "categoryId": str(category_id),
            "defaultLanguage": "en",
            "defaultAudioLanguage": "en-US",
        },
        "status": {
            "privacyStatus": privacy_status,
            "selfDeclaredMadeForKids": False,
            "embeddable": True,
            "publicStatsViewable": True,
            "notifySubscribers": notify_subscribers,
        },
    }

    init_params = urllib.parse.urlencode({"uploadType": "resumable", "part": "snippet,status"})
    init_req = urllib.request.Request(
        f"{UPLOAD_URL}?{init_params}",
        data=json.dumps(metadata).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Length": str(file_size),
            "X-Upload-Content-Type": "video/mp4",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(init_req, timeout=30) as resp:
            upload_session_url = resp.headers.get("Location")
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"YouTube upload init failed ({exc.code}): {body}") from exc

    if not upload_session_url:
        raise RuntimeError("YouTube resumable upload did not return Location header")

    with video_path.open("rb") as fh:
        offset = 0
        while offset < file_size:
            chunk = fh.read(CHUNK_SIZE)
            end = offset + len(chunk) - 1
            put_req = urllib.request.Request(
                upload_session_url,
                data=chunk,
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Content-Type": "video/mp4",
                    "Content-Length": str(len(chunk)),
                    "Content-Range": f"bytes {offset}-{end}/{file_size}",
                },
                method="PUT",
            )
            try:
                with urllib.request.urlopen(put_req, timeout=180) as resp:
                    result = json.loads(resp.read().decode("utf-8"))
                    return result
            except urllib.error.HTTPError as exc:
                if exc.code == 308:
                    range_hdr = exc.headers.get("Range", "")
                    if range_hdr.startswith("bytes=0-"):
                        offset = int(range_hdr.split("-")[1]) + 1
                        fh.seek(offset)
                    else:
                        offset += len(chunk)
                    continue
                body = exc.read().decode("utf-8", errors="replace")
                raise RuntimeError(f"YouTube chunk upload failed ({exc.code}): {body}") from exc

    raise RuntimeError("YouTube upload finished loop without server response")


def set_thumbnail(video_id: str, image_path: Path) -> bool:
    """Attach a custom PNG/JPEG thumbnail to a YouTube video (non-fatal if channel lacks permission)."""
    if not video_id or not image_path.exists():
        return False
    mime = "image/png" if image_path.suffix.lower() == ".png" else "image/jpeg"
    params = urllib.parse.urlencode({"videoId": video_id, "uploadType": "media"})
    req = urllib.request.Request(
        f"{THUMB_URL}?{params}",
        data=image_path.read_bytes(),
        headers={
            "Authorization": f"Bearer {_get_access_token()}",
            "Content-Type": mime,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            resp.read()
        return True
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        print(f"[thumbnail] skipped non-fatal HTTP {exc.code}: {body[:200]}", flush=True)
        return False
