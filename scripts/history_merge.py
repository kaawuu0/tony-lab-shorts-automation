"""Conflict-safe history.json merger & GitHub Actions push helper for concurrent Shorts + Long-Form runs."""
from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
HISTORY_PATH = ROOT / "data" / "history.json"


def merge_histories(base_doc: dict[str, Any], incoming_doc: dict[str, Any]) -> dict[str, Any]:
    merged = dict(base_doc or {})
    for k in ("channel_id", "channel_name", "handle"):
        if incoming_doc.get(k) and not merged.get(k):
            merged[k] = incoming_doc[k]

    by_key: dict[str, dict[str, Any]] = {}
    ordered_keys: list[str] = []
    for src in (base_doc.get("videos") or [], incoming_doc.get("videos") or []):
        for item in src:
            if not isinstance(item, dict):
                continue
            vid = str(item.get("video_id") or "").strip()
            key = vid or f"{item.get('topic', '')}::{item.get('published_at', '')}"
            if not key:
                continue
            if key not in by_key:
                ordered_keys.append(key)
                by_key[key] = dict(item)
            else:
                # Merge telemetry metrics while preferring richer record
                cur = by_key[key]
                cur.update({k: v for k, v in item.items() if v is not None})

    merged["videos"] = sorted(
        [by_key[k] for k in ordered_keys],
        key=lambda v: str(v.get("published_at") or ""),
    )
    return merged


def safe_git_sync_history(commit_msg: str) -> None:
    if not HISTORY_PATH.exists():
        return
    local_doc = json.loads(HISTORY_PATH.read_text(encoding="utf-8"))
    for _ in range(3):
        subprocess.run(["git", "fetch", "origin", "main"], check=False)
        try:
            remote_raw = subprocess.check_output(["git", "show", "origin/main:data/history.json"], text=True)
            remote_doc = json.loads(remote_raw)
        except Exception:
            remote_doc = {}
        merged = merge_histories(remote_doc, local_doc)
        if remote_doc.get("videos") == merged.get("videos"):
            print("[history] already synced with origin/main; no commit needed.", flush=True)
            return
        subprocess.run(["git", "checkout", "--", "data/history.json"], check=False)
        subprocess.run(["git", "pull", "--rebase", "--autostash", "origin", "main"], check=False)
        HISTORY_PATH.write_text(json.dumps(merged, indent=2) + "\n", encoding="utf-8")
        subprocess.run(["git", "add", "data/history.json"], check=True)
        subprocess.run(["git", "commit", "-m", commit_msg], check=False)
        push = subprocess.run(["git", "push", "origin", "main"], check=False)
        if push.returncode == 0:
            print("[history] cleanly merged & pushed data/history.json.", flush=True)
            return
    print("[history] warn: could not push history after 3 attempts.", flush=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--commit-message", default="chore: update analytics history [skip ci]")
    args = ap.parse_args()
    safe_git_sync_history(args.commit_message)


if __name__ == "__main__":
    main()
