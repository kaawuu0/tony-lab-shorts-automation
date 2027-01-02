"""Automated Studio V4 16:9 Full-Screen Long-Form Deep Dive pipeline for The Tony Lab."""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import textwrap
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

from ai_clients import GEMINI_PRO_MODELS, call_gemini, call_nvidia, extract_json, get_ai_telemetry
from pipeline import (
    ALLOWED_MUSIC,
    CURATED_SVG_ASSETS,
    EVERGREEN_FALLBACK_TOPICS,
    MIN_PUBLISH_QA_SCORE,
    ROOT,
    SKILL_DIR,
    _fetch_live_science_trends,
    _is_duplicate_topic,
    _load_env_file,
    _match_rss_source_urls,
    _slugify,
    all_history_topics,
    channel_brand_context,
    load_channel_profile,
    load_history,
    occupied_dates,
    produce_segment,
    prune_old_work,
    resolve_publish_at,
    save_history,
)
from qa_gate import enforce_fatal_qa_gate, validate_render
from youtube_upload import YouTubeQuotaExceededError, next_peak_publish_at, set_thumbnail, upload_video
from yt_quality import lint_title_pairing

FONT_BLACK = SKILL_DIR / "styles" / "inside-out" / "example" / "fonts" / "Inter-Black.otf"
FONT_BOLD = SKILL_DIR / "styles" / "deep-dive" / "example" / "fonts" / "Inter-ExtraBold.otf"
AVATAR_PATH = ROOT / "branding" / "avatar.png"


def _font(path: Path, size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for p in (path, FONT_BLACK, FONT_BOLD):
        if p.exists():
            return ImageFont.truetype(str(p), size)
    return ImageFont.load_default()


def _probe_duration(video_path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "csv=p=0",
            str(video_path),
        ],
        text=True,
    ).strip()
    return float(out or 0.0)


def _probe_stream_durations(video_path: Path) -> tuple[float, float]:
    """Return (video_duration, audio_duration) in seconds, falling back to format duration."""
    fmt_dur = _probe_duration(video_path)
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "stream=codec_type,duration",
            "-of",
            "json",
            str(video_path),
        ],
        text=True,
    )
    streams = (json.loads(out) or {}).get("streams") or []
    v_dur = next((float(s["duration"]) for s in streams if s.get("codec_type") == "video" and s.get("duration") not in (None, "N/A")), fmt_dur)
    a_dur = next((float(s["duration"]) for s in streams if s.get("codec_type") == "audio" and s.get("duration") not in (None, "N/A")), fmt_dur)
    return (v_dur or fmt_dur, a_dur or fmt_dur)


def _fmt_ts(seconds: float) -> str:
    sec = max(0, int(round(seconds)))
    return f"{sec // 60:02d}:{sec % 60:02d}"


def _build_fallback_long_episode(all_past: list[str], num_chapters: int = 4, forced_topic: str = "", style: str = "deep-dive") -> dict[str, Any]:
    """Deterministic multi-chapter fallback episode if discovery APIs fail."""
    picked: list[dict[str, Any]] = []
    for item in EVERGREEN_FALLBACK_TOPICS:
        if not _is_duplicate_topic(item["topic"], all_past):
            picked.append(dict(item))
        if len(picked) >= max(1, num_chapters):
            break
    while len(picked) < max(1, num_chapters):
        picked.append(dict(EVERGREEN_FALLBACK_TOPICS[len(picked) % len(EVERGREEN_FALLBACK_TOPICS)]))
    ep_topic = forced_topic or f"Extreme Science Myths: {len(picked)} Things Physics Breaks"
    chapters = []
    for idx, item in enumerate(picked, start=1):
        chapters.append({
            "chapter_title": item["topic"][:34],
            "style": style,
            "topic": item["topic"],
            "hook_question": item["hook_question"],
            "key_twist": item["key_twist"][:95],
            "visual_anchor": item["visual_anchor"],
            "music_mood": item["music_mood"] if item["music_mood"] in ALLOWED_MUSIC else "wonder",
            "sources": list(item.get("sources") or ["NASA", "Smithsonian"]),
        })
    return {
        "episode_topic": ep_topic,
        "youtube_title": ep_topic[:60],
        "thumbnail_hook": "SCIENCE BREAKS IT",
        "thumbnail_prop": "atom",
        "thumbnail_mood": "shocked",
        "music_mood": "wonder",
        "summary": "A fast-paced widescreen breakdown of surprising real-world science phenomena.",
        "sources": ["NASA", "Smithsonian", "Britannica"],
        "chapters": chapters,
    }


