"""Automated weekly 16:9 Long-Form Deep Dive pipeline for The Tony Lab."""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import textwrap
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

from ai_clients import GEMINI_PRO_MODELS, call_gemini, call_nvidia, extract_json
from pipeline import (
    ALLOWED_STYLES,
    ROOT,
    SKILL_DIR,
    _fetch_live_science_trends,
    _load_env_file,
    _slugify,
    load_history,
    produce_segment,
    save_history,
)
from youtube_upload import set_thumbnail, upload_video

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
    """Design a cohesive multi-chapter 16:9 Deep Dive episode with Gemini + NVIDIA."""
    past = [v.get("topic", "") for v in history.get("videos", [])]
    past_text = "\n".join(f"- {t}" for t in past[-40:]) or "(none yet)"
    live_trends = _fetch_live_science_trends()
    trends_text = "\n".join(f"- {t}" for t in live_trends) or "(none fetched)"

    topic_clause = (
        f"Use this EXACT central theme: {forced_topic!r}."
        if forced_topic
        else "Invent 1 high-retention US Deep Dive anthology theme (science, body, space, physics, or survival) Zack D. Films fans binge-watch."
    )

    prompt = f"""You are the Executive Producer of "The Tony Lab", a US fact-based 2D animation YouTube channel.
{topic_clause}
Break it into EXACTLY {num_chapters} escalating, connected chapters (~40 seconds each, forming one ~3 minute 16:9 Long-Form episode).

LIVE US TRENDS & SCIENCE SIGNALS (optional inspiration):
{trends_text}

AVOID repeating these past topics:
{past_text}

Rules:
- Every chapter MUST use style `"inside-out"` (The Tony Lab cel-shaded host rig + X-ray cutaways + flat 2D diagrams).
- Focus on high-visual science, human body, space, physics, or weird history facts that work brilliantly in flat 2D animation with Tony as host.
- Each chapter's `topic` and `hook_question` must smoothly advance the overarching episode without duplicating another chapter.
- `thumbnail_hook`: 2 to 4 ALL-CAPS punchy words for the 1280x720 thumbnail (e.g., "YOUR BODY REACTS").
- `sources`: 2 real authoritative source strings (NASA, Mayo Clinic, NOAA, CDC, Smithsonian, Britannica).

Return ONLY valid JSON:
{{
  "episode_topic": "...",
  "youtube_title": "<= 62 chars punchy non-clickbait US title",
  "thumbnail_hook": "2-4 WORD HOOK",
  "summary": "2-sentence overview of the full breakdown",
  "sources": ["...", "..."],
  "chapters": [
    {{
      "chapter_title": "Short Chapter Name (<= 34 chars)",
      "style": "inside-out",
      "topic": "Specific chapter explainer topic",
      "hook_question": "Smooth narration bridge/question into this chapter",
      "key_twist": "Main surprising scientific takeaway (<= 95 chars)",
      "visual_anchor": "Concrete 2D visuals to animate with Tony"
    }}
  ]
}}"""

    draft_raw = call_gemini(prompt, models=GEMINI_PRO_MODELS, json_mode=True, temperature=0.65, max_tokens=8192)
    try:
        episode = extract_json(draft_raw)
    except Exception:
        draft_raw = call_nvidia(prompt + "\n\nReturn ONLY strict valid JSON.", temperature=0.3, max_tokens=8192)
        episode = extract_json(draft_raw)

    audit_prompt = f"""Audit and tighten this {num_chapters}-chapter YouTube Deep Dive plan for maximum retention and scientific accuracy:
{json.dumps(episode, indent=2)}

Ensure:
- `chapters` has EXACTLY {num_chapters} items.
- Every chapter's `style` is `"inside-out"`.
- `youtube_title` <= 62 chars, `thumbnail_hook` is 2-4 ALL-CAPS words.
Return ONLY valid JSON matching the exact schema."""

    polished_raw = call_nvidia(
        audit_prompt,
        system="You are a ruthless YouTube retention & science editor. Output strict valid JSON only.",
        temperature=0.2,
        max_tokens=8192,
    )
    try:
        polished = extract_json(polished_raw)
    except Exception:
        polished_raw = call_gemini(
            audit_prompt,
            models=GEMINI_PRO_MODELS,
            json_mode=True,
            temperature=0.2,
            max_tokens=8192,
        )
        polished = extract_json(polished_raw)
    chapters = polished.get("chapters") or episode.get("chapters") or []
    for ch in chapters:
        ch["style"] = "inside-out"
        ch.setdefault("sources", polished.get("sources") or episode.get("sources") or [])
    polished["chapters"] = chapters[:num_chapters]
    return polished


