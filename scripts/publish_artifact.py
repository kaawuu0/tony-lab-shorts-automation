"""Publish a previously rendered GitHub Actions Short artifact directly from CI."""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if str(Path(__file__).resolve().parent) not in sys.path:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from pipeline import (
    DEFAULT_STYLE,
    MIN_PUBLISH_QA_SCORE,
    load_channel_profile,
    load_history,
    occupied_dates,
    resolve_publish_at,
    save_history,
)
from qa_gate import enforce_fatal_qa_gate, validate_render
from youtube_upload import YouTubeQuotaExceededError, upload_video


def _pick_artifact_files(artifact_dir: Path) -> dict[str, Path | None]:
    """Locate the rendered MP4, meta JSON, script.json, and vision_qa.json inside an extracted artifact."""
    mp4s = sorted(artifact_dir.rglob("*.mp4"), key=lambda p: p.stat().st_size if p.exists() else 0, reverse=True)
    if not mp4s:
        raise FileNotFoundError(f"No .mp4 file found inside artifact directory: {artifact_dir}")
    mp4_path = mp4s[0]
    slug = mp4_path.stem

    metas = list(artifact_dir.rglob(f"{slug}-meta.json")) or list(artifact_dir.rglob("*-meta.json"))
    scripts = list(artifact_dir.rglob("script.json"))
    vqas = list(artifact_dir.rglob("vision_qa.json"))
    return {
        "mp4": mp4_path,
        "meta": metas[0] if metas else None,
        "script": scripts[0] if scripts else None,
        "vision_qa": vqas[0] if vqas else None,
    }


def publish_from_artifact_dir(
    artifact_dir: Path,
    *,
    privacy: str = "public",
    publish_mode: str = "schedule",
    style: str = DEFAULT_STYLE,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Validate and publish a previously rendered Short artifact from `artifact_dir`."""
    files = _pick_artifact_files(artifact_dir)
    mp4_path = files["mp4"]
    assert mp4_path is not None

    meta_data: dict[str, Any] = {}
    if files["meta"] is not None:
        meta_data = json.loads(files["meta"].read_text(encoding="utf-8"))

    script_data: dict[str, Any] = {}
    if files["script"] is not None:
        script_data = json.loads(files["script"].read_text(encoding="utf-8"))

    qa_score = 0
    qa_ok = False
    if files["vision_qa"] is not None:
        vqa = json.loads(files["vision_qa"].read_text(encoding="utf-8"))
        qa_ok = bool(vqa.get("qa_ok", False))
        qa_score = int(vqa.get("qa_score", 0))

    gate = validate_render(mp4_path, aspect="9x16")
    print(f"[qa-gate] render={gate['passed']} issues={gate['issues']} metrics={gate['metrics']}", flush=True)
    enforce_fatal_qa_gate(gate)

    if privacy == "public" and files["vision_qa"] is not None and qa_score < MIN_PUBLISH_QA_SCORE:
        raise RuntimeError(
            f"Vision QA score {qa_score}/10 < {MIN_PUBLISH_QA_SCORE}/10; refusing to publish low-quality Short."
        )

    profile = load_channel_profile()
    topic = str(script_data.get("title") or meta_data.get("title") or mp4_path.stem).strip()
    title = str(meta_data.get("title") or topic).strip()
    description = str(
        meta_data.get("description")
        or f"{topic}\n\n#shorts #whatif #facts #science #explained #animation #didyouknow"
    ).strip()
    tags = list(meta_data.get("tags") or list(profile.get("keywords") or ["shorts", "whatif", "facts", "science"])[:7])

    print(f"[artifact] mp4={mp4_path.name} ({mp4_path.stat().st_size} bytes)", flush=True)
    print(f"[meta] title={title!r}", flush=True)

    if dry_run:
        print(f"[done] Dry run complete for artifact: {mp4_path}", flush=True)
        return {"dry_run": True, "title": title, "mp4": str(mp4_path)}

    history = load_history()
    publish_at: str | None = None
    if privacy == "public" and publish_mode == "schedule":
        taken = occupied_dates(history, fmt="short")
        publish_at = resolve_publish_at(
            hour_utc=20,
            minute_utc=0,
            min_lead_minutes=30,
            occupied_dates=taken,
            recover_same_day=True,
        )
        print(f"[schedule] Scheduling previously rendered Short to go PUBLIC at {publish_at}", flush=True)

    cat_id = str(profile.get("youtube_category_id") or "27")
    print(f"[upload] Uploading Short to YouTube ({'scheduled:' + publish_at if publish_at else privacy})...", flush=True)
    try:
        res = upload_video(
            mp4_path,
            title=title,
            description=description,
            tags=tags,
            category_id=cat_id,
            privacy_status=privacy,
            publish_at=publish_at,
            dedup_key=mp4_path.stem,
        )
    except YouTubeQuotaExceededError as exc:
        print(f"[upload-quota] {exc}; stopping cleanly without corrupting history.", flush=True)
        return {"quota_exceeded": True, "title": title}

    vid = str(res.get("id") or "").strip()
    yt_url = f"https://www.youtube.com/shorts/{vid}" if vid else ""
    print(f"[uploaded] {yt_url}", flush=True)

    existing_ids = {str(v.get("video_id") or "") for v in (history.get("videos") or []) if isinstance(v, dict)}
    if vid and vid not in existing_ids:
        history.setdefault("videos", []).append(
            {
                "schema_version": 2,
                "format": "short",
                "topic": topic,
                "title": title,
                "style": style,
                "music_mood": str(script_data.get("music") or "bed"),
                "video_id": vid,
                "url": yt_url,
                "privacy": "scheduled" if publish_at else privacy,
                "publish_at": publish_at or datetime.now(timezone.utc).isoformat(),
                "published_at": datetime.now(timezone.utc).isoformat(),
                "metrics": {
                    "duration_sec": gate.get("metrics", {}).get("duration_sec"),
                    "lufs": gate.get("metrics", {}).get("lufs"),
                    "true_peak_dbtp": gate.get("metrics", {}).get("true_peak"),
                    "lra_lu": gate.get("metrics", {}).get("lra"),
                    "qa_gate_passed": gate["passed"],
                    "vision_qa_ok": qa_ok,
                    "vision_qa_score": qa_score,
                    "uploaded_from_artifact": True,
                },
                "sources": list(script_data.get("sources") or []),
            }
        )
        save_history(history)
    return {"video_id": vid, "url": yt_url, "publish_at": publish_at, "title": title}


def main() -> None:
    parser = argparse.ArgumentParser(description="Publish a previously rendered Short artifact from CI.")
    parser.add_argument("--artifact-dir", required=True, help="Directory containing extracted GitHub Actions artifact")
    parser.add_argument("--privacy", default="public", choices=("public", "unlisted", "private"))
    parser.add_argument("--publish-mode", default="schedule", choices=("schedule", "immediate"))
    parser.add_argument("--style", default=DEFAULT_STYLE, choices=("deep-dive", "inside-out"))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    publish_from_artifact_dir(
        Path(args.artifact_dir),
        privacy=args.privacy,
        publish_mode=args.publish_mode,
        style=args.style,
        dry_run=args.dry_run,
    )


if __name__ == "__main__":
    main()
