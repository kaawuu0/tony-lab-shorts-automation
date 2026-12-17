"""Schedule any previously-unlisted videos in data/history.json to go public once a day at peak UTC time."""
from __future__ import annotations

import json
from pathlib import Path

from pipeline import HISTORY_PATH, ROOT, _load_env_file, load_history, save_history
from youtube_upload import next_peak_publish_at, update_video_schedule


def main() -> None:
    _load_env_file(ROOT / ".env")
    history = load_history()
    videos = history.get("videos", [])
    unlisted = [v for v in videos if v.get("privacy") == "unlisted" and v.get("video_id")]
    if not unlisted:
        print("[publish-unlisted] No unlisted videos found in data/history.json.", flush=True)
        return

    occupied_dates = {
        str(v.get("publish_at") or v.get("published_at") or "")[:10]
        for v in videos
        if v.get("privacy") in ("public", "scheduled")
    }
    updated = 0
    for v in unlisted:
        vid = v["video_id"]
        publish_at = next_peak_publish_at(hour_utc=20, minute_utc=0, min_lead_minutes=30, occupied_dates=occupied_dates)
        occupied_dates.add(publish_at[:10])
        try:
            update_video_schedule(vid, privacy_status="public", publish_at=publish_at)
            v["privacy"] = "scheduled"
            v["publish_at"] = publish_at
            updated += 1
            print(f"[publish-unlisted] Scheduled {vid} ({v.get('title', '')}) -> PUBLIC at {publish_at}", flush=True)
        except Exception as exc:
            print(f"[publish-unlisted] Failed {vid}: {exc}", flush=True)

    if updated:
        save_history(history)
        print(f"[publish-unlisted] Updated {updated} video(s) in {HISTORY_PATH}.", flush=True)


if __name__ == "__main__":
    main()