def render_studio_backdrop(
    out_png: Path,
    *,
    episode_title: str,
    chapters: list[dict[str, Any]],
    active_idx: int,
) -> None:
    """Render a crisp 1920x1080 widescreen Tony Lab HUD backdrop for chapter `active_idx`."""
    W, H = 1920, 1080
    img = Image.new("RGB", (W, H), "#141C28")
    draw = ImageDraw.Draw(img)

    # Blueprint grid lines
    for x in range(0, W, 48):
        draw.line([(x, 0), (x, H)], fill="#1B283A", width=1)
    for y in range(0, H, 48):
        draw.line([(0, y), (W, y)], fill="#1B283A", width=1)

    f_badge = _font(FONT_BLACK, 24)
    f_title = _font(FONT_BLACK, 46)
    f_ch_num = _font(FONT_BLACK, 24)
    f_ch_lbl = _font(FONT_BOLD, 28)
    f_fact_hdr = _font(FONT_BLACK, 20)
    f_fact = _font(FONT_BOLD, 25)

    # Top brand pill
    draw.rounded_rectangle((64, 44, 520, 96), radius=14, fill="#1E2D42", outline="#4FD1E8", width=3)
    draw.text((88, 56), "THE TONY LAB  //  DEEP DIVE", font=f_badge, fill="#FFD43B")

    # Episode title wrapped inside left studio column (x=64..1040)
    title_lines = textwrap.wrap(episode_title, width=28)[:2]
    ty = 122
    for ln in title_lines:
        draw.text((64, ty), ln, font=f_title, fill="#FFFFFF")
        ty += 56

    # Chapter progress cards
    cy = 260
    card_h = 112
    for idx, ch in enumerate(chapters):
        is_active = idx == active_idx
        is_done = idx < active_idx
        bg = "#1F3147" if is_active else "#182334"
        border = "#FFD43B" if is_active else ("#4FD1E8" if is_done else "#2B3D54")
        bw = 4 if is_active else 2
        draw.rounded_rectangle((64, cy, 1030, cy + card_h), radius=18, fill=bg, outline=border, width=bw)

        badge_col = "#FFD43B" if is_active else ("#4FD1E8" if is_done else "#334A66")
        num_fg = "#141C28" if (is_active or is_done) else "#B9CBE0"
        draw.rounded_rectangle((84, cy + 28, 146, cy + 84), radius=12, fill=badge_col)
        draw.text((98, cy + 41), f"{idx + 1:02d}", font=f_ch_num, fill=num_fg)

        lbl_col = "#FFFFFF" if is_active else ("#A8DFEA" if is_done else "#7E94AE")
        ch_name = ch.get("chapter_title", f"Chapter {idx + 1}")[:36]
        draw.text((168, cy + 39), ch_name, font=f_ch_lbl, fill=lbl_col)

        if is_active:
            draw.rounded_rectangle((850, cy + 34, 1006, cy + 78), radius=10, fill="#FFD43B")
            draw.text((870, cy + 43), "PLAYING", font=f_fact_hdr, fill="#141C28")
        cy += card_h + 18

    # Key scientific takeaway box for active chapter
    active_ch = chapters[active_idx]
    fact_y = 790
    draw.rounded_rectangle((64, fact_y, 1030, 996), radius=20, fill="#101824", outline="#4FD1E8", width=3)
    draw.text((92, fact_y + 20), "LAB TAKEAWAY", font=f_fact_hdr, fill="#4FD1E8")
    twist_lines = textwrap.wrap(active_ch.get("key_twist") or active_ch.get("topic", ""), width=62)[:3]
    fy = fact_y + 58
    for ln in twist_lines:
        draw.text((92, fy), ln, font=f_fact, fill="#F3F7FC")
        fy += 36

    # Mini host emblem footer
    if AVATAR_PATH.exists():
        av = Image.open(AVATAR_PATH).convert("RGBA").resize((56, 56), Image.Resampling.LANCZOS)
        mask = Image.new("L", (56, 56), 0)
        ImageDraw.Draw(mask).ellipse((0, 0, 55, 55), fill=255)
        img.paste(av, (64, 1008), mask)
    draw.text((134, 1020), "@thetonylab  •  Automated 2D Fact Lab", font=_font(FONT_BOLD, 20), fill="#8CA4BF")

    # Right stage glowing cyan frame (video slot 580x1032 at x=1170, y=24)
    draw.rounded_rectangle((1162, 16, 1758, 1064), radius=24, fill="#0D1520", outline="#4FD1E8", width=5)

    out_png.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_png)


