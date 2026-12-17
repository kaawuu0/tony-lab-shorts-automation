"""Resumable YouTube Data API v3 uploader with infinite-run transient retry resilience."""
from __future__ import annotations

import json
import os
import random
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from youtube_oauth import refresh_access_token

UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos"
VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos"
THUMB_URL = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set"
CHUNK_SIZE = 4 * 1024 * 1024  # 4 MiB (multiple of 256 KiB required by YouTube resumable API)


class YouTubeQuotaExceededError(RuntimeError):
    """Raised when YouTube API rejects an upload due to daily quota or upload limits."""


def _query_resumable_offset(upload_session_url: str, access_token: str, file_size: int) -> int | None:
    req = urllib.request.Request(
        upload_session_url,
        data=b"",
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Length": "0",
            "Content-Range": f"bytes */{file_size}",
        },
        method="PUT",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return file_size if resp.status in (200, 201) else None
    except urllib.error.HTTPError as exc:
        if exc.code == 308:
            range_hdr = exc.headers.get("Range", "")
            if range_hdr.startswith("bytes=0-"):
                return int(range_hdr.split("-")[1]) + 1
            return 0
    except Exception:
        pass
    return None


def _get_access_token() -> str:
    client_id = os.environ.get("YOUTUBE_CLIENT_ID", "").strip()
    client_secret = os.environ.get("YOUTUBE_CLIENT_SECRET", "").strip()
    refresh_token = os.environ.get("YOUTUBE_REFRESH_TOKEN", "").strip()
    if not (client_id and client_secret and refresh_token):
        raise RuntimeError("Missing YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET / YOUTUBE_REFRESH_TOKEN")
    last_err: Exception | None = None
    for attempt in range(3):
        try:
            return refresh_access_token(client_id, client_secret, refresh_token)
        except Exception as exc:
            last_err = exc
            if attempt < 2:
                time.sleep(2 ** attempt)
    raise RuntimeError(f"YouTube OAuth refresh failed after retries: {last_err}")


def next_peak_publish_at(
    *,
    hour_utc: int = 20,
    minute_utc: int = 0,
    min_lead_minutes: int = 30,
    occupied_dates: set[str] | None = None,
    weekday_only: int | None = None,
) -> str:
    """Return the next open daily peak UTC timestamp (ISO-8601 Z) for YouTube scheduled publishing.

    Default 20:00 UTC = 3:00 PM EST / 12:00 PM PST (optimal US Shorts feed ramp-up window).
    Ensures at least `min_lead_minutes` lead time and skips dates already in `occupied_dates`.
    """
    now = datetime.now(timezone.utc)
    taken = occupied_dates or set()
    candidate = now.replace(hour=hour_utc, minute=minute_utc, second=0, microsecond=0)
    if candidate < now + timedelta(minutes=min_lead_minutes):
        candidate += timedelta(days=1)
    for _ in range(30):
        day_str = candidate.strftime("%Y-%m-%d")
        if day_str not in taken and (weekday_only is None or candidate.weekday() == weekday_only):
            return candidate.strftime("%Y-%m-%dT%H:%M:%SZ")
        candidate += timedelta(days=1)
    return candidate.strftime("%Y-%m-%dT%H:%M:%SZ")


