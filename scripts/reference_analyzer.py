"""Clean-room REA-Video inspired reference visual, lighting, PBR, camera & audio analyzer for The Tony Lab.

Combines FFmpeg scene/audio telemetry with OpenCV visual measurement (inspired by JuneYaooo/rea-video):
  - Resolution, FPS, duration, audio LUFS / LRA / true peak / silence ratio
  - Shot cut timestamps & pacing band
  - Camera motion classification via optical flow (static | push_in | orbit_pan | dynamic_track)
  - Lighting & PBR signature (key contrast ratio, warm/cool cast bias, highlight bloom %, DOF center sharpness ratio)
  - Color grade profile (top hex swatches, saturation, grade style)
  - Subtitle / packaging zone activity (top vs bottom third edge density)
  - Direct `rea_blueprint` mapping to Deep Dive V6 Three.js `E.render(..., look)` parameters
  - Optional `--videomd <dir>` export writing a layered `VIDEO.md` + `shots/*.jpg` spec.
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

import numpy as np
from PIL import Image

try:
    import cv2  # type: ignore
except Exception:  # pragma: no cover - optional headless fallback
    cv2 = None  # type: ignore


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


def analyze_visual_frames(frames_rgb: list[np.ndarray]) -> dict[str, Any]:
    """Measure REA-style lighting, warm/cool color grade, bloom, shallow DOF, palette swatches & caption zone."""
    if not frames_rgb:
        return {}
    lumas, sat_vals, warm_biases, bloom_pcts, contrasts = [], [], [], [], []
    dof_ratios, top_edges, bot_edges, flow_mags, radial_divs = [], [], [], [], []

    prev_gray: np.ndarray | None = None
    swatches_acc: list[tuple[int, int, int]] = []

    for rgb in frames_rgb:
        arr = rgb.astype(np.float32)
        h, w = arr.shape[:2]
        r, g, b = arr[..., 0], arr[..., 1], arr[..., 2]
        y = 0.299 * r + 0.587 * g + 0.114 * b
        lumas.append(float(y.mean()))
        contrasts.append(float(np.percentile(y, 92) - np.percentile(y, 8)))
        bloom_pcts.append(float((y > 236).mean()) * 100.0)
        warm_biases.append(float((r - b).mean()) / 255.0)

        mx = np.maximum(np.maximum(r, g), b)
        mn = np.minimum(np.minimum(r, g), b)
        sat = np.where(mx > 1.0, (mx - mn) / np.maximum(mx, 1.0), 0.0)
        sat_vals.append(float(sat.mean()) * 255.0)

        # Sample coarse color palette from central stage
        small = np.array(Image.fromarray(rgb).resize((24, 24)))
        med_col = np.median(small.reshape(-1, 3), axis=0).astype(int)
        swatches_acc.append((int(med_col[0]), int(med_col[1]), int(med_col[2])))

        # Edge gradient Laplacian proxy for DOF ratio (center vs periphery) & caption activity (top/bottom 22%)
        gy = np.abs(np.diff(y, axis=0))
        gx = np.abs(np.diff(y, axis=1))
        e_map = gy[:, :-1] + gx[:-1, :]
        cy0, cy1 = int(h * 0.28), int(h * 0.72)
        cx0, cx1 = int(w * 0.22), int(w * 0.78)
        c_sharp = float(e_map[cy0:cy1, cx0:cx1].mean()) if cy1 > cy0 and cx1 > cx0 else 0.0
        border_sharp = max(1e-3, float(e_map[:max(2, int(h * 0.18)), :].mean()))
        dof_ratios.append(c_sharp / border_sharp)
        top_edges.append(float(e_map[:max(2, int(h * 0.25)), :].mean()))
        bot_edges.append(float(e_map[int(h * 0.70):, :].mean()))

        if cv2 is not None:
            gray = cv2.resize(cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY), (160, 284 if h > w else 90))
            if prev_gray is not None:
                flow = cv2.calcOpticalFlowFarneback(prev_gray, gray, None, 0.5, 2, 13, 2, 5, 1.2, 0)
                mag = np.hypot(flow[..., 0], flow[..., 1])
                flow_mags.append(float(mag.mean()))
                fh, fw = flow.shape[:2]
                yy, xx = np.mgrid[0:fh, 0:fw]
                dx = xx - fw * 0.5
                dy = yy - fh * 0.5
                norm_d = np.maximum(1.0, np.hypot(dx, dy))
                rad = (flow[..., 0] * dx + flow[..., 1] * dy) / norm_d
                radial_divs.append(float(rad.mean()))
            prev_gray = gray

    mean_flow = float(np.mean(flow_mags)) if flow_mags else 0.0
    mean_div = float(np.mean(radial_divs)) if radial_divs else 0.0
    if mean_flow < 0.35:
        cam_mode = "static"
    elif abs(mean_div) > 0.22:
        cam_mode = "push_in" if mean_div > 0 else "pull_back"
    else:
        cam_mode = "continuous_track_or_pan"

    avg_warm = float(np.mean(warm_biases))
    avg_bloom = float(np.mean(bloom_pcts))
    avg_dof = float(np.mean(dof_ratios))
    avg_sat = float(np.mean(sat_vals))
    avg_luma = float(np.mean(lumas))

    uniq_hex: list[str] = []
    for r, g, b in swatches_acc:
        hx = f"#{r:02X}{g:02X}{b:02X}"
        if hx not in uniq_hex:
            uniq_hex.append(hx)
        if len(uniq_hex) >= 5:
            break

    top_e = float(np.mean(top_edges))
    bot_e = float(np.mean(bot_edges))
    cap_zone = "upper" if top_e > bot_e * 1.15 else "lower"
    grade = "warm_filmic" if avg_warm > 0.03 else "cool_scientific" if avg_warm < -0.04 else "neutral_balanced"

    return {
        "camera_motion": cam_mode,
        "mean_optical_flow": round(mean_flow, 3),
        "radial_divergence": round(mean_div, 3),
        "lighting": {
            "mean_luma": round(avg_luma, 1),
            "contrast_span": round(float(np.mean(contrasts)), 1),
            "warm_cool_bias": round(avg_warm, 3),
            "highlight_bloom_pct": round(avg_bloom, 2),
            "dof_center_ratio": round(avg_dof, 2),
            "shallow_dof_detected": avg_dof >= 1.35,
        },
        "color_grade": {
            "style": grade,
            "mean_saturation": round(avg_sat, 1),
            "swatches": uniq_hex,
        },
        "packaging": {
            "caption_zone": cap_zone,
            "top_edge_energy": round(top_e, 2),
            "bottom_edge_energy": round(bot_e, 2),
        },
        "deep_dive_look_preset": {
            "exposure": round(max(0.9, min(1.25, 0.95 + avg_luma / 420.0)), 2),
            "warm": round(max(-0.08, min(0.12, avg_warm * 0.65)), 3),
            "bloom": round(max(0.2, min(0.65, 0.24 + avg_bloom * 0.05)), 2),
            "aperture": 0.0022 if avg_dof >= 1.35 else 0.0012,
            "contrast": round(max(1.02, min(1.16, 1.0 + float(np.mean(contrasts)) / 1400.0)), 2),
        },
    }


def _sample_video_frames(v_path: Path, max_samples: int = 12) -> tuple[list[np.ndarray], Path | None]:
    tmp_frames = Path(tempfile.mkdtemp(prefix="tl-ref-frames-"))
    res = subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-v", "error", "-i", str(v_path),
            "-vf", "fps=0.5,scale=360:-2", "-frames:v", str(max_samples),
            str(tmp_frames / "f_%03d.jpg"),
        ],
        capture_output=True,
        text=True,
        check=False,
        timeout=120,
    )
    frames: list[np.ndarray] = []
    if res.returncode == 0:
        for p in sorted(tmp_frames.glob("f_*.jpg"))[:max_samples]:
            with Image.open(p) as im:
                frames.append(np.array(im.convert("RGB")))
    return frames, tmp_frames


def write_videomd_bundle(brief: dict[str, Any], frames_dir: Path | None, out_dir: Path) -> Path:
    """Export a JuneYaooo/rea-video inspired layered VIDEO.md breakdown folder."""
    out_dir.mkdir(parents=True, exist_ok=True)
    shots_dir = out_dir / "shots"
    shots_dir.mkdir(parents=True, exist_ok=True)
    if frames_dir and frames_dir.exists():
        for idx, jpg in enumerate(sorted(frames_dir.glob("f_*.jpg")), 1):
            shutil.copy2(jpg, shots_dir / f"shot_{idx:03d}.jpg")

    (out_dir / "breakdown.json").write_text(json.dumps(brief, indent=2) + "\n", encoding="utf-8")
    vis = brief.get("visual") or {}
    lt = vis.get("lighting") or {}
    cg = vis.get("color_grade") or {}
    look = vis.get("deep_dive_look_preset") or {}
    pac = brief.get("pacing") or {}
    aud = brief.get("audio") or {}

    md = (
        f"# VIDEO.md — REA Visual & Craft Breakdown\n\n"
        f"- **Source:** `{brief.get('source', '')}`\n"
        f"- **Media:** {brief.get('media', {}).get('width', '?')}x{brief.get('media', {}).get('height', '?')} "
        f"@ {brief.get('media', {}).get('fps', '?')} fps, {brief.get('media', {}).get('duration_sec', 0)}s\n\n"
        f"## Camera & Pacing\n"
        f"- **Motion:** `{vis.get('camera_motion', 'unknown')}` (flow={vis.get('mean_optical_flow', 0)}, div={vis.get('radial_divergence', 0)})\n"
        f"- **Cut Cadence:** {pac.get('cut_count', 0)} cuts ({pac.get('cuts_per_10s', 0)}/10s, `{pac.get('pace_band', 'deliberate')}`)\n\n"
        f"## Lighting, PBR & Grade\n"
        f"- **Mean Luma / Contrast:** {lt.get('mean_luma', 0)} / {lt.get('contrast_span', 0)}\n"
        f"- **Warm/Cool Bias:** {lt.get('warm_cool_bias', 0)} (`{cg.get('style', 'neutral')}`)\n"
        f"- **Highlight Bloom %:** {lt.get('highlight_bloom_pct', 0)}% · **DOF Center Sharpness Ratio:** {lt.get('dof_center_ratio', 0)}\n"
        f"- **Palette Swatches:** {', '.join(cg.get('swatches') or [])}\n\n"
        f"## Deep Dive V6 Render Look Preset\n"
        f"```json\n{json.dumps(look, indent=2)}\n```\n\n"
        f"## Audio Profile\n"
        f"- **LUFS:** {aud.get('lufs', '?')} dB · **True Peak:** {aud.get('true_peak_dbtp', '?')} dBTP · **Silence:** {aud.get('silence_ratio', 0):.1%}\n"
    )
    vm_path = out_dir / "VIDEO.md"
    vm_path.write_text(md, encoding="utf-8")
    return vm_path


def analyze_video(source: str, *, scene_threshold: float = 0.28, videomd_dir: str = "") -> dict[str, Any]:
    """Analyze a local video file or YouTube URL (with optional VIDEO.md export)."""
    tmp_dir: tempfile.TemporaryDirectory[str] | None = None
    tmp_frames: Path | None = None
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
        frames, tmp_frames = _sample_video_frames(v_path, max_samples=12)
        visual = analyze_visual_frames(frames) if frames else {}

        recs = [
            f"Match cut cadence near {pacing['cuts_per_10s']} cuts/10s ({pacing['pace_band']} pace).",
            f"Target opening cut <= {min(2.2, max(0.8, pacing['first_cut_sec'])):.1f}s to mirror hook rhythm.",
            f"Keep narration tight (reference silence ratio={audio.get('silence_ratio', 0.0):.1%}).",
        ]
        if visual:
            recs.append(
                f"Apply Deep Dive look preset: exposure={visual['deep_dive_look_preset']['exposure']}, "
                f"warm={visual['deep_dive_look_preset']['warm']}, bloom={visual['deep_dive_look_preset']['bloom']}."
            )

        brief: dict[str, Any] = {
            "source": source,
            "status": "ok",
            "media": meta,
            "pacing": pacing,
            "audio": audio,
            "visual": visual,
            "transcript_words": len(transcript.split()),
            "transcript_excerpt": transcript[:600],
            "recommendations": recs,
        }
        if videomd_dir:
            vm = write_videomd_bundle(brief, tmp_frames, Path(videomd_dir))
            brief["videomd_path"] = str(vm)
        return brief
    finally:
        if tmp_frames and tmp_frames.exists():
            shutil.rmtree(tmp_frames, ignore_errors=True)
        if tmp_dir is not None:
            tmp_dir.cleanup()


def main() -> None:
    ap = argparse.ArgumentParser(description="Analyze pacing, PBR/lighting & loudness of a reference video")
    ap.add_argument("source", help="Local MP4 path or YouTube URL")
    ap.add_argument("--threshold", type=float, default=0.28, help="FFmpeg scene detect threshold")
    ap.add_argument("--out", default="", help="Optional JSON output path")
    ap.add_argument("--videomd", default="", help="Optional directory to write layered VIDEO.md + shot frames")
    args = ap.parse_args()
    brief = analyze_video(args.source, scene_threshold=args.threshold, videomd_dir=args.videomd)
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