def render_thumbnail(out_png: Path, *, hook_text: str, badge_text: str = "FULL BREAKDOWN", prop_type: str = "brain", mood: str = "shocked") -> Path:
    """Render a 1280x720 high-CTR 16:9 thumbnail via Chromium Canvas (falls back to PIL if Chrome unavailable)."""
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
    W, H = 1280, 720
    img = Image.new("RGB", (W, H), "#121A26")
    draw = ImageDraw.Draw(img)

    for x in range(0, W, 40):
        draw.line([(x, 0), (x, H)], fill="#1A2738", width=1)
    for y in range(0, H, 40):
        draw.line([(0, y), (W, y)], fill="#1A2738", width=1)

    # Diagonal bright yellow/cyan accent wedge on right behind avatar
    draw.polygon([(780, 0), (1280, 0), (1280, 720), (660, 720)], fill="#1D2F47")
    draw.line([(780, 0), (660, 720)], fill="#4FD1E8", width=10)

    if AVATAR_PATH.exists():
        av = Image.open(AVATAR_PATH).convert("RGBA").resize((540, 540), Image.Resampling.LANCZOS)
        mask = Image.new("L", (540, 540), 0)
        ImageDraw.Draw(mask).ellipse((8, 8, 532, 532), fill=255)
        draw.ellipse((700, 82, 1256, 638), fill="#FFD43B", outline="#4FD1E8", width=10)
        img.paste(av, (708, 90), mask)

    # Left badge + massive headline
    draw.rounded_rectangle((62, 76, 440, 144), radius=16, fill="#FFD43B")
    draw.text((88, 92), badge_text[:18], font=_font(FONT_BLACK, 32), fill="#141C28")

    upper_hook = " ".join(hook_text.upper().split())
    words = textwrap.wrap(upper_hook, width=10)
    for w_limit in (12, 14, 16, 20):
        if len(words) <= 3:
            break
        words = textwrap.wrap(upper_hook, width=w_limit)
    words = words[:3] or [upper_hook[:14]]
    font_size = 100
    f_big = _font(FONT_BLACK, font_size)
    max_text_w = 590
    while font_size > 46 and any(draw.textlength(line, font=f_big) > max_text_w for line in words):
        font_size -= 6
        f_big = _font(FONT_BLACK, font_size)
    hy = 195
    for idx, line in enumerate(words):
        col = "#FFD43B" if idx == len(words) - 1 else "#FFFFFF"
        draw.text((66, hy + 6), line, font=f_big, fill="#080D14")
        draw.text((62, hy), line, font=f_big, fill=col)
        hy += int(font_size * 1.24)

    out_png.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_png)
    return out_png


