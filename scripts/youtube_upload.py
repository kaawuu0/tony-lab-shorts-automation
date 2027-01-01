"""Resumable YouTube Data API v3 uploader with quota, dedup & infinite-run retry resilience."""
from __future__ import annotations

import email.utils
import hashlib
import json
import os
import random
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from history_merge import atomic_write_json, file_lock, is_terminal_video, load_json_safe
from youtube_oauth import YouTubeAuthError, refresh_access_token

ROOT = Path(__file__).resolve().parent.parent
HISTORY_PATH = ROOT / "data" / "history.json"
UPLOAD_LEDGER_PATH = ROOT / "data" / "upload_ledger.json"

UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos"
VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos"
THUMB_URL = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set"
CHUNK_SIZE = 4 * 1024 * 1024  # 4 MiB (multiple of 256 KiB required by YouTube resumable API)
MAX_RETRY_AFTER_SEC = 60.0
MAX_UPLOAD_LEDGER_ENTRIES = 500
TRANSIENT_HTTP_CODES = frozenset({429, 500, 502, 503, 504})
QUOTA_ERROR_REASONS = frozenset({"quotaexceeded", "dailylimitexceeded", "uploadlimitexceeded"})
AUTH_PERMISSION_REASONS = frozenset({"insufficientpermissions"})
RATE_LIMIT_REASONS = frozenset({"ratelimitexceeded", "userratelimitexceeded"})
TERMINAL_403_SKIP_REASONS = QUOTA_ERROR_REASONS | AUTH_PERMISSION_REASONS | RATE_LIMIT_REASONS
GENERIC_SLUGS = frozenset({"video", "output", "final", "render", "short", "episode", "out"})


class YouTubeQuotaExceededError(RuntimeError):
    """Raised when YouTube API rejects an upload due to daily quota or upload limits."""


class YouTubeTerminalVideoError(RuntimeError):
    """Raised when a specific YouTube video ID fails permanently (400/404/410/deleted/forbidden)."""

    def __init__(self, message: str, *, status_code: int, reason: str = "", video_id: str = "") -> None:
        super().__init__(message)
        self.status_code = status_code
        self.reason = reason
        self.video_id = video_id


def parse_google_error(body: str) -> tuple[str, str]:
    """Extract (reason, message) from a Google API JSON error payload."""
    if not body:
        return "", ""
    try:
        parsed = json.loads(body)
    except Exception:
        return "", body.strip()[:240]
    if not isinstance(parsed, dict):
        return "", body.strip()[:240]
    err = parsed.get("error")
    if not isinstance(err, dict):
        return "", body.strip()[:240]
    reason = ""
    errs = err.get("errors")
    if isinstance(errs, list) and errs and isinstance(errs[0], dict):
        reason = str(errs[0].get("reason") or "").strip()
    msg = str(err.get("message") or "").strip()
    return reason, msg[:240]


def is_quota_or_limit_error(code: int, body: str) -> bool:
    """Return True for daily quota or upload-limit errors (must stop batch without pruning)."""
    if code not in (403, 429):
        return False
    reason, _ = parse_google_error(body)
    low_reason = reason.lower()
    low_body = (body or "").lower()
    if low_reason in QUOTA_ERROR_REASONS:
        return True
    return code == 403 and any(k in low_body for k in QUOTA_ERROR_REASONS)


def is_permission_error(code: int, body: str) -> bool:
    """Return True for OAuth scope/permission errors affecting all videos."""
    if code != 403:
        return False
    reason, _ = parse_google_error(body)
    return reason.lower() in AUTH_PERMISSION_REASONS or "insufficientpermissions" in (body or "").lower()


def is_transient_rate_limit(code: int, body: str) -> bool:
    """Return True for retryable HTTP 429 or 403 rateLimitExceeded/userRateLimitExceeded."""
    if code == 429:
        return True
    if code != 403:
        return False
    reason, _ = parse_google_error(body)
    return reason.lower() in RATE_LIMIT_REASONS


def is_terminal_video_error(code: int, body: str) -> tuple[bool, str]:
    """Classify whether an HTTP error for a video operation is terminal (never retry forever)."""
    reason, _ = parse_google_error(body)
    low_reason = reason.lower()
    if code == 404:
        return True, reason or "notFound"
    if code == 410:
        return True, reason or "gone"
    if code == 400:
        return True, reason or "badRequest"
    if code == 403:
        if low_reason in TERMINAL_403_SKIP_REASONS or is_quota_or_limit_error(code, body) or is_permission_error(code, body):
            return False, reason
        return True, reason or "forbidden"
    return False, reason


