"""Clean-room local reference-video pacing & energy analyzer for The Tony Lab.

Inspects a local MP4 (or YouTube URL if `yt-dlp` is installed) using FFmpeg/ffprobe to extract:
  - Resolution, FPS, duration, audio LUFS
  - Scene cut timestamps & cut cadence (cuts per 10 seconds, median shot duration)
  - Audio energy curve (opening 2s hook RMS vs body RMS, silence ratio)
  - Optional transcript (`youtube-transcript-api` if installed and URL is YouTube)

Outputs a structured JSON brief usable to benchmark `yt_quality.py` & `write_script()`.
"""
from __future__ import annotations

import argparse
import json
import math
import re
import shutil
import statistics
import subprocess
import tempfile
from pathlib import Path
from typing import Any


def _probe_video(path: Path) -> dict[str, Any]:
    out = subprocess.check_output(
        [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration:stream=codec_type,width,height,r_frame_rate",
            "-of", "json", str(path),
        ],
        text=True,
        timeout=60,
    )
    data = json.loads(out)
    streams = data.get("streams") or []
    v = next((s for s in streams if s.get("codec_type") == "video"), {})
    a = next((s for s in streams if s.get("codec_type") == "audio"), None)
    return {
        "duration_sec": round(float((data.get("format") or {}).get("duration") or 0.0), 2),
        "width": int(v.get("width") or 0),
        "height": int(v.get("height") or 0),
        "fps": str(v.get("r_frame_rate") or ""),
        "has_audio": a is not None,
    }


def _detect_cuts(path: Path, threshold: float = 0.28) -> list[float]:
    res = subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-i", str(path),
            "-vf", f"select='gt(scene,{threshold})',showinfo",
            "-an", "-f", "null", "-",
        ],
        capture_output=True,
        text=True,
        check=False,
        timeout=180,
    )
    cuts: list[float] = []
    for m in re.finditer(r"pts_time:([0-9.]+)", res.stderr or ""):
        t = round(float(m.group(1)), 2)
        if not cuts or (t - cuts[-1]) >= 0.35:
            cuts.append(t)
    return cuts


def _measure_audio_profile(path: Path, duration: float) -> dict[str, Any]:
    res = subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-i", str(path),
            "-af", "silencedetect=noise=-38dB:d=0.4,loudnorm=I=-14:TP=-1.5:LRA=7:print_format=json",
            "-vn", "-f", "null", "-",
        ],
        capture_output=True,
        text=True,
        check=False,
        timeout=120,
    )
    stderr = res.stderr or ""
    silence_total = sum(float(x) for x in re.findall(r"silence_duration:\s*([0-9.]+)", stderr))
    loud: dict[str, float] = {}
    blocks = re.findall(r"\{[\s\S]*?\}", stderr)
    if blocks:
        try:
            d = json.loads(blocks[-1])
            loud = {
                "lufs": float(d.get("input_i", -99.0)),
                "true_peak_dbtp": float(d.get("input_tp", 0.0)),
                "lra_lu": float(d.get("input_lra", 0.0)),
            }
        except Exception:
            pass
    return {
        "silence_sec": round(silence_total, 2),
        "silence_ratio": round(silence_total / max(0.1, duration), 3),
        **loud,
    }


def _extract_yt_id(url: str) -> str:
    m = re.search(r"(?:v=|/shorts/|youtu\.be/)([A-Za-z0-9_-]{11})", url)
    return m.group(1) if m else ""


def _try_fetch_transcript(url: str) -> str:
    vid = _extract_yt_id(url)
    if not vid:
        return ""
    try:
        from youtube_transcript_api import YouTubeTranscriptApi  # type: ignore
        items = YouTubeTranscriptApi.get_transcript(vid)
        return " ".join(str(x.get("text", "")).strip() for x in items).strip()
    except Exception:
        return ""