def compose_widescreen(
    chapter_records: list[dict[str, Any]],
    *,
    episode_title: str,
    stage_dir: Path,
    out_mp4: Path,
) -> list[tuple[str, float]]:
    """Composite chapter 9:16 renders onto 1920x1080 studio frames and concatenate."""
    stage_dir.mkdir(parents=True, exist_ok=True)
    chapters_meta = [r["chapter"] for r in chapter_records]
    part_files: list[Path] = []
    chapter_timestamps: list[tuple[str, float]] = []
    elapsed = 0.0

    for idx, rec in enumerate(chapter_records):
        bg_png = stage_dir / f"stage_{idx + 1:02d}.png"
        bumper_png = stage_dir / f"bumper_{idx + 1:02d}.png"
        bumper_mp4 = stage_dir / f"bumper_{idx + 1:02d}.mp4"
        part_mp4 = stage_dir / f"part_{idx + 1:02d}.mp4"
        render_studio_backdrop(
            bg_png,
            episode_title=episode_title,
            chapters=chapters_meta,
            active_idx=idx,
        )
        # 1.2s animated chapter title bumper before each chapter
        b_img = Image.new("RGB", (1920, 1080), "#0E1622")
        b_draw = ImageDraw.Draw(b_img)
        b_draw.rounded_rectangle((760, 390, 1160, 456), radius=16, fill="#FFD43B")
        b_draw.text((810, 405), f"CHAPTER {idx + 1:02d}", font=_font(FONT_BLACK, 34), fill="#141C28")
        ch_t = rec["chapter"].get("chapter_title", f"Chapter {idx + 1}")
        b_draw.text((960, 520), ch_t[:42], font=_font(FONT_BLACK, 64), fill="#FFFFFF", anchor="mm")
        b_img.save(bumper_png)
        subprocess.run(
            [
                "ffmpeg", "-v", "error", "-y", "-loop", "1", "-t", "1.2", "-i", str(bumper_png),
                "-f", "lavfi", "-t", "1.2", "-i", "anullsrc=r=48000:cl=stereo",
                "-vf", "fade=t=in:st=0:d=0.2,fade=t=out:st=0.95:d=0.25,format=yuv420p",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-r", "30",
                "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
                "-c:a", "aac", "-b:a", "192k", str(bumper_mp4),
            ],
            check=True,
        )
        part_files.append(bumper_mp4)
        elapsed += 1.2

        src_mp4 = rec["mp4"]
        ch_dur = max(0.5, _probe_duration(src_mp4))
        chapter_timestamps.append((rec["chapter"]["chapter_title"], elapsed))
        elapsed += ch_dur

        # Live chapter progress bar along the active studio stage + BT.709 color tagging
        prog_bar = f"drawbox=x=1170:y=1054:w='floor(580*min(1,t/{ch_dur:.2f}))':h=8:color=#FFD43B:t=fill"
        cmd = [
            "ffmpeg",
            "-v",
            "error",
            "-y",
            "-loop",
            "1",
            "-i",
            str(bg_png),
            "-i",
            str(src_mp4),
            "-filter_complex",
            f"[1:v]scale=580:1032:flags=lanczos[fg];[0:v][fg]overlay=1170:24:shortest=1,{prog_bar},format=yuv420p[v]",
            "-map",
            "[v]",
            "-map",
            "1:a",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "18",
            "-r",
            "30",
            "-color_primaries",
            "bt709",
            "-color_trc",
            "bt709",
            "-colorspace",
            "bt709",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-ar",
            "48000",
            "-ac",
            "2",
            str(part_mp4),
        ]
        subprocess.run(cmd, check=True)
        part_files.append(part_mp4)

    concat_txt = stage_dir / "concat.txt"
    concat_txt.write_text(
        "\n".join(f"file '{p.resolve()}'" for p in part_files) + "\n",
        encoding="utf-8",
    )
    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_txt),
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            str(out_mp4),
        ],
        check=True,
    )
    return chapter_timestamps