def parse_retry_after(headers: Any, *, default: float = 0.0, cap: float = MAX_RETRY_AFTER_SEC) -> float:
    """Parse HTTP Retry-After header (seconds or HTTP-date), clamped to [0, cap]."""
    if not headers:
        return default
    raw = headers.get("Retry-After") or headers.get("retry-after")
    if not raw:
        return default
    text = str(raw).strip()
    try:
        return max(0.0, min(cap, float(text)))
    except ValueError:
        pass
    try:
        dt = email.utils.parsedate_to_datetime(text)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        delta = (dt - datetime.now(timezone.utc)).total_seconds()
        return max(0.0, min(cap, delta))
    except Exception:
        return default


def _backoff_sleep(attempt: int, headers: Any = None, *, base: float = 1.0, cap: float = MAX_RETRY_AFTER_SEC) -> None:
    retry_after = parse_retry_after(headers, default=0.0, cap=cap)
    exp = min(cap, base * (2 ** attempt) + random.random())
    time.sleep(max(retry_after, exp))


def _normalize_title(title: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(title or "").lower()).strip()


def _compute_file_sig(video_path: Path, file_size: int) -> str:
    """Fast deterministic signature using size + first/last 64 KiB sha256."""
    h = hashlib.sha256()
    chunk_n = 65536
    with video_path.open("rb") as fh:
        h.update(fh.read(chunk_n))
        if file_size > chunk_n:
            fh.seek(max(0, file_size - chunk_n))
            h.update(fh.read(chunk_n))
    return f"{file_size}:{h.hexdigest()[:24]}"


def find_existing_upload(
    *,
    title: str,
    video_path: Path | None = None,
    dedup_key: str = "",
    history_path: Path | None = None,
    ledger_path: Path | None = None,
) -> dict[str, Any] | None:
    """Return existing upload info if matching active history or upload ledger entry exists."""
    title_norm = _normalize_title(title)
    h_path = history_path if history_path is not None else HISTORY_PATH
    l_path = ledger_path if ledger_path is not None else UPLOAD_LEDGER_PATH
    slug = video_path.stem.strip().lower() if video_path is not None else ""
    file_size = video_path.stat().st_size if (video_path is not None and video_path.exists()) else 0
    file_sig = _compute_file_sig(video_path, file_size) if (video_path is not None and file_size > 0) else ""

    hist = load_json_safe(h_path, {})
    pruned_ids: set[str] = set()
    if isinstance(hist, dict):
        for pid in hist.get("pruned_video_ids") or []:
            s = str(pid or "").strip()
            if s:
                pruned_ids.add(s)
        for v in hist.get("videos") or []:
            if not isinstance(v, dict):
                continue
            vid = str(v.get("video_id") or "").strip()
            if not vid:
                continue
            if is_terminal_video(v):
                pruned_ids.add(vid)
                continue
            if vid in pruned_ids:
                continue
            if title_norm and _normalize_title(str(v.get("title") or "")) == title_norm:
                return {"id": vid, "title": v.get("title", title), "source": "history"}

    ledger = load_json_safe(l_path, {"uploads": []})
    uploads = ledger.get("uploads") if isinstance(ledger, dict) else []
    if isinstance(uploads, list):
        for rec in reversed(uploads):
            if not isinstance(rec, dict):
                continue
            vid = str(rec.get("video_id") or "").strip()
            if not vid or vid in pruned_ids:
                continue
            if dedup_key and rec.get("dedup_key") == dedup_key:
                return {"id": vid, "title": rec.get("title", title), "source": "ledger_key"}
            if title_norm and rec.get("title_norm") == title_norm:
                return {"id": vid, "title": rec.get("title", title), "source": "ledger_title"}
            if (
                file_sig
                and file_size >= 1024
                and rec.get("file_sig") == file_sig
                and slug
                and slug not in GENERIC_SLUGS
                and rec.get("slug") == slug
            ):
                return {"id": vid, "title": rec.get("title", title), "source": "ledger_file"}
    return None