def discover_long_episode(
    history: dict[str, Any],
    *,
    num_chapters: int = 4,
    forced_topic: str = "",
    style: str = "deep-dive",
) -> dict[str, Any]:
    """Design a cohesive multi-chapter 16:9 Deep Dive episode with full history dedup & fallback."""
    profile = load_channel_profile()
    brand_ctx = channel_brand_context(profile)
    pillars = "; ".join(str(p) for p in (profile.get("topic_pillars") or ()))
    all_past = all_history_topics(history)
    past_text = "\n".join(f"- {t}" for t in all_past[-60:]) or "(none yet)"
    live_trends = _fetch_live_science_trends()
    trends_text = "\n".join(f"- {t}" for t in live_trends) or "(none fetched)"

    topic_clause = (
        f"Use this EXACT central theme: {forced_topic!r}."
        if forced_topic
        else f"Invent 1 high-retention US Deep Dive anthology theme grounded in our pillars ({pillars}) that viewers binge-watch."
    )

    prompt = f"""You are the Executive Producer of {profile['brand_name']} ({profile['handle']}).
{brand_ctx}
{topic_clause}
Break it into EXACTLY {num_chapters} escalating, connected chapters (~40 seconds each, forming one ~3 minute full-screen 16:9 Long-Form episode).

LIVE US TRENDS & SCIENCE SIGNALS (optional inspiration):
{trends_text}

AVOID repeating these past topics:
{past_text}

Available studio props for `thumbnail_prop`: brain, heart, atom, earth, mars, sun, blackhole, {CURATED_SVG_ASSETS}
Available 3D sets & hero rigs: SETS.tonyLab(E), SETS.spaceStage(E), SETS.physicsLab(E), SETS.oceanAbyss(E), SETS.xrayStage(E), SETS.vessel(E), Props3D.dnaHelix, Props3D.blackHoleCore, Props3D.lightningArc, Props3D.scannerRig, Props3D.turbineCutaway, Props3D.planetOrb, Props3D.billboardProp (never use a beige domestic kitchen!).

Rules:
- Every chapter MUST use style `{style!r}` (The Tony Lab full-screen 1920x1080 3D PBR studio engine hosted by Tony using `createTony()`).
- Each chapter's `topic` and `hook_question` must smoothly advance the overarching episode without duplicating another chapter.
- `thumbnail_hook`: 2 to 4 ALL-CAPS punchy words for the 1280x720 thumbnail (e.g., "YOUR BODY REACTS").
- `thumbnail_prop`: ONE exact prop name from the list above matching the central mystery.
- `thumbnail_mood`: `"shocked"` | `"excited"` | `"skeptical"`.
- `music_mood`: `"bed"` | `"tension"` | `"wonder"` | `"pulse"` | `"mystery"` | `"epic"`.
- Chapter 1 MUST open on a compelling visual stakes question inside the first 5 seconds (cold open) inside SETS.tonyLab(E) or the matched hero pillar set.
- `sources`: 2 real authoritative source strings (NASA, Mayo Clinic, NOAA, CDC, Smithsonian, Britannica).

Return ONLY valid JSON:
{{
  "episode_topic": "...",
  "youtube_title": "<= 62 chars punchy non-clickbait US title",
  "thumbnail_hook": "2-4 WORD HOOK",
  "thumbnail_prop": "brain",
  "thumbnail_mood": "shocked",
  "music_mood": "wonder",
  "summary": "2-sentence overview of the full breakdown",
  "sources": ["...", "..."],
  "chapters": [
    {{
      "chapter_title": "Short Chapter Name (<= 34 chars)",
      "style": "{style}",
      "topic": "Specific chapter explainer topic",
      "hook_question": "Smooth narration bridge/question into this chapter",
      "key_twist": "Main surprising scientific takeaway (<= 95 chars)",
      "visual_anchor": "Concrete widescreen 16:9 visuals to animate with Tony",
      "music_mood": "wonder"
    }}
  ]
}}"""

    episode: dict[str, Any] | None = None
    try:
        draft_raw = call_gemini(prompt, models=GEMINI_PRO_MODELS, json_mode=True, temperature=0.65, max_tokens=8192)
        episode = extract_json(draft_raw)
    except Exception as exc:
        print(f"[long-discover] Gemini draft failed ({exc}); trying NVIDIA...", flush=True)
        try:
            draft_raw = call_nvidia(prompt + "\n\nReturn ONLY strict valid JSON.", temperature=0.3, max_tokens=8192)
            episode = extract_json(draft_raw)
        except Exception as exc2:
            print(f"[long-discover] NVIDIA draft failed ({exc2}); using evergreen fallback episode.", flush=True)
            return _build_fallback_long_episode(all_past, num_chapters=num_chapters, forced_topic=forced_topic, style=style)

    if not isinstance(episode, dict) or not (episode.get("chapters") or []):
        return _build_fallback_long_episode(all_past, num_chapters=num_chapters, forced_topic=forced_topic, style=style)

    if not forced_topic and _is_duplicate_topic(str(episode.get("episode_topic", "")), all_past):
        retry_prompt = prompt + f"\n\nIMPORTANT: {episode.get('episode_topic')!r} overlaps past videos. Pick a completely different subject!"
        try:
            retry_ep = extract_json(call_gemini(retry_prompt, models=GEMINI_PRO_MODELS, json_mode=True, temperature=0.8, max_tokens=8192))
            if isinstance(retry_ep, dict) and (retry_ep.get("chapters") or []):
                episode = retry_ep
        except Exception:
            pass

    audit_prompt = f"""Audit and tighten this {num_chapters}-chapter YouTube Deep Dive plan for maximum retention and scientific accuracy:
{json.dumps(episode, indent=2)}

Ensure:
- `chapters` has EXACTLY {num_chapters} items.
- Every chapter's `style` is `{style!r}`.
- `youtube_title` <= 62 chars, `thumbnail_hook` is 2-4 ALL-CAPS words.
Return ONLY valid JSON matching the exact schema."""

    try:
        polished_raw = call_nvidia(
            audit_prompt,
            system="You are a ruthless YouTube retention & science editor. Output strict valid JSON only.",
            temperature=0.2,
            max_tokens=8192,
        )
        polished = extract_json(polished_raw)
    except Exception:
        try:
            polished_raw = call_gemini(
                audit_prompt,
                models=GEMINI_PRO_MODELS,
                json_mode=True,
                temperature=0.2,
                max_tokens=8192,
            )
            polished = extract_json(polished_raw)
        except Exception:
            polished = episode

    chapters = [c for c in (polished.get("chapters") or episode.get("chapters") or []) if isinstance(c, dict)]
    if not chapters:
        return _build_fallback_long_episode(all_past, num_chapters=num_chapters, forced_topic=forced_topic, style=style)
    mood = polished.get("music_mood") if polished.get("music_mood") in ALLOWED_MUSIC else "bed"
    for ch in chapters:
        ch["style"] = style
        ch.setdefault("sources", polished.get("sources") or episode.get("sources") or [])
        if not ch.get("source_urls"):
            matched_urls = _match_rss_source_urls(f"{ch.get('topic', '')} {polished.get('episode_topic', '')}")
            if matched_urls:
                ch["source_urls"] = matched_urls
        if ch.get("music_mood") not in ALLOWED_MUSIC:
            ch["music_mood"] = mood
    polished["chapters"] = chapters[:num_chapters]
    yt_title = str(polished.get("youtube_title") or ep_title_fb(polished, episode))
    thumb_hook = str(polished.get("thumbnail_hook") or "")
    t_lint = lint_title_pairing(yt_title, visual_text=thumb_hook, max_len=62)
    if t_lint["issues"]:
        issue_str = "; ".join(f"{k}: {msg}" for k, msg in t_lint["issues"])
        try:
            fixed = extract_json(
                call_nvidia(
                    f"Tighten this YouTube title without repeating thumbnail words ({thumb_hook!r}).\n"
                    f"Title: {yt_title!r}\nIssues: {issue_str}\n"
                    f"Reply ONLY JSON: {{\"youtube_title\": \"...\"}} (<= 60 chars).",
                    temperature=0.2,
                    max_tokens=256,
                )
            )
            cand = str(fixed.get("youtube_title") or "").strip()
            if cand and lint_title_pairing(cand, visual_text=thumb_hook, max_len=62)["score"] >= t_lint["score"]:
                polished["youtube_title"] = cand
                t_lint = lint_title_pairing(cand, visual_text=thumb_hook, max_len=62)
        except Exception:
            pass
    print(
        f"[long-title-lint] title={t_lint['title']!r} thumb={thumb_hook!r} "
        f"score={t_lint['score']}/100 issues={[k for k, _ in t_lint['issues']]}",
        flush=True,
    )
    return polished


