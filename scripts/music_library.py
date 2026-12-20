"""Curated local royalty-free music stem library for The Tony Lab.

Place CC0 / royalty-free audio files in `assets/music/<mood>.mp3` (or `.wav`/`.m4a`/`.ogg`),
or in `assets/music/<mood>_*.mp3`. When present, `mix.py` can layer or substitute them
under the existing sidechain-ducked SFX and 2-pass -14 LUFS mastering; otherwise `mix.py`
falls back seamlessly to its built-in procedural NumPy synths.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_MUSIC_DIR = ROOT / "assets" / "music"
AUDIO_EXTS = (".wav", ".mp3", ".m4a", ".ogg", ".flac")
MOODS = ("bed", "tension", "wonder", "pulse", "mystery", "epic")


def list_stems(music_dir: Path = DEFAULT_MUSIC_DIR) -> dict[str, list[Path]]:
    """Scan `music_dir` and group audio files by mood prefix."""
    grouped: dict[str, list[Path]] = {m: [] for m in MOODS}
    if not music_dir.exists():
        return grouped
    for p in sorted(music_dir.iterdir()):
        if not p.is_file() or p.suffix.lower() not in AUDIO_EXTS:
            continue
        stem = p.stem.lower()
        for mood in MOODS:
            if stem == mood or stem.startswith(f"{mood}_") or stem.startswith(f"{mood}-"):
                grouped[mood].append(p)
                break
    return grouped


def pick_stem(mood: str, *, seed: str = "", music_dir: Path = DEFAULT_MUSIC_DIR) -> Path | None:
    """Deterministically pick a stem matching `mood` (returns None if none exist)."""
    mood_key = str(mood or "bed").strip().lower()
    stems = list_stems(music_dir).get(mood_key) or []
    if not stems:
        return None
    if len(stems) == 1 or not seed:
        return stems[0]
    idx = int(hashlib.sha256(seed.encode("utf-8")).hexdigest(), 16) % len(stems)
    return stems[idx]


def catalog_summary(music_dir: Path = DEFAULT_MUSIC_DIR) -> dict[str, Any]:
    grouped = list_stems(music_dir)
    return {
        "music_dir": str(music_dir),
        "total_stems": sum(len(v) for v in grouped.values()),
        "by_mood": {k: [p.name for p in v] for k, v in grouped.items() if v},
        "fallback": "procedural NumPy synth in mix.py",
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="Inspect local CC0/royalty-free music stems")
    ap.add_argument("--dir", type=Path, default=DEFAULT_MUSIC_DIR)
    ap.add_argument("--pick", default="", help="Mood name to test deterministic selection")
    ap.add_argument("--seed", default="", help="Optional episode slug seed")
    args = ap.parse_args()
    if args.pick:
        chosen = pick_stem(args.pick, seed=args.seed, music_dir=args.dir)
        print(str(chosen) if chosen else "")
    else:
        print(json.dumps(catalog_summary(args.dir), indent=2))


if __name__ == "__main__":
    main()
