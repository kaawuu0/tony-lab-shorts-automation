"""Schedule previously-unlisted videos in data/history.json and prune dead/terminal video IDs."""
from __future__ import annotations

import argparse
import copy
import urllib.error
from datetime import datetime, timezone
from typing import Any

from history_merge import MAX_PRUNED_IDS, atomic_write_json, file_lock, is_terminal_video
from pipeline import HISTORY_PATH, ROOT, _load_env_file, load_history
from youtube_oauth import YouTubeAuthError
from youtube_upload import (
    YouTubeQuotaExceededError,
    YouTubeTerminalVideoError,
    is_permission_error,
    is_quota_or_limit_error,
    is_terminal_video_error,
    next_peak_publish_at,
    update_video_schedule,
)

MAX_CONSECUTIVE_FAILURES = 10


def _mark_pruned(
    history: dict[str, Any],
    video: dict[str, Any],
    *,
    code: int,
    reason: str,
    detail: str,
) -> None:
    vid = str(video.get("video_id") or "").strip()
    video["privacy"] = "pruned"
    video["publish_pruned"] = True
    video["publish_error_code"] = code
    video["publish_error_reason"] = reason
    video["publish_error"] = detail[:240]
    video["publish_pruned_at"] = datetime.now(timezone.utc).isoformat()
    if vid:
        pruned_ids = [str(x) for x in (history.get("pruned_video_ids") or []) if str(x).strip()]
        if vid not in pruned_ids:
            pruned_ids.append(vid)
        history["pruned_video_ids"] = pruned_ids[-MAX_PRUNED_IDS:]


def _clear_retry_state(video: dict[str, Any]) -> None:
    for key in (
        "publish_retry_count",
        "last_publish_error",
        "last_publish_error_at",
    ):
        video.pop(key, None)


def publish_unlisted_videos(
    history: dict[str, Any],
    *,
    dry_run: bool = False,
    max_consecutive_failures: int = MAX_CONSECUTIVE_FAILURES,
) -> dict[str, int]:
    """Attempt to schedule unlisted non-terminal videos; mark terminal 400/404/410/403 IDs pruned."""
    videos = history.get("videos")
    if not isinstance(videos, list):
        return {"scheduled": 0, "pruned": 0, "deferred": 0, "quota_stopped": 0, "auth_stopped": 0}

    pruned_set = {str(x).strip() for x in (history.get("pruned_video_ids") or []) if str(x).strip()}
    unlisted = [
        v for v in videos
        if isinstance(v, dict)
        and v.get("privacy") == "unlisted"
        and str(v.get("video_id") or "").strip()
        and not is_terminal_video(v)
        and str(v.get("video_id") or "").strip() not in pruned_set
    ]
    if not unlisted:
        print("[publish-unlisted] No unlisted videos found in data/history.json.", flush=True)
        return {"scheduled": 0, "pruned": 0, "deferred": 0, "quota_stopped": 0, "auth_stopped": 0}

    occupied_dates = {
        str(v.get("publish_at") or v.get("published_at") or "")[:10]
        for v in videos
        if isinstance(v, dict)
        and v.get("privacy") in ("public", "scheduled")
        and len(str(v.get("publish_at") or v.get("published_at") or "")) >= 10
    }

    stats = {"scheduled": 0, "pruned": 0, "deferred": 0, "quota_stopped": 0, "auth_stopped": 0}
    for v in unlisted:
        vid = str(v["video_id"]).strip()
        publish_at = next_peak_publish_at(
            hour_utc=20,
            minute_utc=0,
            min_lead_minutes=30,
            occupied_dates=occupied_dates,
        )
        if dry_run:
            print(f"[publish-unlisted] [dry-run] Would schedule {vid} ({v.get('title', '')}) -> {publish_at}", flush=True)
            occupied_dates.add(publish_at[:10])
            stats["scheduled"] += 1
            continue

        try:
            update_video_schedule(vid, privacy_status="public", publish_at=publish_at)
            v["privacy"] = "scheduled"
            v["publish_at"] = publish_at
            _clear_retry_state(v)
            occupied_dates.add(publish_at[:10])
            stats["scheduled"] += 1
            print(f"[publish-unlisted] Scheduled {vid} ({v.get('title', '')}) -> PUBLIC at {publish_at}", flush=True)
        except YouTubeQuotaExceededError as exc:
            stats["quota_stopped"] = 1
            print(f"[publish-unlisted] Quota/upload limit hit; stopping cleanly: {exc}", flush=True)
            break
        except (PermissionError, YouTubeAuthError) as exc:
            stats["auth_stopped"] = 1
            print(f"[publish-unlisted] Auth/permission error; stopping cleanly without pruning: {exc}", flush=True)
            break
        except YouTubeTerminalVideoError as exc:
            _mark_pruned(history, v, code=exc.status_code, reason=exc.reason, detail=str(exc))
            stats["pruned"] += 1
            print(f"[publish-unlisted] Pruned terminal video {vid} (HTTP {exc.status_code} {exc.reason}): {exc}", flush=True)
        except urllib.error.HTTPError as exc:
            body = ""
            try:
                body = exc.read().decode("utf-8", errors="replace")
            except Exception:
                pass
            if is_quota_or_limit_error(exc.code, body):
                stats["quota_stopped"] = 1
                print(f"[publish-unlisted] Quota/upload limit hit; stopping cleanly: HTTP {exc.code}", flush=True)
                break
            if is_permission_error(exc.code, body) or exc.code == 401:
                stats["auth_stopped"] = 1
                print(f"[publish-unlisted] Auth/permission HTTP {exc.code}; stopping cleanly without pruning.", flush=True)
                break
            terminal, reason = is_terminal_video_error(exc.code, body)
            if terminal:
                _mark_pruned(history, v, code=exc.code, reason=reason, detail=f"HTTP {exc.code}: {body[:200]}")
                stats["pruned"] += 1
                print(f"[publish-unlisted] Pruned terminal video {vid} (HTTP {exc.code} {reason}).", flush=True)
            else:
                retries = int(v.get("publish_retry_count") or 0) + 1
                v["publish_retry_count"] = retries
                v["last_publish_error"] = f"HTTP {exc.code}: {body[:180]}"
                v["last_publish_error_at"] = datetime.now(timezone.utc).isoformat()
                if retries >= max_consecutive_failures:
                    _mark_pruned(history, v, code=exc.code, reason="max_retries_exceeded", detail=v["last_publish_error"])
                    stats["pruned"] += 1
                    print(f"[publish-unlisted] Pruned {vid} after {retries} failed runs.", flush=True)
                else:
                    stats["deferred"] += 1
                    print(f"[publish-unlisted] Deferred {vid} ({retries}/{max_consecutive_failures}): HTTP {exc.code}", flush=True)
        except Exception as exc:
            retries = int(v.get("publish_retry_count") or 0) + 1
            v["publish_retry_count"] = retries
            v["last_publish_error"] = str(exc)[:200]
            v["last_publish_error_at"] = datetime.now(timezone.utc).isoformat()
            if retries >= max_consecutive_failures:
                _mark_pruned(history, v, code=0, reason="max_retries_exceeded", detail=v["last_publish_error"])
                stats["pruned"] += 1
                print(f"[publish-unlisted] Pruned {vid} after {retries} failed runs: {exc}", flush=True)
            else:
                stats["deferred"] += 1
                print(f"[publish-unlisted] Deferred {vid} ({retries}/{max_consecutive_failures}): {exc}", flush=True)

    return stats