def ep_title_fb(polished: dict[str, Any], episode: dict[str, Any]) -> str:
    return str(polished.get("episode_topic") or episode.get("youtube_title") or episode.get("episode_topic") or "")


def _render_chapter_bumper(
    out_png: Path,
    *,
    episode_title: str,
    chapters: list[dict[str, Any]],
    active_idx: int,
) -> None:
    """Render a crisp 1920x1080 widescreen chapter transition card."""
    W, H = 1920, 1080
    img = Image.new("RGB", (W, H), "#0C1422")
    draw = ImageDraw.Draw(img)

    for x in range(0, W, 64):
        draw.line([(x, 0), (x, H)], fill="#142236", width=2)
    for y in range(0, H, 64):
        draw.line([(0, y), (W, y)], fill="#142236", width=2)

    # Top brand header
    brand_label = str(load_channel_profile().get("brand_name") or "The Tony Lab").upper()
    draw.rounded_rectangle((740, 88, 1180, 142), radius=24, fill="#16253A", outline="#4FD1E8", width=3)
    draw.text((960, 115), f"{brand_label}  •  DEEP DIVE", font=_font(FONT_BLACK, 22), fill="#4FD1E8", anchor="mm")

    # Episode title
    draw.text((960, 210), episode_title[:62], font=_font(FONT_BOLD, 34), fill="#9BB3CC", anchor="mm")

    # Active chapter hero pill & title
    ch = chapters[active_idx]
    draw.rounded_rectangle((780, 355, 1140, 425), radius=18, fill="#FFD43B", outline="#1A1A1E", width=4)
    draw.text((960, 390), f"CHAPTER {active_idx + 1:02d} OF {len(chapters):02d}", font=_font(FONT_BLACK, 30), fill="#141C28", anchor="mm")

    ch_title = ch.get("chapter_title", f"Chapter {active_idx + 1}")
    title_lines = textwrap.wrap(ch_title.upper(), width=28)[:2]
    ty = 520 if len(title_lines) == 1 else 490
    for ln in title_lines:
        draw.text((960, ty), ln, font=_font(FONT_BLACK, 72), fill="#FFFFFF", anchor="mm")
        ty += 86

    if ch.get("key_twist"):
        twist_lines = textwrap.wrap(str(ch["key_twist"]).strip(), width=66)[:2]
        ky = 648 if len(twist_lines) == 2 else 664
        for tln in twist_lines:
            draw.text((960, ky), tln, font=_font(FONT_BOLD, 28), fill="#A8DFEA", anchor="mm")
            ky += 38

    # Bottom chapter timeline stepper bar
    total = len(chapters)
    bar_w = 1360
    step_w = (bar_w - (total - 1) * 24) // max(1, total)
    sx = (W - bar_w) // 2
    by = 840
    for idx, c in enumerate(chapters):
        is_act = idx == active_idx
        is_done = idx < active_idx
        bg = "#1D324D" if is_act else "#121E30"
        border = "#FFD43B" if is_act else ("#4FD1E8" if is_done else "#26384F")
        draw.rounded_rectangle((sx, by, sx + step_w, by + 92), radius=16, fill=bg, outline=border, width=4 if is_act else 2)
        num_col = "#FFD43B" if is_act else ("#4FD1E8" if is_done else "#6F88A6")
        draw.text((sx + 24, by + 24), f"{idx + 1:02d}", font=_font(FONT_BLACK, 22), fill=num_col)
        ch_lbl = str(c.get("chapter_title", f"Ch {idx + 1}"))
        f_card = _font(FONT_BOLD, 20)
        while len(ch_lbl) > 8 and draw.textlength(ch_lbl, font=f_card) > (step_w - 48):
            ch_lbl = ch_lbl[:-2].rstrip() + "…"
        draw.text((sx + 24, by + 56), ch_lbl, font=f_card, fill="#FFFFFF" if is_act else "#8EA7C2")
        sx += step_w + 24

    out_png.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_png)


