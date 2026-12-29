"""Pre-upload broadcast QA gate for rendered Short (9:16) and Long-Form (16:9) MP4s."""
from __future__ import annotations

import argparse
import json
import math
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

TARGET_LUFS = -14.0
TARGET_TRUE_PEAK_DBTP = -1.5
MAX_TRUE_PEAK_DBTP = -1.0


def _safe_float(val: Any, default: float) -> float:
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def _parse_fps(rate: Any) -> float | None:
    """Parse an ffprobe rational frame rate string like '24/1' or '30000/1001'."""
    s = str(rate or "").strip()
    if not s:
        return None
    if "/" in s:
        parts = s.split("/", 1)
        try:
            num, den = float(parts[0]), float(parts[1])
            return (num / den) if den > 0 and math.isfinite(num / den) else None
        except (ValueError, ZeroDivisionError):
            return None
    try:
        val = float(s)
        return val if math.isfinite(val) else None
    except ValueError:
        return None


def _probe_streams(mp4_path: Path) -> dict[str, Any]:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "stream=codec_type,codec_name,width,height,r_frame_rate,pix_fmt,color_space,channels,sample_rate,duration:format=duration",
            "-of",
            "json",
            str(mp4_path),
        ],
        text=True,
        timeout=60,
    )
    return json.loads(out)


def _measure_loudness(mp4_path: Path) -> dict[str, float]:
    try:
        res = subprocess.run(
            [
                "ffmpeg",
                "-hide_banner",
                "-i",
                str(mp4_path),
                "-af",
                f"loudnorm=I={TARGET_LUFS:g}:TP={TARGET_TRUE_PEAK_DBTP:g}:LRA=7:print_format=json",
                "-f",
                "null",
                "-",
            ],
            capture_output=True,
            text=True,
            check=False,
            timeout=120,
        )
    except (subprocess.TimeoutExpired, OSError):
        return {}
    m = re.findall(r"\{[\s\S]*?\}", res.stderr or "")
    if not m:
        return {}
    try:
        data = json.loads(m[-1])
        return {
            "lufs": _safe_float(data.get("input_i"), -99.0),
            "true_peak": _safe_float(data.get("input_tp"), 0.0),
            "lra": _safe_float(data.get("input_lra"), 0.0),
        }
    except Exception:
        return {}


def _detect_video_glitches(mp4_path: Path, total_dur: float) -> tuple[list[str], list[str]]:
    try:
        res = subprocess.run(
            [
                "ffmpeg",
                "-hide_banner",
                "-i",
                str(mp4_path),
                "-vf",
                "blackdetect=d=0.6:pix_th=0.05,freezedetect=n=0.002:d=3.0",
                "-an",
                "-f",
                "null",
                "-",
            ],
            capture_output=True,
            text=True,
            check=False,
            timeout=180,
        )
    except (subprocess.TimeoutExpired, OSError) as exc:
        return [f"video glitch scan failed: {exc}"], []
    stderr = res.stderr or ""
    black_issues: list[str] = []
    for bm in re.finditer(r"black_start:([0-9.]+)\s+black_end:([0-9.]+)\s+black_duration:([0-9.]+)", stderr):
        bs, be, bd = float(bm.group(1)), float(bm.group(2)), float(bm.group(3))
        # Ignore intentional 0.35s intro/0.45s outro fades
        if bs > 0.40 and be < max(0.0, total_dur - 0.50) and bd > 0.60:
            black_issues.append(f"mid-video black {bs:.2f}s-{be:.2f}s ({bd:.2f}s)")

    freeze_issues: list[str] = []
    for fm in re.finditer(r"lavfi\.freezedetect\.freeze_duration:\s*([0-9.]+)", stderr):
        fd = float(fm.group(1))
        if fd > 3.5:
            freeze_issues.append(f"frozen frames ({fd:.2f}s)")
    return black_issues, freeze_issues