def _record_upload_ledger(
    *,
    video_id: str,
    title: str,
    video_path: Path,
    file_size: int,
    dedup_key: str = "",
    ledger_path: Path | None = None,
) -> None:
    if not video_id:
        return
    l_path = ledger_path if ledger_path is not None else UPLOAD_LEDGER_PATH
    try:
        with file_lock(l_path):
            ledger = load_json_safe(l_path, {"uploads": []})
            uploads = ledger.get("uploads")
            if not isinstance(uploads, list):
                uploads = []
            entry = {
                "video_id": video_id,
                "title": title[:100],
                "title_norm": _normalize_title(title),
                "slug": video_path.stem.strip().lower(),
                "file_sig": _compute_file_sig(video_path, file_size) if file_size > 0 else "",
                "dedup_key": dedup_key,
                "uploaded_at": datetime.now(timezone.utc).isoformat(),
            }
            uploads = [u for u in uploads if isinstance(u, dict) and u.get("video_id") != video_id]
            uploads.append(entry)
            if len(uploads) > MAX_UPLOAD_LEDGER_ENTRIES:
                uploads = uploads[-MAX_UPLOAD_LEDGER_ENTRIES:]
            atomic_write_json(l_path, {"uploads": uploads})
    except Exception as exc:
        print(f"[upload-ledger] non-fatal ledger write error: {exc}", flush=True)


def _parse_range_offset(range_hdr: str) -> int | None:
    m = re.match(r"^\s*bytes=0-(\d+)\s*$", str(range_hdr or ""), re.IGNORECASE)
    if not m:
        return None
    return int(m.group(1)) + 1


def _query_resumable_status(
    upload_session_url: str,
    access_token: str,
    file_size: int,
) -> tuple[int | None, dict[str, Any] | None]:
    """Query Google resumable upload session; returns (offset, completed_video_json)."""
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
            if resp.status in (200, 201):
                raw = resp.read().decode("utf-8", errors="replace")
                try:
                    body = json.loads(raw) if raw.strip() else None
                except json.JSONDecodeError:
                    body = None
                return file_size, body if isinstance(body, dict) else None
    except urllib.error.HTTPError as exc:
        if exc.code == 308:
            parsed = _parse_range_offset(exc.headers.get("Range", ""))
            return (parsed if parsed is not None else 0), None
    except Exception:
        pass
    return None, None


def _query_resumable_offset(upload_session_url: str, access_token: str, file_size: int) -> int | None:
    """Compatibility wrapper returning only the committed byte offset."""
    offset, _ = _query_resumable_status(upload_session_url, access_token, file_size)
    return offset