def render_thumbnail(out_png: Path, *, hook_text: str, badge_text: str = "FULL BREAKDOWN", prop_type: str = "brain", mood: str = "shocked") -> Path:
    """Render a 1280x720 Studio 16:9 thumbnail via Chromium Canvas with Pillow fallback."""
    thumb_js = ROOT / "tools" / "thumb_render.mjs"
    if thumb_js.exists():
        res = subprocess.run(
            ["node", str(thumb_js), str(out_png), hook_text, badge_text, prop_type, mood],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        if res.returncode == 0 and out_png.exists() and out_png.stat().st_size > 10_000:
            return out_png
        print(f"[thumb] Canvas thumbnail fell back to Pillow ({res.stderr[:160]})", flush=True)

    W, H = 1280, 720
    img = Image.new("RGB", (W, H), "#0C1422")
    draw = ImageDraw.Draw(img)
    for x in range(0, W, 64):
        draw.line([(x, 0), (x, H)], fill="#142236", width=2)
    for y in range(0, H, 64):
        draw.line([(0, y), (W, y)], fill="#142236", width=2)
    draw.rounded_rectangle((72, 64, 420, 126), radius=24, fill="#FFD43B", outline="#1A1A1E", width=4)
    draw.text((246, 95), badge_text[:20].upper(), font=_font(FONT_BLACK, 26), fill="#141C28", anchor="mm")
    lines = textwrap.wrap(str(hook_text or "THE TONY LAB").upper(), width=14)[:3]
    ty = 260
    for ln in lines:
        draw.text((76, ty), ln, font=_font(FONT_BLACK, 92), fill="#FFFFFF")
        ty += 108
    draw.ellipse((830, 150, 1210, 530), fill="#16253A", outline="#4FD1E8", width=10)
    draw.text((1020, 340), prop_type[:10].upper(), font=_font(FONT_BLACK, 44), fill="#4FD1E8", anchor="mm")
    out_png.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_png)
    return out_png


def _write_silent_wav(out_wav: Path, dur: float = 1.4, sr: int = 48000) -> None:
    import wave

    out_wav.parent.mkdir(parents=True, exist_ok=True)
    n_frames = max(1, int(dur * sr))
    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(b"\x00\x00\x00\x00" * n_frames)


def _render_canvas_or_pillow_bumper(
    bumper_mp4: Path,
    stage_dir: Path,
    *,
    episode_title: str,
    chapters: list[dict[str, Any]],
    active_idx: int,
) -> None:
    bumper_wav = stage_dir / f"bumper_{active_idx + 1:02d}.wav"
    bumper_spec = stage_dir / f"bumper_{active_idx + 1:02d}.json"
    bumper_png = stage_dir / f"bumper_{active_idx + 1:02d}.png"
    mix_py = SKILL_DIR / "styles" / "deep-dive" / "example" / "tools" / "mix.py"
    if not mix_py.exists():
        mix_py = SKILL_DIR / "styles" / "inside-out" / "example" / "tools" / "mix.py"
    sting = subprocess.run([sys.executable, str(mix_py), "--bumper-sting", str(bumper_wav)], capture_output=True, text=True, check=False)
    if sting.returncode != 0 or not bumper_wav.exists() or bumper_wav.stat().st_size < 1000:
        print(f"[bumper] sting synth failed ({sting.stderr[:120]}); using silent transition bed.", flush=True)
        _write_silent_wav(bumper_wav, dur=1.4)
    bumper_spec.write_text(
        json.dumps({"episode_title": episode_title, "chapters": chapters, "active_idx": active_idx}),
        encoding="utf-8",
    )
    bumper_js = ROOT / "tools" / "bumper_render.mjs"
    if bumper_js.exists():
        res = subprocess.run(["node", str(bumper_js), str(bumper_mp4), str(bumper_spec), str(bumper_wav)], capture_output=True, text=True, check=False)
        if res.returncode == 0 and bumper_mp4.exists() and bumper_mp4.stat().st_size > 10_000:
            return
        print(f"[bumper] Canvas renderer fell back to Pillow ({res.stderr[:160]})", flush=True)

    _render_chapter_bumper(bumper_png, episode_title=episode_title, chapters=chapters, active_idx=active_idx)
    subprocess.run(
        [
            "ffmpeg", "-v", "error", "-y",
            "-loop", "1", "-t", "1.4", "-i", str(bumper_png),
            "-i", str(bumper_wav),
            "-vf", "scale=2040:1148,crop=1920:1080:'(iw-1920)/2':'(ih-1080)/2',fade=t=in:st=0:d=0.18,fade=t=out:st=1.15:d=0.25,format=yuv420p",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-r", "30",
            "-profile:v", "high", "-level", "4.2",
            "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
            "-shortest", str(bumper_mp4),
        ],
        check=True,
    )