def upload_video(
    video_path: Path,
    *,
    title: str,
    description: str,
    tags: list[str],
    category_id: str = "27",
    privacy_status: str = "public",
    publish_at: str | None = None,
    notify_subscribers: bool = True,
    is_short: bool = True,
) -> dict[str, Any]:
    """Upload an MP4 video via YouTube Data API v3 resumable upload with retry."""
    if not video_path.exists():
        raise FileNotFoundError(f"Video not found: {video_path}")

    access_token = _get_access_token()
    file_size = video_path.stat().st_size

    clean_desc = description.strip()
    if is_short and "#shorts" not in clean_desc.lower():
        clean_desc = f"{clean_desc}\n\n#shorts"

    # YouTube Data API requires privacyStatus='private' when publishAt is set; YouTube flips it to 'public' at publishAt.
    status_obj: dict[str, Any] = {
        "privacyStatus": "private" if publish_at else privacy_status,
        "selfDeclaredMadeForKids": False,
        "embeddable": True,
        "publicStatsViewable": True,
        "notifySubscribers": notify_subscribers,
    }
    if publish_at:
        status_obj["publishAt"] = publish_at

    metadata = {
        "snippet": {
            "title": title[:100],
            "description": clean_desc[:5000],
            "tags": [t.lstrip("#") for t in tags][:15],
            "categoryId": str(category_id),
            "defaultLanguage": "en",
            "defaultAudioLanguage": "en-US",
        },
        "status": status_obj,
    }

    init_params = urllib.parse.urlencode({"uploadType": "resumable", "part": "snippet,status"})
    upload_session_url: str | None = None
    for attempt in range(4):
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
                break
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            if exc.code == 403 and any(k in body.lower() for k in ("quotaexceeded", "uploadlimitexceeded")):
                raise YouTubeQuotaExceededError(f"YouTube quota/upload limit reached: {body}") from exc
            if exc.code in (500, 502, 503, 504) and attempt < 3:
                time.sleep((2 ** attempt) + random.random())
                continue
            raise RuntimeError(f"YouTube upload init failed ({exc.code}): {body}") from exc
        except Exception as exc:
            if attempt < 3:
                time.sleep((2 ** attempt) + random.random())
                continue
            raise RuntimeError(f"YouTube upload init connection failed: {exc}") from exc

    if not upload_session_url:
        raise RuntimeError("YouTube resumable upload did not return Location header")

    with video_path.open("rb") as fh:
        offset = 0
        transient_retries = 0
        refreshed_auth = False
        while offset < file_size:
            fh.seek(offset)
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
                    return json.loads(resp.read().decode("utf-8"))
            except urllib.error.HTTPError as exc:
                if exc.code == 308:
                    transient_retries = 0
                    range_hdr = exc.headers.get("Range", "")
                    if range_hdr.startswith("bytes=0-"):
                        offset = int(range_hdr.split("-")[1]) + 1
                    else:
                        offset += len(chunk)
                    continue
                body = exc.read().decode("utf-8", errors="replace")
                if exc.code == 401 and not refreshed_auth:
                    refreshed_auth = True
                    access_token = _get_access_token()
                    continue
                if exc.code == 403 and any(k in body.lower() for k in ("quotaexceeded", "uploadlimitexceeded")):
                    raise YouTubeQuotaExceededError(f"YouTube quota/upload limit reached: {body}") from exc
                if exc.code in (500, 502, 503, 504) and transient_retries < 4:
                    transient_retries += 1
                    time.sleep((2 ** transient_retries) + random.random())
                    srv_off = _query_resumable_offset(upload_session_url, access_token, file_size)
                    if srv_off is not None:
                        offset = srv_off
                    continue
                raise RuntimeError(f"YouTube chunk upload failed ({exc.code}): {body}") from exc
            except Exception as exc:
                if transient_retries < 4:
                    transient_retries += 1
                    time.sleep((2 ** transient_retries) + random.random())
                    srv_off = _query_resumable_offset(upload_session_url, access_token, file_size)
                    if srv_off is not None:
                        offset = srv_off
                    continue
                raise RuntimeError(f"YouTube chunk upload error: {exc}") from exc

    raise RuntimeError("YouTube upload finished loop without server response")


def set_thumbnail(video_id: str, image_path: Path, access_token: str | None = None) -> bool:
    """Attach a custom PNG/JPEG thumbnail to a YouTube video (non-fatal if channel lacks permission)."""
    if not video_id or not image_path.exists():
        return False
    mime = "image/png" if image_path.suffix.lower() == ".png" else "image/jpeg"
    params = urllib.parse.urlencode({"videoId": video_id, "uploadType": "media"})
    tok = access_token or _get_access_token()
    for attempt in range(3):
        req = urllib.request.Request(
            f"{THUMB_URL}?{params}",
            data=image_path.read_bytes(),
            headers={
                "Authorization": f"Bearer {tok}",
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
            if exc.code in (500, 502, 503, 504) and attempt < 2:
                time.sleep(2 ** attempt)
                continue
            print(f"[thumbnail] skipped non-fatal HTTP {exc.code}: {body[:200]}", flush=True)
            return False
        except Exception as exc:
            if attempt < 2:
                time.sleep(2 ** attempt)
                continue
            print(f"[thumbnail] skipped non-fatal error: {exc}", flush=True)
            return False
    return False


def update_video_schedule(
    video_id: str,
    *,
    privacy_status: str = "public",
    publish_at: str | None = None,
) -> dict[str, Any]:
    """Update a YouTube video's privacy or schedule it to go public at `publish_at` (ISO-8601 UTC)."""
    tok = _get_access_token()
    status_obj: dict[str, Any] = {
        "privacyStatus": "private" if publish_at else privacy_status,
        "selfDeclaredMadeForKids": False,
        "embeddable": True,
        "publicStatsViewable": True,
    }
    if publish_at:
        status_obj["publishAt"] = publish_at

    payload = json.dumps({"id": video_id, "status": status_obj}).encode("utf-8")
    params = urllib.parse.urlencode({"part": "status"})
    req = urllib.request.Request(
        f"{VIDEOS_URL}?{params}",
        data=payload,
        headers={
            "Authorization": f"Bearer {tok}",
            "Content-Type": "application/json; charset=UTF-8",
        },
        method="PUT",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))
