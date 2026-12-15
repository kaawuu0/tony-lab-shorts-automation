"""Automated Studio V4 16:9 Full-Screen Long-Form Deep Dive pipeline for The Tony Lab."""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import textwrap
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

from ai_clients import GEMINI_PRO_MODELS, call_gemini, call_nvidia, extract_json
from pipeline import (
    ALLOWED_MUSIC,
    CURATED_SVG_ASSETS,
    ROOT,
    SKILL_DIR,
    _fetch_live_science_trends,
    _is_duplicate_topic,
    _load_env_file,
    _slugify,
    load_history,
    produce_segment,
    prune_old_work,
    save_history,
)
from qa_gate import validate_render
from youtube_upload import YouTubeQuotaExceededError, set_thumbnail, upload_video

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


def _fmt_ts(seconds: float) -> str:
    sec = max(0, int(round(seconds)))
    return f"{sec // 60:02d}:{sec % 60:02d}"


def discover_long_episode(
    history: dict[str, Any],
    *,
    num_chapters: int = 4,
    forced_topic: str = "",
) -> dict[str, Any]:
    """Design a cohesive multi-chapter 16:9 Deep Dive episode with full history dedup."""
    videos = history.get("videos", [])
    all_past = [str(v.get("topic", "")).strip() for v in videos if v.get("topic")]
    past_text = "\n".join(f"- {t}" for t in all_past[-60:]) or "(none yet)"
    live_trends = _fetch_live_science_trends()
    trends_text = "\n".join(f"- {t}" for t in live_trends) or "(none fetched)"

    topic_clause = (
        f"Use this EXACT central theme: {forced_topic!r}."
        if forced_topic
        else "Invent 1 high-retention US Deep Dive anthology theme (science, body, space, ocean, physics, or survival) that viewers binge-watch."
    )

    prompt = f"""You are the Executive Producer of "The Tony Lab", a US fact-based Studio 2D animation YouTube channel.
{topic_clause}
Break it into EXACTLY {num_chapters} escalating, connected chapters (~40 seconds each, forming one ~3 minute full-screen 16:9 Long-Form episode).

LIVE US TRENDS & SCIENCE SIGNALS (optional inspiration):
{trends_text}

AVOID repeating these past topics:
{past_text}

Available studio props for `thumbnail_prop`: brain, heart, atom, earth, mars, sun, blackhole, {CURATED_SVG_ASSETS}

Rules:
- Every chapter MUST use style `"inside-out"` (The Tony Lab Studio V4 full-screen 1920x1080 3-layer parallax engine).
- Each chapter's `topic` and `hook_question` must smoothly advance the overarching episode without duplicating another chapter.
- `thumbnail_hook`: 2 to 4 ALL-CAPS punchy words for the 1280x720 thumbnail (e.g., "YOUR BODY REACTS").
- `thumbnail_prop`: ONE exact prop name from the list above matching the central mystery.
- `thumbnail_mood`: `"shocked"` | `"excited"` | `"skeptical"`.
- `music_mood`: `"bed"` | `"tension"` | `"wonder"` | `"pulse"`.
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
      "style": "inside-out",
      "topic": "Specific chapter explainer topic",
      "hook_question": "Smooth narration bridge/question into this chapter",
      "key_twist": "Main surprising scientific takeaway (<= 95 chars)",
      "visual_anchor": "Concrete widescreen 16:9 visuals to animate with Tony",
      "music_mood": "wonder"
    }}
  ]
}}"""

    draft_raw = call_gemini(prompt, models=GEMINI_PRO_MODELS, json_mode=True, temperature=0.65, max_tokens=8192)
    try:
        episode = extract_json(draft_raw)
    except Exception:
        draft_raw = call_nvidia(prompt + "\n\nReturn ONLY strict valid JSON.", temperature=0.3, max_tokens=8192)
        episode = extract_json(draft_raw)

    if not forced_topic and _is_duplicate_topic(str(episode.get("episode_topic", "")), all_past):
        retry_prompt = prompt + f"\n\nIMPORTANT: {episode.get('episode_topic')!r} overlaps past videos. Pick a completely different subject!"
        episode = extract_json(call_gemini(retry_prompt, models=GEMINI_PRO_MODELS, json_mode=True, temperature=0.8, max_tokens=8192))

    audit_prompt = f"""Audit and tighten this {num_chapters}-chapter YouTube Deep Dive plan for maximum retention and scientific accuracy:
{json.dumps(episode, indent=2)}

Ensure:
- `chapters` has EXACTLY {num_chapters} items.
- Every chapter's `style` is `"inside-out"`.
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

    chapters = polished.get("chapters") or episode.get("chapters") or []
    mood = polished.get("music_mood") if polished.get("music_mood") in ALLOWED_MUSIC else "bed"
    for ch in chapters:
        ch["style"] = "inside-out"
        ch.setdefault("sources", polished.get("sources") or episode.get("sources") or [])
        if ch.get("music_mood") not in ALLOWED_MUSIC:
            ch["music_mood"] = mood
    polished["chapters"] = chapters[:num_chapters]
    return polished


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
    draw.rounded_rectangle((740, 88, 1180, 142), radius=24, fill="#16253A", outline="#4FD1E8", width=3)
    draw.text((960, 115), "THE TONY LAB  •  DEEP DIVE", font=_font(FONT_BLACK, 22), fill="#4FD1E8", anchor="mm")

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
    """Render a 1280x720 Studio 16:9 thumbnail via Chromium Canvas."""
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
    raise RuntimeError(f"Thumbnail renderer failed: {res.stderr if thumb_js.exists() else 'missing thumb_render.mjs'}")


def compose_widescreen(
    chapter_records: list[dict[str, Any]],
    *,
    episode_title: str,
    stage_dir: Path,
    out_mp4: Path,
) -> list[tuple[str, float]]:
    """Assemble full-screen 1920x1080 chapters with animated chapter bumpers & progress bar."""
    stage_dir.mkdir(parents=True, exist_ok=True)
    chapters_meta = [r["chapter"] for r in chapter_records]
    part_files: list[Path] = []
    chapter_timestamps: list[tuple[str, float]] = []
    elapsed = 0.0

    for idx, rec in enumerate(chapter_records):
        bumper_png = stage_dir / f"bumper_{idx + 1:02d}.png"
        bumper_mp4 = stage_dir / f"bumper_{idx + 1:02d}.mp4"
        part_mp4 = stage_dir / f"part_{idx + 1:02d}.mp4"

        _render_chapter_bumper(
            bumper_png,
            episode_title=episode_title,
            chapters=chapters_meta,
            active_idx=idx,
        )
        # Animated 1.4s bumper with subtle zoom-in + warm transition chime
        subprocess.run(
            [
                "ffmpeg", "-v", "error", "-y",
                "-loop", "1", "-t", "1.4", "-i", str(bumper_png),
                "-f", "lavfi", "-t", "1.4", "-i", "sine=frequency=523.25:duration=0.35,apad=whole_dur=1.4,volume=0.06,afade=t=out:st=0.08:d=0.25",
                "-vf", "scale=2040:1148,crop=1920:1080:'(iw-1920)/2':'(ih-1080)/2',fade=t=in:st=0:d=0.18,fade=t=out:st=1.15:d=0.25,format=yuv420p",
                "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-r", "30",
                "-profile:v", "high", "-level", "4.2",
                "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
                "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
                str(bumper_mp4),
            ],
            check=True,
        )
        part_files.append(bumper_mp4)
        elapsed += 1.4

        src_mp4 = rec["mp4"]
        ch_dur = max(0.5, _probe_duration(src_mp4))
        chapter_timestamps.append((rec["chapter"]["chapter_title"], elapsed))
        elapsed += ch_dur
        # Progress bar is already rendered directly in main.js during 16:9 capture; avoid redundant x264 re-encode.
        part_files.append(src_mp4)

    concat_txt = stage_dir / "concat.txt"
    concat_txt.write_text(
        "\n".join(f"file '{p.resolve()}'" for p in part_files) + "\n",
        encoding="utf-8",
    )
    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg", "-v", "error", "-y",
            "-f", "concat", "-safe", "0", "-i", str(concat_txt),
            "-c", "copy", "-movflags", "+faststart",
            str(out_mp4),
        ],
        check=True,
    )
    return chapter_timestamps


def main() -> None:
    _load_env_file(ROOT / ".env")
    prune_old_work(keep=2)

    parser = argparse.ArgumentParser(description="The Tony Lab automated 16:9 Long-Form Studio pipeline")
    parser.add_argument("--topic", default="", help="Optional fixed episode theme")
    parser.add_argument("--chapters", type=int, default=4, help="Number of chapters (~40s each)")
    parser.add_argument("--privacy", default="public", choices=("public", "unlisted", "private"))
    parser.add_argument("--dry-run", action="store_true", help="Render long video without uploading")
    parser.add_argument("--no-voice", action="store_true", help="Use estimate.py instead of Kokoro+Whisper")
    parser.add_argument("--draft", action="store_true", help="Use --draft quality for fast local tests")
    parser.add_argument("--use-kaggle", action="store_true", help="Use Kaggle T4x2 for novel props if configured")
    parser.add_argument("--out-dir", default="", help="Optional output artifact folder")
    args = parser.parse_args()

    history = load_history()
    print("[long 1/5] Designing cohesive multi-chapter 16:9 US episode...", flush=True)
    ep = discover_long_episode(history, num_chapters=args.chapters, forced_topic=args.topic)
    ep_title = ep.get("youtube_title") or ep.get("episode_topic") or "The Tony Lab Deep Dive"
    print(f"[long-topic] {ep_title} ({len(ep['chapters'])} chapters)", flush=True)

    chapter_records: list[dict[str, Any]] = []
    all_qa_ok = True
    for idx, ch in enumerate(ep["chapters"], start=1):
        print(f"\n[long 2/5] Producing Full-Screen 16:9 Chapter {idx}/{len(ep['chapters'])}: {ch['chapter_title']}", flush=True)
        proj, script_data, out_mp4, qa_ok = produce_segment(
            ch,
            no_voice=args.no_voice,
            slug_prefix=f"ch{idx:02d}-",
            draft=args.draft,
            aspect="16x9",
            use_kaggle=args.use_kaggle,
            chapter_idx=idx,
            chapter_total=len(ep["chapters"]),
        )
        all_qa_ok = all_qa_ok and qa_ok
        chapter_records.append({"chapter": ch, "proj": proj, "script": script_data, "mp4": out_mp4})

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

    ch_lines = "\n".join(f"{_fmt_ts(sec)} {title}" for title, sec in timestamps)
    sources_line = ", ".join(ep.get("sources") or ["NASA", "Smithsonian"])
    description = (
        f"{ep.get('summary', ep_title)}\n\n"
        f"Chapters:\n{ch_lines}\n\n"
        f"Sources: {sources_line}\n"
        f"#science #whatif #facts #explained #thetonylab"
    )
    tags = [
        "what happens if",
        "science explained",
        "deep dive facts",
        "physics facts",
        "human body facts",
        "space facts",
        "the tony lab",
    ]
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
        ch1_sheet = chapter_records[0]["proj"] / "review" / "all.jpg"
        if ch1_sheet.exists():
            shutil.copy2(ch1_sheet, od / f"{ep_slug}-ch01-sheet.jpg")
        shutil.copy2(out_mp4, od / out_mp4.name)

    gate = validate_render(out_mp4, aspect="16x9")
    print(f"[qa-gate] render={gate['passed']} issues={gate['issues']} metrics={gate['metrics']}", flush=True)

    if args.dry_run:
        print(f"[long 4/5] Dry run complete. Rendered 1920x1080 MP4: {out_mp4}", flush=True)
        return

    privacy = args.privacy
    if (not all_qa_ok or not gate["passed"]) and privacy == "public":
        print("[qa-gate] Vision QA or broadcast gate did not pass; downgrading upload privacy to 'unlisted'", flush=True)
        privacy = "unlisted"

    print(f"[long 5/5] Uploading 16:9 episode to YouTube ({privacy})...", flush=True)
    try:
        res = upload_video(
            out_mp4,
            title=meta["title"],
            description=meta["description"],
            tags=tags,
            category_id="27",
            privacy_status=privacy,
            is_short=False,
        )
    except YouTubeQuotaExceededError as exc:
        print(f"[upload-quota] {exc}; rendered MP4 preserved without crash.", flush=True)
        return
    vid = res.get("id", "")
    set_thumbnail(vid, thumb_png)
    yt_url = f"https://www.youtube.com/watch?v={vid}" if vid else ""
    print(f"[long uploaded] {yt_url}", flush=True)

    history.setdefault("videos", []).append(
        {
            "format": "long",
            "topic": ep.get("episode_topic", ep_title),
            "title": meta["title"],
            "style": "inside-out-16x9",
            "video_id": vid,
            "url": yt_url,
            "privacy": privacy,
            "published_at": datetime.now(timezone.utc).isoformat(),
            "sources": ep.get("sources", []),
        }
    )
    save_history(history)


if __name__ == "__main__":
    main()