def _concat_with_xfade(
    part_files: list[Path],
    durations: list[float],
    out_mp4: Path,
    fade_v: float = 0.35,
    fade_a: float | None = None,
) -> bool:
    """Join multi-part MP4s smoothly using ffmpeg xfade + acrossfade with locked A/V sync."""
    if fade_a is None:
        fade_a = fade_v
    if len(part_files) <= 1 or any(d <= max(fade_v, fade_a) + 0.3 for d in durations):
        return False
    cmd = ["ffmpeg", "-v", "error", "-y"]
    for p in part_files:
        cmd.extend(["-i", str(p)])
    prep_filters: list[str] = []
    for idx, dur in enumerate(durations):
        # Normalize FPS, timebase (AVTB), pixel format & stereo 48kHz audio so xfade never fails between 24fps chapters & 30fps bumpers
        prep_filters.append(f"[{idx}:v]trim=duration={dur:.4f},fps=30,settb=AVTB,setpts=PTS-STARTPTS,format=yuv420p[pv{idx}]")
        prep_filters.append(f"[{idx}:a]atrim=duration={dur:.4f},aresample=48000:async=1,aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[pa{idx}]")
    v_filters: list[str] = []
    a_filters: list[str] = []
    cur_v = "[pv0]"
    cur_a = "[pa0]"
    acc_dur = durations[0]
    for idx in range(1, len(part_files)):
        offset = max(0.0, acc_dur - fade_v)
        v_out = f"[v{idx}]"
        a_out = f"[a{idx}]"
        v_filters.append(f"{cur_v}[pv{idx}]xfade=transition=smoothleft:duration={fade_v:.3f}:offset={offset:.4f}{v_out}")
        a_filters.append(f"{cur_a}[pa{idx}]acrossfade=d={fade_a:.3f}:c1=tri:c2=tri{a_out}")
        cur_v = v_out
        cur_a = a_out
        acc_dur = offset + durations[idx]
    final_dur = max(0.5, round(acc_dur * 30.0) / 30.0)
    v_filters.append(f"{cur_v}trim=duration={final_dur:.4f},setpts=PTS-STARTPTS[vout]")
    a_filters.append(f"{cur_a}apad=whole_dur={final_dur:.4f},atrim=duration={final_dur:.4f},asetpts=PTS-STARTPTS,alimiter=limit=0.79:attack=3:release=50:level=disabled[aout]")
    fc = ";".join(prep_filters + v_filters + a_filters)
    cmd.extend([
        "-filter_complex", fc,
        "-map", "[vout]", "-map", "[aout]",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p",
        "-fps_mode", "cfr", "-r", "30",
        "-profile:v", "high", "-level", "4.2",
        "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        "-movflags", "+faststart", str(out_mp4),
    ])
    res = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if res.returncode == 0 and out_mp4.exists() and out_mp4.stat().st_size > 10_000:
        return True
    print(f"[long] xfade fell back to concat copy ({res.stderr[:180]})", flush=True)
    return False


def compose_widescreen(
    chapter_records: list[dict[str, Any]],
    *,
    episode_title: str,
    stage_dir: Path,
    out_mp4: Path,
) -> list[tuple[str, float]]:
    """Assemble full-screen 1920x1080 chapters with animated chapter bumpers & xfade transitions."""
    stage_dir.mkdir(parents=True, exist_ok=True)
    chapters_meta = [r["chapter"] for r in chapter_records]
    part_files: list[Path] = []
    part_durs: list[float] = []
    chapter_timestamps: list[tuple[str, float]] = []
    elapsed = 0.0
    xfade_sec = 0.35

    for idx, rec in enumerate(chapter_records):
        src_mp4 = rec["mp4"]
        ch_v_dur, ch_a_dur = _probe_stream_durations(src_mp4)
        ch_dur = max(0.5, min(ch_v_dur, ch_a_dur))
        # Skip static bumper before Chapter 1 so viewers hook cleanly at 00:00 (cold open)
        if idx > 0:
            bumper_mp4 = stage_dir / f"bumper_{idx + 1:02d}.mp4"
            _render_canvas_or_pillow_bumper(
                bumper_mp4, stage_dir, episode_title=episode_title, chapters=chapters_meta, active_idx=idx,
            )
            b_v_dur, b_a_dur = _probe_stream_durations(bumper_mp4)
            b_dur = max(0.5, min(b_v_dur, b_a_dur) or 1.4)
            elapsed = max(0.0, elapsed - xfade_sec)
            part_files.append(bumper_mp4)
            part_durs.append(b_dur)
            elapsed += b_dur - xfade_sec

        chapter_timestamps.append((rec["chapter"]["chapter_title"], elapsed))
        elapsed += ch_dur
        part_files.append(src_mp4)
        part_durs.append(ch_dur)

    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    if not _concat_with_xfade(part_files, part_durs, out_mp4, fade_v=xfade_sec, fade_a=xfade_sec):
        # Never stream-copy mixed timebase/FPS streams; normalize to uniform 30fps + true-peak limited stereo AAC
        fb_cmd = ["ffmpeg", "-v", "error", "-y"]
        for p in part_files:
            fb_cmd.extend(["-i", str(p)])
        fb_prep: list[str] = []
        fb_pairs: list[str] = []
        for idx, dur in enumerate(part_durs):
            fb_prep.append(f"[{idx}:v]trim=duration={dur:.4f},fps=30,settb=AVTB,setpts=PTS-STARTPTS,format=yuv420p[cv{idx}]")
            fb_prep.append(f"[{idx}:a]atrim=duration={dur:.4f},aresample=48000:async=1,aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[ca{idx}]")
            fb_pairs.append(f"[cv{idx}][ca{idx}]")
        fb_fc = ";".join(fb_prep) + f";{''.join(fb_pairs)}concat=n={len(part_files)}:v=1:a=1[vc][ac];[ac]alimiter=limit=0.79:attack=3:release=50:level=disabled[aout]"
        fb_cmd.extend([
            "-filter_complex", fb_fc, "-map", "[vc]", "-map", "[aout]",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p",
            "-fps_mode", "cfr", "-r", "30", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
            "-movflags", "+faststart", str(out_mp4),
        ])
        subprocess.run(fb_cmd, check=True)
    return chapter_timestamps