def _apply_publish_deltas(
    latest: dict[str, Any],
    before_by_vid: dict[str, dict[str, Any]],
    after_history: dict[str, Any],
) -> None:
    """Apply only scheduled/pruned/retry changes onto the latest locked history snapshot."""
    latest_videos = latest.setdefault("videos", [])
    if not isinstance(latest_videos, list):
        latest_videos = []
        latest["videos"] = latest_videos
    latest_by_vid = {
        str(v.get("video_id") or "").strip(): v
        for v in latest_videos
        if isinstance(v, dict) and str(v.get("video_id") or "").strip()
    }
    for v in after_history.get("videos") or []:
        if not isinstance(v, dict):
            continue
        vid = str(v.get("video_id") or "").strip()
        if not vid or vid not in before_by_vid or v == before_by_vid[vid]:
            continue
        target = latest_by_vid.get(vid)
        if target is None:
            continue
        if v.get("privacy") == "scheduled":
            if target.get("privacy") != "public":
                target["privacy"] = "scheduled"
                target["publish_at"] = v.get("publish_at")
            _clear_retry_state(target)
        elif is_terminal_video(v):
            for k in (
                "privacy",
                "publish_pruned",
                "publish_error_code",
                "publish_error_reason",
                "publish_error",
                "publish_pruned_at",
            ):
                if k in v:
                    target[k] = v[k]
        elif target.get("privacy") == "unlisted":
            for k in ("publish_retry_count", "last_publish_error", "last_publish_error_at"):
                if k in v:
                    target[k] = v[k]

    after_pruned = [str(x).strip() for x in (after_history.get("pruned_video_ids") or []) if str(x).strip()]
    if after_pruned:
        merged_pruned = [str(x).strip() for x in (latest.get("pruned_video_ids") or []) if str(x).strip()]
        seen = set(merged_pruned)
        for pid in after_pruned:
            if pid not in seen:
                merged_pruned.append(pid)
                seen.add(pid)
        latest["pruned_video_ids"] = merged_pruned[-MAX_PRUNED_IDS:]


def main() -> None:
    parser = argparse.ArgumentParser(description="Schedule unlisted videos and prune dead terminal IDs")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    _load_env_file(ROOT / ".env")
    # Read snapshot under lock, release immediately so long HTTP retries never exceed lock stale_after.
    with file_lock(HISTORY_PATH):
        working = load_history()
    before_by_vid = {
        str(v.get("video_id") or "").strip(): copy.deepcopy(v)
        for v in (working.get("videos") or [])
        if isinstance(v, dict) and str(v.get("video_id") or "").strip()
    }

    stats = publish_unlisted_videos(working, dry_run=args.dry_run)
    changed = (stats["scheduled"] + stats["pruned"] + stats["deferred"]) > 0
    if changed and not args.dry_run:
        with file_lock(HISTORY_PATH):
            latest = load_history()
            _apply_publish_deltas(latest, before_by_vid, working)
            atomic_write_json(HISTORY_PATH, latest)
        print(
            f"[publish-unlisted] Saved {HISTORY_PATH} "
            f"(scheduled={stats['scheduled']}, pruned={stats['pruned']}, deferred={stats['deferred']}).",
            flush=True,
        )


if __name__ == "__main__":
    main()