def _get_access_token() -> str:
    client_id = os.environ.get("YOUTUBE_CLIENT_ID", "").strip()
    client_secret = os.environ.get("YOUTUBE_CLIENT_SECRET", "").strip()
    refresh_token = os.environ.get("YOUTUBE_REFRESH_TOKEN", "").strip()
    if not (client_id and client_secret and refresh_token):
        raise YouTubeAuthError(
            "Missing YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET / YOUTUBE_REFRESH_TOKEN",
            error_reason="missing_credentials",
            permanent=True,
        )
    last_err: Exception | None = None
    for attempt in range(3):
        try:
            return refresh_access_token(client_id, client_secret, refresh_token)
        except YouTubeAuthError as exc:
            if exc.permanent:
                raise
            last_err = exc
            if attempt < 2:
                _backoff_sleep(attempt)
        except Exception as exc:
            last_err = exc
            if attempt < 2:
                _backoff_sleep(attempt)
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
    dedup: bool = True,
    dedup_key: str = "",
    history_path: Path | None = None,
    ledger_path: Path | None = None,
) -> dict[str, Any]:
    """Upload an MP4 video via YouTube Data API v3 resumable upload with dedup & retry."""
    if not video_path.exists():
        raise FileNotFoundError(f"Video not found: {video_path}")
    file_size = video_path.stat().st_size
    if file_size <= 0:
        raise ValueError(f"Video file is empty (0 bytes): {video_path}")

    if dedup:
        existing = find_existing_upload(
            title=title,
            video_path=video_path,
            dedup_key=dedup_key,
            history_path=history_path,
            ledger_path=ledger_path,
        )
        if existing:
            print(
                f"[upload-dedup] Skipping duplicate upload for {title!r}; "
                f"reusing {existing['id']} (matched via {existing['source']}).",
                flush=True,
            )
            return {
                "id": existing["id"],
                "deduplicated": True,
                "snippet": {"title": existing["title"]},
            }

    access_token = _get_access_token()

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

    def _init_resumable_session(tok: str) -> tuple[str, str]:
        cur_tok = tok
        refreshed = False
        for attempt in range(4):
            init_req = urllib.request.Request(
                f"{UPLOAD_URL}?{init_params}",
                data=json.dumps(metadata).encode("utf-8"),
                headers={
                    "Authorization": f"Bearer {cur_tok}",
                    "Content-Type": "application/json; charset=UTF-8",
                    "X-Upload-Content-Length": str(file_size),
                    "X-Upload-Content-Type": "video/mp4",
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(init_req, timeout=30) as resp:
                    loc = resp.headers.get("Location")
                    if not loc:
                        raise RuntimeError("YouTube resumable upload did not return Location header")
                    return loc, cur_tok
            except urllib.error.HTTPError as exc:
                body = exc.read().decode("utf-8", errors="replace")
                if is_quota_or_limit_error(exc.code, body):
                    raise YouTubeQuotaExceededError(f"YouTube quota/upload limit reached: {body[:240]}") from exc
                if exc.code == 401 and not refreshed:
                    refreshed = True
                    cur_tok = _get_access_token()
                    continue
                if (exc.code in TRANSIENT_HTTP_CODES or is_transient_rate_limit(exc.code, body)) and attempt < 3:
                    _backoff_sleep(attempt, exc.headers)
                    continue
                raise RuntimeError(f"YouTube upload init failed ({exc.code}): {body[:240]}") from exc
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                if attempt < 3:
                    _backoff_sleep(attempt)
                    continue
                raise RuntimeError(f"YouTube upload init connection failed: {exc}") from exc
        raise RuntimeError("YouTube resumable upload did not return Location header")

    init_params = urllib.parse.urlencode({"uploadType": "resumable", "part": "snippet,status"})
    upload_session_url, access_token = _init_resumable_session(access_token)

    result: dict[str, Any] | None = None
    with video_path.open("rb") as fh:
        offset = 0
        transient_retries = 0
        session_resets = 0
        refreshed_auth = False
        while offset < file_size:
            fh.seek(offset)
            chunk = fh.read(CHUNK_SIZE)
            if not chunk:
                break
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
                    raw = resp.read().decode("utf-8", errors="replace")
                    parsed = json.loads(raw) if raw.strip() else {}
                    if not isinstance(parsed, dict):
                        raise RuntimeError(f"Unexpected upload response JSON: {raw[:200]}")
                    result = parsed
                    break
            except urllib.error.HTTPError as exc:
                if exc.code == 308:
                    transient_retries = 0
                    parsed_off = _parse_range_offset(exc.headers.get("Range", ""))
                    if parsed_off is not None and parsed_off > offset:
                        offset = parsed_off
                    else:
                        offset += len(chunk)
                    continue
                body = exc.read().decode("utf-8", errors="replace")
                if exc.code == 401 and not refreshed_auth:
                    refreshed_auth = True
                    access_token = _get_access_token()
                    continue
                if is_quota_or_limit_error(exc.code, body):
                    raise YouTubeQuotaExceededError(f"YouTube quota/upload limit reached: {body[:240]}") from exc
                if exc.code in (404, 410):
                    if session_resets < 1:
                        session_resets += 1
                        print(f"[upload] Resumable session expired (HTTP {exc.code}); re-initializing upload session...", flush=True)
                        _backoff_sleep(0, exc.headers)
                        upload_session_url, access_token = _init_resumable_session(access_token)
                        offset = 0
                        transient_retries = 0
                        continue
                    raise RuntimeError(
                        f"YouTube resumable upload session expired ({exc.code}); retry safely with dedup enabled: {body[:200]}"
                    ) from exc
                if (exc.code in TRANSIENT_HTTP_CODES or is_transient_rate_limit(exc.code, body)) and transient_retries < 4:
                    transient_retries += 1
                    _backoff_sleep(transient_retries - 1, exc.headers)
                    srv_off, done_doc = _query_resumable_status(upload_session_url, access_token, file_size)
                    if done_doc is not None:
                        result = done_doc
                        break
                    if srv_off is not None and srv_off < file_size:
                        offset = srv_off
                    continue
                raise RuntimeError(f"YouTube chunk upload failed ({exc.code}): {body[:240]}") from exc
            except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
                if transient_retries < 4:
                    transient_retries += 1
                    _backoff_sleep(transient_retries - 1)
                    srv_off, done_doc = _query_resumable_status(upload_session_url, access_token, file_size)
                    if done_doc is not None:
                        result = done_doc
                        break
                    if srv_off is not None and srv_off < file_size:
                        offset = srv_off
                    continue
                raise RuntimeError(f"YouTube chunk upload error: {exc}") from exc

    if result is None:
        raise RuntimeError("YouTube upload finished loop without server response")

    vid = str(result.get("id") or "").strip()
    if vid:
        _record_upload_ledger(
            video_id=vid,
            title=title,
            video_path=video_path,
            file_size=file_size,
            dedup_key=dedup_key,
            ledger_path=ledger_path,
        )
    return result


def set_thumbnail(video_id: str, image_path: Path, access_token: str | None = None) -> bool:
    """Attach a custom PNG/JPEG thumbnail to a YouTube video (non-fatal if channel lacks permission)."""
    if not video_id or not image_path.exists():
        return False
    data = image_path.read_bytes()
    if not data:
        return False
    mime = "image/png" if image_path.suffix.lower() == ".png" else "image/jpeg"
    params = urllib.parse.urlencode({"videoId": video_id, "uploadType": "media"})
    tok = access_token or _get_access_token()
    refreshed = False
    for attempt in range(3):
        req = urllib.request.Request(
            f"{THUMB_URL}?{params}",
            data=data,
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
            if exc.code == 401 and access_token is None and not refreshed:
                refreshed = True
                tok = _get_access_token()
                continue
            if (exc.code in TRANSIENT_HTTP_CODES or is_transient_rate_limit(exc.code, body)) and attempt < 2:
                _backoff_sleep(attempt, exc.headers)
                continue
            print(f"[thumbnail] skipped non-fatal HTTP {exc.code}: {body[:200]}", flush=True)
            return False
        except Exception as exc:
            if attempt < 2:
                _backoff_sleep(attempt)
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
    vid = str(video_id or "").strip()
    if not vid:
        raise YouTubeTerminalVideoError("Empty video_id", status_code=400, reason="invalidVideoId", video_id="")

    tok = _get_access_token()
    status_obj: dict[str, Any] = {
        "privacyStatus": "private" if publish_at else privacy_status,
        "selfDeclaredMadeForKids": False,
        "embeddable": True,
        "publicStatsViewable": True,
    }
    if publish_at:
        status_obj["publishAt"] = publish_at

    payload = json.dumps({"id": vid, "status": status_obj}).encode("utf-8")
    params = urllib.parse.urlencode({"part": "status"})
    refreshed = False

    for attempt in range(4):
        req = urllib.request.Request(
            f"{VIDEOS_URL}?{params}",
            data=payload,
            headers={
                "Authorization": f"Bearer {tok}",
                "Content-Type": "application/json; charset=UTF-8",
            },
            method="PUT",
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                parsed = json.loads(raw) if raw.strip() else {}
                return parsed if isinstance(parsed, dict) else {}
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            if exc.code == 401 and not refreshed:
                refreshed = True
                tok = _get_access_token()
                continue
            if is_quota_or_limit_error(exc.code, body):
                raise YouTubeQuotaExceededError(f"YouTube quota/upload limit reached: {body[:240]}") from exc
            if is_permission_error(exc.code, body):
                raise PermissionError(
                    "Missing YouTube write permission (youtube.force-ssl / youtube.upload). "
                    "Re-run `python scripts/youtube_oauth.py` to refresh YOUTUBE_REFRESH_TOKEN."
                ) from exc
            terminal, reason = is_terminal_video_error(exc.code, body)
            if terminal:
                raise YouTubeTerminalVideoError(
                    f"HTTP {exc.code} ({reason}) updating {vid}: {body[:200]}",
                    status_code=exc.code,
                    reason=reason,
                    video_id=vid,
                ) from exc
            if (exc.code in TRANSIENT_HTTP_CODES or is_transient_rate_limit(exc.code, body)) and attempt < 3:
                _backoff_sleep(attempt, exc.headers)
                continue
            raise RuntimeError(f"YouTube schedule update failed ({exc.code}) for {vid}: {body[:240]}") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            if attempt < 3:
                _backoff_sleep(attempt)
                continue
            raise RuntimeError(f"YouTube schedule update network error for {vid}: {exc}") from exc

    raise RuntimeError(f"YouTube schedule update exhausted retries for {vid}")