def main() -> None:
    _load_env_file(ROOT / ".env")
    prune_old_work(keep=2)
    t_wall0 = time.time()

    parser = argparse.ArgumentParser(description="The Tony Lab automated 16:9 Long-Form Studio pipeline")
    parser.add_argument("--topic", default="", help="Optional fixed episode theme")
    parser.add_argument("--style", default="deep-dive", choices=("deep-dive", "inside-out"))
    parser.add_argument("--chapters", type=int, default=4, help="Number of chapters (~40s each)")
    parser.add_argument("--privacy", default="public", choices=("public", "unlisted", "private"))
    parser.add_argument("--publish-mode", default="schedule", choices=("schedule", "immediate"))
    parser.add_argument("--dry-run", action="store_true", help="Render long video without uploading")
    parser.add_argument("--no-voice", action="store_true", help="Use estimate.py instead of Kokoro+Whisper")
    parser.add_argument("--draft", action="store_true", help="Use --draft quality for fast local tests")
    parser.add_argument("--use-kaggle", action="store_true", help="Use Kaggle T4x2 for novel props if configured")
    parser.add_argument("--fetch-media", action="store_true", help="Fetch free NASA/Wikimedia/Openverse PD/CC0 imagery for novel chapter props")
    parser.add_argument("--out-dir", default="", help="Optional output artifact folder")
    parser.add_argument("--plan-only", action="store_true", help="Generate episode_plan.json only (for CI matrix)")
    parser.add_argument("--plan-file", default="", help="Existing episode_plan.json path")
    parser.add_argument("--chapter-index", type=int, default=0, help="1-based chapter index to render standalone")
    parser.add_argument("--assemble-from", default="", help="Directory containing episode_plan.json and rendered chapters")
    args = parser.parse_args()

    history = load_history()

    if args.chapter_index > 0:
        if not args.plan_file:
            raise SystemExit("--chapter-index requires --plan-file")
        ep = json.loads(Path(args.plan_file).read_text(encoding="utf-8"))
        idx = args.chapter_index
        ch = ep["chapters"][idx - 1]
        print(f"[long-matrix] Rendering Chapter {idx}/{len(ep['chapters'])}: {ch['chapter_title']}", flush=True)
        proj, script_data, out_mp4, qa_ok = produce_segment(
            ch,
            no_voice=args.no_voice,
            slug_prefix=f"ch{idx:02d}-",
            draft=args.draft,
            aspect="16x9",
            use_kaggle=args.use_kaggle,
            fetch_media=args.fetch_media,
            chapter_idx=idx,
            chapter_total=len(ep["chapters"]),
        )
        od = Path(args.out_dir or (ROOT / "work" / "matrix_out"))
        od.mkdir(parents=True, exist_ok=True)
        dst_mp4 = od / f"chapter_{idx:02d}.mp4"
        shutil.copy2(out_mp4, dst_mp4)
        ch_sheet = proj / "review" / "all.jpg"
        if ch_sheet.exists():
            shutil.copy2(ch_sheet, od / f"chapter_{idx:02d}-sheet.jpg")
        ch_qa_score = 0
        vqa_p = proj / "review" / "vision_qa.json"
        if vqa_p.exists():
            try:
                ch_qa_score = int(json.loads(vqa_p.read_text(encoding="utf-8")).get("qa_score", 0))
            except Exception:
                ch_qa_score = 0
        (od / f"chapter_{idx:02d}.json").write_text(
            json.dumps({"index": idx, "qa_ok": qa_ok, "qa_score": ch_qa_score, "chapter": ch, "script": script_data}, indent=2),
            encoding="utf-8",
        )
        print(f"[long-matrix] Saved {dst_mp4} (qa_ok={qa_ok}, qa_score={ch_qa_score}/10)", flush=True)
        return

    failed_chapters: list[dict[str, Any]] = []
    if args.assemble_from:
        asm_dir = Path(args.assemble_from)
        plan_p = Path(args.plan_file) if args.plan_file else (asm_dir / "episode_plan.json")
        ep = json.loads(plan_p.read_text(encoding="utf-8"))
        ep_title = ep.get("youtube_title") or ep.get("episode_topic") or "The Tony Lab Deep Dive"
        chapter_records: list[dict[str, Any]] = []
        chapter_qa_scores: list[int] = []
        all_qa_ok = True
        for idx, ch in enumerate(ep["chapters"], start=1):
            meta_p = next(asm_dir.rglob(f"chapter_{idx:02d}.json"), None)
            mp4_p = next(asm_dir.rglob(f"chapter_{idx:02d}.mp4"), None)
            sheet_p = next(asm_dir.rglob(f"chapter_{idx:02d}-sheet.jpg"), None)
            if not mp4_p or not mp4_p.exists() or mp4_p.stat().st_size < 10_000:
                print(f"[long-assemble] WARNING: missing/empty chapter_{idx:02d}.mp4 inside {asm_dir}; skipping chapter.", flush=True)
                failed_chapters.append({"index": idx, "title": ch.get("chapter_title", f"Ch {idx}"), "error": "missing artifact"})
                continue
            rec_qa = True
            rec_score = 0
            sc_data: dict[str, Any] = {}
            if meta_p:
                try:
                    m = json.loads(meta_p.read_text(encoding="utf-8"))
                    rec_qa = bool(m.get("qa_ok", True))
                    rec_score = int(m.get("qa_score", 8 if rec_qa else 0))
                    sc_data = m.get("script") or {}
                except Exception as exc:
                    print(f"[long-assemble] WARNING: unreadable {meta_p.name} ({exc}); using defaults.", flush=True)
            all_qa_ok = all_qa_ok and rec_qa
            chapter_qa_scores.append(rec_score)
            chapter_records.append({"chapter": ch, "proj": sheet_p.parent.parent if sheet_p else asm_dir, "script": sc_data, "mp4": mp4_p, "sheet": sheet_p, "qa_score": rec_score})
        min_needed = max(1, min(2, len(ep.get("chapters") or [])))
        if len(chapter_records) < min_needed:
            raise RuntimeError(f"Only {len(chapter_records)}/{len(ep.get('chapters') or [])} chapters available in {asm_dir}; need >= {min_needed}.")
    else:
        print("[long 1/5] Designing cohesive multi-chapter 16:9 US episode...", flush=True)
        ep = discover_long_episode(history, num_chapters=args.chapters, forced_topic=args.topic, style=args.style)
        ep_title = ep.get("youtube_title") or ep.get("episode_topic") or "The Tony Lab Deep Dive"
        print(f"[long-topic] {ep_title} ({len(ep['chapters'])} chapters)", flush=True)
        if args.plan_only:
            od = Path(args.out_dir or (ROOT / "work" / "plan"))
            od.mkdir(parents=True, exist_ok=True)
            plan_out = od / "episode_plan.json"
            plan_out.write_text(json.dumps(ep, indent=2) + "\n", encoding="utf-8")
            print(f"[long-plan] wrote {plan_out}", flush=True)
            return

        chapter_records = []
        chapter_qa_scores = []
        all_qa_ok = True
        total_ch = len(ep["chapters"])
        for idx, ch in enumerate(ep["chapters"], start=1):
            print(f"\n[long 2/5] Producing Full-Screen 16:9 Chapter {idx}/{total_ch}: {ch['chapter_title']}", flush=True)
            ch_result = None
            last_ch_err: Exception | None = None
            for ch_try in range(1, 3):
                try:
                    ch_result = produce_segment(
                        ch,
                        no_voice=args.no_voice,
                        slug_prefix=f"ch{idx:02d}-",
                        draft=args.draft,
                        aspect="16x9",
                        use_kaggle=args.use_kaggle,
                        fetch_media=args.fetch_media,
                        chapter_idx=idx,
                        chapter_total=total_ch,
                    )
                    break
                except Exception as exc:
                    last_ch_err = exc
                    print(f"[long-chapter] Chapter {idx} attempt {ch_try} failed: {exc}", flush=True)
            if ch_result is None:
                failed_chapters.append({"index": idx, "title": ch.get("chapter_title", f"Ch {idx}"), "error": str(last_ch_err)[:240]})
                print(f"[long-chapter] Skipping failed Chapter {idx}/{total_ch}; continuing assembly.", flush=True)
                continue
            proj, script_data, out_mp4, qa_ok = ch_result
            ch_score = 0
            vqa_p = proj / "review" / "vision_qa.json"
            if vqa_p.exists():
                try:
                    ch_score = int(json.loads(vqa_p.read_text(encoding="utf-8")).get("qa_score", 0))
                except Exception:
                    ch_score = 0
            all_qa_ok = all_qa_ok and qa_ok
            chapter_qa_scores.append(ch_score)
            chapter_records.append({"chapter": ch, "proj": proj, "script": script_data, "mp4": out_mp4, "qa_score": ch_score})
        min_needed = max(1, min(2, total_ch))
        if len(chapter_records) < min_needed:
            raise RuntimeError(f"Only {len(chapter_records)}/{total_ch} chapters rendered successfully; aborting assembly.")

    ts = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M")
    ep_slug = f"{ts}-long-{_slugify(ep.get('episode_topic', ep_title))}"
    long_dir = ROOT / "work" / ep_slug
    out_mp4 = long_dir / f"{ep_slug}.mp4"
    thumb_png = long_dir / f"{ep_slug}-thumb.png"

    print("\n[long 3/5] Compositing full-screen 1920x1080 widescreen cinema master...", flush=True)
    timestamps = compose_widescreen(
        chapter_records,
        episode_title=ep_title,
        stage_dir=long_dir / "stage",
        out_mp4=out_mp4,
    )
    render_thumbnail(
        thumb_png,
        hook_text=ep.get("thumbnail_hook") or ep_title,
        prop_type=ep.get("thumbnail_prop") or "brain",
        mood=ep.get("thumbnail_mood") or "shocked",
    )

    profile = load_channel_profile()
    ch_lines = "\n".join(f"{_fmt_ts(sec)} {title}" for title, sec in timestamps)
    sources_line = ", ".join(ep.get("sources") or ["NASA", "Smithsonian"])
    long_hashtags = " ".join(
        h for h in (profile.get("default_hashtags") or ["#whatif", "#facts", "#science", "#explained"])
        if str(h).lower() != "#shorts"
    )
    handle_tag = "#" + re.sub(r"[^a-z0-9]+", "", str(profile.get("handle") or "thetonylab").lower())
    description = (
        f"{ep.get('summary', ep_title)}\n\n"
        f"Chapters:\n{ch_lines}\n\n"
        f"Sources: {sources_line}\n"
        f"{long_hashtags} {handle_tag}".strip()
    )
    tags = list(
        dict.fromkeys([
            *(str(k) for k in (profile.get("keywords") or [])[:6]),
            "deep dive facts",
            str(profile.get("brand_name") or "the tony lab").lower(),
        ])
    )[:10]
    meta = {
        "title": ep_title[:70],
        "description": description,
        "tags": tags,
        "chapters": [{"title": t, "timestamp": _fmt_ts(s)} for t, s in timestamps],
    }

    if args.out_dir:
        od = Path(args.out_dir)
        od.mkdir(parents=True, exist_ok=True)
        shutil.copy2(thumb_png, od / thumb_png.name)
        (od / f"{ep_slug}-meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
        ch1_sheet = chapter_records[0].get("sheet") or (chapter_records[0]["proj"] / "review" / "all.jpg")
        if ch1_sheet and Path(ch1_sheet).exists():
            shutil.copy2(ch1_sheet, od / f"{ep_slug}-ch01-sheet.jpg")
        shutil.copy2(out_mp4, od / out_mp4.name)

    gate = validate_render(out_mp4, aspect="16x9")
    print(f"[qa-gate] render={gate['passed']} issues={gate['issues']} metrics={gate['metrics']}", flush=True)
    enforce_fatal_qa_gate(gate)

    if args.dry_run:
        print(f"[long 4/5] Dry run complete. Rendered 1920x1080 MP4: {out_mp4}", flush=True)
        return

    min_qa_score = min(chapter_qa_scores) if chapter_qa_scores else 0
    if args.privacy == "public" and min_qa_score < (6 if (gate["passed"] and all_qa_ok) else MIN_PUBLISH_QA_SCORE):
        print(
            f"[qa-floor] Long-form chapter QA scores={chapter_qa_scores} (min={min_qa_score}/10 < {MIN_PUBLISH_QA_SCORE}/10); "
            f"refusing to publish low-quality episode to YouTube (artifact preserved at {out_mp4}).",
            flush=True,
        )
        raise SystemExit(1)

    privacy = args.privacy
    publish_at: str | None = None
    if privacy == "public" and args.publish_mode == "schedule":
        taken = occupied_dates(history, fmt="long")
        publish_at = resolve_publish_at(
            hour_utc=15,
            minute_utc=0,
            min_lead_minutes=30,
            occupied_dates=taken,
            weekday_only=5,
            recover_same_day=True,
        )
        print(f"[schedule] Scheduling 16:9 episode to go PUBLIC at {publish_at} (Saturday 10:00 AM EST / recovery)", flush=True)

    print(f"[long 5/5] Uploading 16:9 episode to YouTube ({'scheduled:' + publish_at if publish_at else privacy})...", flush=True)
    try:
        res = upload_video(
            out_mp4,
            title=meta["title"],
            description=meta["description"],
            tags=tags,
            category_id=str(profile.get("youtube_category_id") or "27"),
            privacy_status=privacy,
            publish_at=publish_at,
            is_short=False,
        )
    except YouTubeQuotaExceededError as exc:
        print(f"[upload-quota] {exc}; rendered MP4 preserved without crash.", flush=True)
        return
    vid = res.get("id", "")
    try:
        set_thumbnail(vid, thumb_png)
    except Exception as exc:
        print(f"[thumbnail] non-fatal error skipped: {exc}", flush=True)
    yt_url = f"https://www.youtube.com/watch?v={vid}" if vid else ""
    print(f"[long uploaded] {yt_url}", flush=True)

    history.setdefault("videos", []).append(
        {
            "schema_version": 2,
            "format": "long",
            "topic": ep.get("episode_topic", ep_title),
            "title": meta["title"],
            "style": f"{(ep.get('chapters') or [{}])[0].get('style', 'deep-dive')}-16x9",
            "music_mood": ep.get("music_mood", "bed"),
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
                "vision_qa_ok": all_qa_ok,
                "vision_qa_scores": chapter_qa_scores,
                "min_qa_score": min_qa_score,
                "render_wall_sec": round(time.time() - t_wall0, 1),
                "chapters": len(chapter_records),
                "failed_chapters": failed_chapters,
                "ai_calls": get_ai_telemetry(),
            },
            "sources": ep.get("sources", []),
        }
    )
    save_history(history)


if __name__ == "__main__":
    main()