def main() -> None:
    _load_env_file(ROOT / ".env")

    parser = argparse.ArgumentParser(description="The Tony Lab automated 16:9 Long-Form pipeline")
    parser.add_argument("--topic", default="", help="Optional fixed episode theme")
    parser.add_argument("--chapters", type=int, default=4, help="Number of chapters (~40s each)")
    parser.add_argument("--privacy", default="public", choices=("public", "unlisted", "private"))
    parser.add_argument("--dry-run", action="store_true", help="Render long video without uploading")
    parser.add_argument("--no-voice", action="store_true", help="Use estimate.py instead of Kokoro+Whisper")
    parser.add_argument("--draft", action="store_true", help="Use --draft quality for fast local tests")
    parser.add_argument("--out-dir", default="", help="Optional output artifact folder")
    args = parser.parse_args()

    history = load_history()
    print("[long 1/5] Designing cohesive multi-chapter US episode...", flush=True)
    ep = discover_long_episode(history, num_chapters=args.chapters, forced_topic=args.topic)
    ep_title = ep.get("youtube_title") or ep.get("episode_topic") or "The Tony Lab Deep Dive"
    print(f"[long-topic] {ep_title} ({len(ep['chapters'])} chapters)", flush=True)

    chapter_records: list[dict[str, Any]] = []
    all_qa_ok = True
    for idx, ch in enumerate(ep["chapters"], start=1):
        print(f"\n[long 2/5] Producing Chapter {idx}/{len(ep['chapters'])}: {ch['chapter_title']}", flush=True)
        proj, script_data, out_mp4, qa_ok = produce_segment(
            ch,
            no_voice=args.no_voice,
            slug_prefix=f"ch{idx:02d}-",
            draft=args.draft,
        )
        all_qa_ok = all_qa_ok and qa_ok
        chapter_records.append({"chapter": ch, "proj": proj, "script": script_data, "mp4": out_mp4})

    ts = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M")
    ep_slug = f"{ts}-long-{_slugify(ep.get('episode_topic', ep_title))}"
    long_dir = ROOT / "work" / ep_slug
    out_mp4 = long_dir / f"{ep_slug}.mp4"
    thumb_png = long_dir / f"{ep_slug}-thumb.png"

    print("\n[long 3/5] Compositing 1920x1080 widescreen studio master...", flush=True)
    timestamps = compose_widescreen(
        chapter_records,
        episode_title=ep_title,
        stage_dir=long_dir / "stage",
        out_mp4=out_mp4,
    )
    render_thumbnail(thumb_png, hook_text=ep.get("thumbnail_hook") or ep_title)

    # Build YouTube description with real clickable chapter timestamps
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
        # Copy first chapter's contact sheet as quick visual preview
        ch1_sheet = chapter_records[0]["proj"] / "review" / "all.jpg"
        if ch1_sheet.exists():
            shutil.copy2(ch1_sheet, od / f"{ep_slug}-ch01-sheet.jpg")
        # Copy full MP4 only when running locally or requested under reasonable size
        shutil.copy2(out_mp4, od / out_mp4.name)

    if args.dry_run:
        print(f"[long 4/5] Dry run complete. Rendered 1920x1080 MP4: {out_mp4}", flush=True)
        return

    privacy = args.privacy
    if not all_qa_ok and privacy == "public":
        print("[qa-gate] One or more chapters failed Vision QA repair; downgrading upload privacy to 'unlisted'", flush=True)
        privacy = "unlisted"

    print(f"[long 5/5] Uploading 16:9 episode to YouTube ({privacy})...", flush=True)
    res = upload_video(
        out_mp4,
        title=meta["title"],
        description=meta["description"],
        tags=tags,
        category_id="27",
        privacy_status=privacy,
        is_short=False,
    )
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