def validate_render(
    mp4_path: Path,
    *,
    aspect: str = "9x16",
    max_true_peak_dbtp: float = MAX_TRUE_PEAK_DBTP,
) -> dict[str, Any]:
    """Validate stream specs, audio loudness, true-peak ceiling, and visual black/freeze defects."""
    issues: list[str] = []
    if not mp4_path.exists() or mp4_path.stat().st_size < 10_000:
        return {"passed": False, "issues": [f"missing or empty MP4: {mp4_path}"], "metrics": {}}

    try:
        probe = _probe_streams(mp4_path)
    except Exception as exc:
        return {"passed": False, "issues": [f"ffprobe failed / corrupt MP4: {exc}"], "metrics": {}}
    streams = probe.get("streams") or []
    v = next((s for s in streams if s.get("codec_type") == "video"), None)
    a = next((s for s in streams if s.get("codec_type") == "audio"), None)
    dur = _safe_float((probe.get("format") or {}).get("duration"), 0.0)
    if not math.isfinite(dur) or dur < 0.0:
        dur = 0.0

    exp_w, exp_h = (1920, 1080) if aspect == "16x9" else (1080, 1920)
    if not v:
        issues.append("missing video stream")
    else:
        if v.get("codec_name") != "h264":
            issues.append(f"unexpected video codec {v.get('codec_name')!r}")
        if (v.get("width"), v.get("height")) != (exp_w, exp_h):
            issues.append(f"unexpected dimensions {v.get('width')}x{v.get('height')} != {exp_w}x{exp_h}")
        if v.get("pix_fmt") not in ("yuv420p", "yuvj420p"):
            issues.append(f"unexpected pix_fmt {v.get('pix_fmt')!r}")
        fps_val = _parse_fps(v.get("r_frame_rate"))
        if fps_val is None or fps_val < 23.5 or fps_val > 60.5:
            issues.append(f"unexpected fps {v.get('r_frame_rate')!r}")

    if not a:
        issues.append("missing audio stream")
    else:
        if int(_safe_float(a.get("sample_rate"), 0)) != 48000:
            issues.append(f"audio sample_rate={a.get('sample_rate')} != 48000")
        if int(_safe_float(a.get("channels"), 0)) != 2:
            issues.append(f"audio channels={a.get('channels')} != 2")
        a_dur = _safe_float(a.get("duration"), dur)
        v_dur = _safe_float((v or {}).get("duration"), dur)
        if not math.isfinite(a_dur):
            a_dur = dur
        if not math.isfinite(v_dur):
            v_dur = dur
        if abs(v_dur - a_dur) > 0.35:
            issues.append(f"A/V duration mismatch: video={v_dur:.2f}s audio={a_dur:.2f}s")

    if aspect == "9x16" and dur > 59.5:
        issues.append(f"Short exceeds 59.5s limit ({dur:.2f}s)")
    elif dur < 5.0:
        issues.append(f"duration too short ({dur:.2f}s)")

    loud = _measure_loudness(mp4_path)
    if a and not loud:
        issues.append("audio loudness measurement failed")
    elif loud:
        lufs = loud.get("lufs", -99.0)
        tp = loud.get("true_peak", 0.0)
        silent = math.isnan(lufs) or lufs < -45.0
        if silent:
            issues.append(f"audio silent ({lufs:.2f} LUFS)")
        elif lufs < -18.0 or lufs > -12.0:
            issues.append(f"loudness out of range ({lufs:.2f} LUFS)")
        if not silent:
            if math.isnan(tp) or tp > max_true_peak_dbtp:
                issues.append(f"true peak clipping ({tp:.2f} dBTP > {max_true_peak_dbtp:.2f} dBTP)")

    blacks, freezes = _detect_video_glitches(mp4_path, dur)
    issues.extend(blacks)
    issues.extend(freezes)

    return {
        "passed": len(issues) == 0,
        "issues": issues,
        "metrics": {
            "duration_sec": round(dur, 2),
            "max_true_peak_dbtp": max_true_peak_dbtp,
            **loud,
        },
    }


def enforce_fatal_qa_gate(gate: dict[str, Any]) -> None:
    """Raise RuntimeError if rendered media has unrecoverable broadcast stream or silence defects."""
    fatal_tokens = (
        "audio silent",
        "missing audio",
        "missing video",
        "missing or empty MP4",
        "ffprobe failed",
        "corrupt",
        "unexpected dimensions",
        "unexpected video codec",
        "A/V duration mismatch",
    )
    fatal_issues = [iss for iss in gate.get("issues", []) if any(tok in iss for tok in fatal_tokens)]
    if fatal_issues:
        raise RuntimeError(f"Broadcast QA gate failed fatally: {fatal_issues}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("mp4", type=Path)
    ap.add_argument("--aspect", default="9x16", choices=("9x16", "16x9"))
    ap.add_argument("--max-tp", type=float, default=MAX_TRUE_PEAK_DBTP)
    args = ap.parse_args()
    res = validate_render(args.mp4, aspect=args.aspect, max_true_peak_dbtp=args.max_tp)
    print(json.dumps(res, indent=2))
    sys.exit(0 if res["passed"] else 1)


if __name__ == "__main__":
    main()