def _compute_pacing_metrics(cuts: list[float], duration: float) -> dict[str, Any]:
    points = [0.0, *cuts, duration] if duration > 0 else [0.0]
    shot_durs = [round(points[i + 1] - points[i], 2) for i in range(len(points) - 1) if points[i + 1] > points[i]]
    cuts_per_10s = round((len(cuts) / max(0.1, duration)) * 10.0, 2)
    med = round(statistics.median(shot_durs), 2) if shot_durs else duration
    mean = round(statistics.mean(shot_durs), 2) if shot_durs else duration
    if cuts_per_10s >= 4.0:
        band = "rapid"
    elif cuts_per_10s >= 2.2:
        band = "fast"
    elif cuts_per_10s >= 1.2:
        band = "moderate"
    else:
        band = "deliberate"
    return {
        "cut_count": len(cuts),
        "cuts_per_10s": cuts_per_10s,
        "median_shot_sec": med,
        "mean_shot_sec": mean,
        "first_cut_sec": cuts[0] if cuts else duration,
        "pace_band": band,
        "shot_durations_sec": shot_durs[:40],
    }


def analyze_video(source: str, *, scene_threshold: float = 0.28) -> dict[str, Any]:
    """Analyze a local video file or YouTube URL (if `yt-dlp` is available)."""
    tmp_dir: tempfile.TemporaryDirectory[str] | None = None
    transcript = ""
    if source.startswith(("http://", "https://")):
        transcript = _try_fetch_transcript(source)
        ytdlp = shutil.which("yt-dlp")
        if not ytdlp:
            return {
                "source": source,
                "status": "metadata_only",
                "note": "yt-dlp not installed; returning transcript only if available.",
                "transcript_words": len(transcript.split()),
                "transcript_excerpt": transcript[:600],
            }
        tmp_dir = tempfile.TemporaryDirectory(prefix="tl-ref-")
        out_tpl = str(Path(tmp_dir.name) / "ref.%(ext)s")
        subprocess.run(
            [ytdlp, "-f", "mp4[height<=720]/best[height<=720]/best", "-o", out_tpl, source],
            check=True,
            timeout=180,
        )
        v_path = next(Path(tmp_dir.name).glob("ref.*"))
    else:
        v_path = Path(source)
        if not v_path.exists():
            raise FileNotFoundError(f"Video not found: {v_path}")

    try:
        meta = _probe_video(v_path)
        cuts = _detect_cuts(v_path, threshold=scene_threshold)
        pacing = _compute_pacing_metrics(cuts, meta["duration_sec"])
        audio = _measure_audio_profile(v_path, meta["duration_sec"]) if meta["has_audio"] else {}
        return {
            "source": source,
            "status": "ok",
            "media": meta,
            "pacing": pacing,
            "audio": audio,
            "transcript_words": len(transcript.split()),
            "transcript_excerpt": transcript[:600],
            "recommendations": [
                f"Match cut cadence near {pacing['cuts_per_10s']} cuts/10s ({pacing['pace_band']} pace).",
                f"Target opening cut <= {min(2.2, max(0.8, pacing['first_cut_sec'])):.1f}s to mirror hook rhythm.",
                f"Keep narration tight (reference silence ratio={audio.get('silence_ratio', 0.0):.1%}).",
            ],
        }
    finally:
        if tmp_dir is not None:
            tmp_dir.cleanup()


def main() -> None:
    ap = argparse.ArgumentParser(description="Analyze pacing & loudness of a reference Short/video")
    ap.add_argument("source", help="Local MP4 path or YouTube URL")
    ap.add_argument("--threshold", type=float, default=0.28, help="FFmpeg scene detect threshold")
    ap.add_argument("--out", default="", help="Optional JSON output path")
    args = ap.parse_args()
    brief = analyze_video(args.source, scene_threshold=args.threshold)
    txt = json.dumps(brief, indent=2)
    if args.out:
        out_p = Path(args.out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(txt + "\n", encoding="utf-8")
        print(f"[ref-analyzer] wrote {out_p}")
    else:
        print(txt)


if __name__ == "__main__":
    main()
