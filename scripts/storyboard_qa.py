"""Deterministic pre-code storyboard linter, composition validator, and contact-sheet QA checks.

Clean-room implementation for The Tony Lab (no AGPL code copied), designed to catch:
1. Repetitive / slideshow-like storyboards before spending tokens generating `src/shots.js`.
2. Missing sprites, invalid `Wd()` line references, or narration/cue timing drift before rendering.
3. Blank/black frames, flat solid backgrounds, empty Tony-only shots, and duplicate consecutive tiles
   deterministically via NumPy/Pillow before calling Vision QA.
"""
from __future__ import annotations

import json
import math
import re
from collections import Counter
from pathlib import Path
from typing import Any, Iterable

import numpy as np
from PIL import Image

GENERIC_VISUAL_PHRASES = (
    "a person",
    "generic background",
    "nice illustration",
    "simple diagram",
    "placeholder",
    "dynamic background",
    "vibrant scene",
    "cool visual",
    "modern style",
    "futuristic",
    "amazing",
    "incredible",
    "stunning",
    "minimalist background",
    "empty background",
    "solid color",
)

ANATOMY_KEYWORDS = frozenset({
    "body", "heart", "brain", "lung", "lungs", "stomach", "gut", "intestine", "blood", "vein",
    "artery", "nerve", "neuron", "vagus", "bone", "collarbone", "clavicle", "skull", "muscle",
    "organ", "liver", "kidney", "skin", "eye", "ear", "tongue", "tooth", "teeth", "digest",
    "digestion", "breathe", "breath", "oxygen", "immune", "cell", "cells", "dna", "tick", "meat",
    "allergy", "alpha-gal", "hormone", "adrenaline", "sleep", "dream", "pain", "reflex", "pulse",
    "human", "body", "throat", "esophagus", "skeleton", "spine", "rib", "ribs", "fever", "sweat",
})

STATIC_MOTION_WORDS = ("static", "still", "none", "n/a", "frozen", "unchanged", "no motion")


def _is_anatomy_topic(text: str) -> bool:
    tokens = set(re.findall(r"[a-z0-9-]+", text.lower()))
    return bool(tokens & ANATOMY_KEYWORDS)


def _norm_asset(name: str) -> str:
    return re.sub(r"[^a-z0-9_-]", "", str(name or "").lower())


def _load_manifest_keys(props_dir: Path) -> set[str]:
    keys: set[str] = set()
    if not props_dir.exists():
        return keys
    for p in props_dir.glob("*.png"):
        keys.add(_norm_asset(p.stem))
    man_path = props_dir / "manifest.json"
    if man_path.exists():
        try:
            doc = json.loads(man_path.read_text(encoding="utf-8"))
            props = doc.get("props") if isinstance(doc, dict) and "props" in doc else doc
            if isinstance(props, dict):
                for k in props:
                    keys.add(_norm_asset(k))
            aliases = doc.get("aliases") if isinstance(doc, dict) else {}
            if isinstance(aliases, dict):
                for a, tgt in aliases.items():
                    if _norm_asset(tgt) in keys:
                        keys.add(_norm_asset(a))
        except Exception:
            pass
    return keys


def lint_storyboard(
    board: list[dict[str, Any]],
    *,
    topic: str = "",
    script_text: str = "",
    aspect: str = "9x16",
    available_sprites: Iterable[str] = (),
    curated_assets: Iterable[str] = (),
) -> dict[str, Any]:
    """Score a planned storyboard across 6 anti-slideshow dimensions (0-5, lower is better)."""
    if not board:
        return {
            "score": 5.0,
            "verdict": "fail",
            "dimensions": {},
            "violations": ["Storyboard is empty — no shots planned."],
            "suggestions": ["Generate one shot per narration line with distinct environments and hero props."],
        }

    n = len(board)
    violations: list[str] = []
    suggestions: list[str] = []
    anatomy = _is_anatomy_topic(f"{topic} {script_text}")
    known_assets = {_norm_asset(x) for x in (*available_sprites, *curated_assets)}

    # 1. Repetition (consecutive environments, dominant layout, repeated visual descriptions)
    envs = [str(s.get("environment") or "").strip() for s in board]
    consec_env = [
        f"S{i + 1:02d}/S{i + 2:02d} repeat environment {envs[i]!r}"
        for i in range(n - 1)
        if envs[i] and envs[i] == envs[i + 1]
    ]
    layouts = [str(s.get("focal_layout") or "").strip() for s in board if s.get("focal_layout")]
    layout_counts = Counter(layouts)
    dom_layout, dom_layout_n = layout_counts.most_common(1)[0] if layout_counts else ("", 0)
    desc_stems = [re.sub(r"\s+", " ", str(s.get("literal_visual") or "").lower()).strip()[:48] for s in board]
    unique_desc_ratio = len({d for d in desc_stems if d}) / max(1, n)

    rep_score = 0.0
    if consec_env:
        rep_score += min(3.0, len(consec_env) * 1.2)
        violations.extend(consec_env[:4])
        suggestions.append("Alternate environments on consecutive shots (e.g. labScene -> blueprintScene -> macroBg).")
    if n >= 4 and dom_layout and dom_layout_n / n > 0.55:
        rep_score += 1.5
        violations.append(f"Focal layout {dom_layout!r} dominates {dom_layout_n}/{n} shots (>55%).")
    if n >= 4 and unique_desc_ratio < 0.7:
        rep_score += 1.5
        violations.append(f"Only {unique_desc_ratio:.0%} of shots have distinct visual descriptions.")
    rep_score = min(5.0, rep_score)

    # 2. Decorative / empty visuals (shots lacking sprites/assets or using generic phrasing)
    missing_assets: list[str] = []
    generic_shots: list[str] = []
    unknown_assets: list[str] = []
    for i, s in enumerate(board):
        sid = f"S{i + 1:02d}"
        assets = [str(a).strip() for a in (s.get("sprites_or_assets") or []) if str(a).strip()]
        vis = str(s.get("literal_visual") or "").lower()
        if not assets:
            missing_assets.append(sid)
        elif known_assets:
            for a in assets:
                # Allow compound descriptions or kit functions prefixed with K.
                if a.startswith("K."):
                    continue
                if _norm_asset(a) not in known_assets and len(a.split()) == 1:
                    unknown_assets.append(f"{sid}:{a}")
        if len(vis) < 18 or any(p in vis for p in GENERIC_VISUAL_PHRASES):
            generic_shots.append(sid)

    dec_score = 0.0
    if missing_assets:
        ratio = len(missing_assets) / n
        dec_score += min(3.5, ratio * 5.0)
        violations.append(f"Shots missing sprites_or_assets: {', '.join(missing_assets)}")
        suggestions.append("Assign at least 1 concrete sprite, curated SVG vector, or K.* diagram to every shot.")
    if generic_shots:
        dec_score += min(2.0, (len(generic_shots) / n) * 3.5)
        violations.append(f"Vague/short literal_visual on: {', '.join(generic_shots)}")
    if unknown_assets and len(unknown_assets) >= 2:
        violations.append(f"Unrecognized single-word asset names: {', '.join(unknown_assets[:6])}")
    dec_score = min(5.0, dec_score)

    # 3. Weak motion
    weak_motion: list[str] = []
    for i, s in enumerate(board):
        m = str(s.get("motion") or "").strip().lower()
        if len(m) < 10 or any(m == w or m.startswith(w + " ") for w in STATIC_MOTION_WORDS):
            weak_motion.append(f"S{i + 1:02d}")
    mot_score = min(5.0, (len(weak_motion) / n) * 4.5)
    if weak_motion:
        violations.append(f"Missing or static motion spec on: {', '.join(weak_motion)}")
        suggestions.append("Describe concrete animation per shot (e.g. spring pop-in, parallax drift, zoom, pulse).")

    # 4. S01 scroll-stop hook readiness
    s0 = board[0]
    s0_assets = [str(a).strip() for a in (s0.get("sprites_or_assets") or []) if str(a).strip()]
    s0_vis = str(s0.get("literal_visual") or "").lower()
    hook_issues: list[str] = []
    if not s0_assets:
        hook_issues.append("S01 has no hero prop/asset — never open on Tony standing alone.")
    if any(p in s0_vis for p in ("standing alone", "just tony", "empty")):
        hook_issues.append("S01 describes Tony standing alone/empty.")
    hook_score = min(5.0, len(hook_issues) * 2.5)
    violations.extend(hook_issues)

    # 5. Domain compliance (no X-ray skeleton on non-anatomy topics)
    dom_issues: list[str] = []
    for i, s in enumerate(board):
        sid = f"S{i + 1:02d}"
        tony = str(s.get("tony") or "").lower()
        organ = str(s.get("organ") or "none").lower()
        env = str(s.get("environment") or "").lower()
        if not anatomy and (tony == "xray" or (organ and organ != "none") or env == "insidestomach"):
            dom_issues.append(f"{sid}: anatomy/X-ray element used on non-anatomy topic {topic!r}.")
        if tony == "xray" and organ in ("", "none"):
            dom_issues.append(f"{sid}: tony='xray' requires an explicit matching organ.")
    dom_score = min(5.0, len(dom_issues) * 2.0)
    violations.extend(dom_issues[:5])

    # 6. Pill hygiene & density
    pill_issues: list[str] = []
    seen_pills: dict[str, str] = {}
    for i, s in enumerate(board):
        sid = f"S{i + 1:02d}"
        pill = str(s.get("header_pill") or "").strip()
        if not pill:
            continue
        if "*" in pill or "~" in pill:
            pill_issues.append(f"{sid}: header_pill contains literal caption token ({pill!r}).")
        if len(pill.split()) > 4:
            pill_issues.append(f"{sid}: header_pill too long ({pill!r}; max 3 words).")
        up = pill.upper()
        if up in seen_pills:
            pill_issues.append(f"{sid}: repeats header_pill {pill!r} from {seen_pills[up]}.")
        else:
            seen_pills[up] = sid
    var_score = min(5.0, len(pill_issues) * 1.2)
    violations.extend(pill_issues[:4])

    dimensions = {
        "repetition": round(rep_score, 2),
        "decorative_visuals": round(dec_score, 2),
        "weak_motion": round(mot_score, 2),
        "hook_readiness": round(hook_score, 2),
        "domain_compliance": round(dom_score, 2),
        "pill_hygiene": round(var_score, 2),
    }
    avg = round(sum(dimensions.values()) / len(dimensions), 2)
    if avg < 1.5 and not hook_issues and not dom_issues:
        verdict = "strong"
    elif avg < 2.5 and not dom_issues:
        verdict = "acceptable"
    elif avg < 3.5:
        verdict = "revise"
    else:
        verdict = "fail"

    return {
        "aspect": aspect,
        "shot_count": n,
        "score": avg,
        "verdict": verdict,
        "dimensions": dimensions,
        "violations": violations,
        "suggestions": suggestions,
    }


def validate_composition_inputs(
    proj: Path,
    *,
    aspect: str = "9x16",
    curated_assets: Iterable[str] = (),
    extra_props_dirs: Iterable[Path] = (),
) -> dict[str, Any]:
    """Deterministic pre-render validation of lines, words, cues, durations, and sprite assets."""
    errors: list[str] = []
    warnings: list[str] = []
    info: list[str] = []

    lines_path = proj / "data" / "lines.json"
    words_path = proj / "data" / "words.json"
    cues_path = proj / "data" / "cues.json"
    shots_path = proj / "src" / "shots.js"

    if not lines_path.exists():
        errors.append("Missing data/lines.json")
        return {"valid": False, "errors": errors, "warnings": warnings, "info": info}

    lines_doc = json.loads(lines_path.read_text(encoding="utf-8-sig"))
    lines = lines_doc.get("lines") or []
    if not lines:
        errors.append("data/lines.json has no lines")
        return {"valid": False, "errors": errors, "warnings": warnings, "info": info}

    # Check monotonic line timings and overlaps
    prev_end = 0.0
    max_line_end = 0.0
    for idx, ln in enumerate(lines):
        s = float(ln.get("s", 0.0))
        e = float(ln.get("e", 0.0))
        if not (math.isfinite(s) and math.isfinite(e)):
            errors.append(f"L{idx}: non-finite timestamp (s={s}, e={e})")
            continue
        if e <= s:
            errors.append(f"L{idx}: end ({e:.2f}s) <= start ({s:.2f}s)")
        if idx > 0 and s < prev_end - 0.15:
            warnings.append(f"L{idx}: overlaps previous line by {prev_end - s:.2f}s")
        prev_end = max(prev_end, e)
        max_line_end = max(max_line_end, e)
    info.append(f"lines={len(lines)} narration_end={max_line_end:.2f}s")

    # Check word alignment table
    words_by_line: dict[int, list[str]] = {}
    if words_path.exists():
        words = json.loads(words_path.read_text(encoding="utf-8-sig"))
        for w in words:
            li = int(w.get("line", -1))
            nw = re.sub(r"[^a-z0-9']+", "", str(w.get("w", "")).lower())
            if nw:
                words_by_line.setdefault(li, []).append(nw)
    else:
        warnings.append("Missing data/words.json")

    # Check cues/duration sync (clean-room pacing alignment)
    if cues_path.exists():
        cues_doc = json.loads(cues_path.read_text(encoding="utf-8-sig"))
        dur = float(cues_doc.get("duration", 0.0))
        cues = cues_doc.get("cues") or []
        transitions = cues_doc.get("transitions") or []
        info.append(f"cues_duration={dur:.2f}s cues={len(cues)} transitions={len(transitions)}")
        if dur < max_line_end - 0.25:
            errors.append(f"Render duration ({dur:.2f}s) truncates narration ({max_line_end:.2f}s)")
        elif dur > max_line_end + 2.5:
            warnings.append(f"Render duration ({dur:.2f}s) trails narration ({max_line_end:.2f}s) by {dur - max_line_end:.2f}s")
        if aspect == "9x16" and dur > 59.5:
            errors.append(f"Short duration ({dur:.2f}s) exceeds 59.5s Shorts ceiling")
        for idx, tr in enumerate(transitions):
            tc = float(tr.get("t", -1.0))
            if tc < -0.1 or tc > dur + 0.1:
                warnings.append(f"Transition #{idx} at {tc:.2f}s is outside [0, {dur:.2f}s]")
        # Verify cue landmarks exist near start and long lines have pacing cues
        if not any(float(c.get("t", 99.0)) <= 0.35 for c in cues):
            warnings.append("No early SFX cue within 0.35s of Frame 0.")
        for idx, ln in enumerate(lines):
            ls, le = float(ln.get("s", 0.0)), float(ln.get("e", 0.0))
            if le - ls > 5.2:
                has_mid_cue = any(ls + 0.4 <= float(c.get("t", -1.0)) <= le - 0.3 for c in cues)
                if not has_mid_cue:
                    warnings.append(f"L{idx} lasts {le - ls:.1f}s with no mid-line pacing cue.")
    else:
        warnings.append("Missing data/cues.json")

    # Check K.sprite references resolve to real raster sprites, media, or curated SVGs
    if shots_path.exists():
        code = shots_path.read_text(encoding="utf-8")
        known_assets = {_norm_asset(x) for x in curated_assets}
        for d in (proj / "data" / "props", proj / "data" / "media", *extra_props_dirs):
            known_assets |= _load_manifest_keys(Path(d))

        referenced_sprites = sorted(set(re.findall(r"K\.sprite\(\s*['\"]([^'\"]+)['\"]", code)))
        missing_sprites = [s for s in referenced_sprites if _norm_asset(s) not in known_assets]
        if missing_sprites:
            warnings.append(f"K.sprite references not found in sprite bank/curated vectors: {missing_sprites}")

        referenced_media = sorted(set(re.findall(r"K\.mediaCard\(\s*['\"]([^'\"]+)['\"]", code)))
        media_keys = _load_manifest_keys(proj / "data" / "media")
        media_keys |= _load_manifest_keys(proj / "data" / "props")
        for d in (proj / "data" / "media",):
            if d.exists():
                for ext in ("*.jpg", "*.jpeg", "*.webp", "*.png"):
                    for p in d.glob(ext):
                        media_keys.add(_norm_asset(p.stem))
        missing_media = [m for m in referenced_media if _norm_asset(m) not in media_keys]
        if missing_media:
            warnings.append(f"K.mediaCard references not found in data/media: {missing_media}")

        # Verify Wd('word', lineIdx) references
        n_lines = len(lines)
        for m in re.finditer(r"Wd\(\s*(['\"])([^'\"]+)\1\s*,\s*(\d+)", code):
            word_lit, line_idx = m.group(2), int(m.group(3))
            if line_idx >= n_lines:
                errors.append(f"Wd({word_lit!r}, {line_idx}) exceeds line count ({n_lines})")
                continue
            nw = re.sub(r"[^a-z0-9']+", "", word_lit.lower())
            lw_list = words_by_line.get(line_idx) or []
            if lw_list and nw and not any(lw.startswith(nw) or nw in lw for lw in lw_list):
                warnings.append(f"Wd({word_lit!r}, {line_idx}) not found in line words")

    return {
        "valid": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
        "info": info,
    }


def _tile_edge_density(gray: np.ndarray) -> float:
    if gray.shape[0] < 4 or gray.shape[1] < 4:
        return 0.0
    gx = np.abs(np.diff(gray, axis=1))[:-1, :]
    gy = np.abs(np.diff(gray, axis=0))[:, :-1]
    mag = gx + gy
    return float((mag > 22.0).mean())


def check_contact_sheet_frames(
    sheet_path: Path,
    n_shots: int,
    *,
    aspect: str = "9x16",
    shots_code: str = "",
) -> dict[str, Any]:
    """Deterministically detect blank/black, flat, sparse, or duplicate shot tiles in `review/all.jpg`.

    Matches `capture.mjs sheet-shots`:
      - 16:9: cols=2, tile=640x360, padding=6
      - 9:16: cols=4, tile=360x640, padding=6
    """
    if not sheet_path.exists() or n_shots <= 0:
        return {
            "passed": False,
            "flagged_shots": [],
            "issues": [f"Missing contact sheet: {sheet_path}"],
            "metrics": {},
        }

    img = np.array(Image.open(sheet_path).convert("RGB"))
    h_img, w_img = img.shape[:2]
    is_wide = aspect == "16x9"
    cols = 2 if is_wide else 4
    rows = math.ceil(n_shots / cols)
    pad = 6
    tw_exp = 640 if is_wide else 360
    th_exp = 360 if is_wide else 640

    # Derive tile size robustly in case resolution changes slightly
    if w_img >= cols * tw_exp + (cols - 1) * pad - 8 and h_img >= rows * th_exp + (rows - 1) * pad - 8:
        tw, th = tw_exp, th_exp
    else:
        tw = max(1, (w_img - (cols - 1) * pad) // cols)
        th = max(1, (h_img - (rows - 1) * pad) // rows)

    # Mask top-left label bar (320x86 on source canvas -> ~107x29 inside scaled tile)
    lbl_w = min(tw // 2, int(round(tw * (320 / (1920 if is_wide else 1080)))) + 6)
    lbl_h = min(th // 4, int(round(th * (86 / (1080 if is_wide else 1920)))) + 6)

    issues: list[str] = []
    flagged: set[str] = set()
    tile_metrics: dict[str, dict[str, float]] = {}
    prev_thumb: np.ndarray | None = None

    for idx in range(n_shots):
        r, c = divmod(idx, cols)
        x0 = c * (tw + pad)
        y0 = r * (th + pad)
        x1 = min(w_img, x0 + tw)
        y1 = min(h_img, y0 + th)
        if x1 <= x0 + 16 or y1 <= y0 + 16:
            continue

        tile = img[y0:y1, x0:x1].astype(np.float32)
        gray = 0.299 * tile[:, :, 0] + 0.587 * tile[:, :, 1] + 0.114 * tile[:, :, 2]

        # Exclude top-left label box & bottom caption zone from content metrics
        body_y0 = lbl_h
        body_y1 = int(gray.shape[0] * (0.76 if is_wide else 0.66))
        body = gray[body_y0:body_y1, :]
        body_rgb = tile[body_y0:body_y1, :, :]

        mean_luma = float(body.mean())
        std_luma = float(body.std())
        edge_dens = _tile_edge_density(body)
        # Percentage of near-black pixels (luma < 12)
        black_pct = float((body < 12.0).mean() * 100.0)
        # Color saturation spread catches solid flat single-hue empties
        sat = body_rgb.max(axis=2) - body_rgb.min(axis=2)
        mean_sat = float(sat.mean())

        # In 16:9 widescreen, check right two-thirds (stage area outside Tony on left third)
        stage_edge = edge_dens
        if is_wide and body.shape[1] > 200:
            stage_edge = _tile_edge_density(body[:, int(body.shape[1] * 0.36):])

        sid = f"S{idx + 1:02d}"
        tile_metrics[sid] = {
            "mean_luma": round(mean_luma, 1),
            "std_luma": round(std_luma, 1),
            "edge_density": round(edge_dens, 4),
            "stage_edge_density": round(stage_edge, 4),
            "black_pct": round(black_pct, 1),
            "mean_sat": round(mean_sat, 1),
        }

        if black_pct > 92.0 or (mean_luma < 14.0 and edge_dens < 0.015):
            flagged.add(sid)
            issues.append(f"{sid}: blank/black frame detected (black={black_pct:.0f}%, luma={mean_luma:.1f}, edges={edge_dens:.3f}).")
        elif std_luma < 8.0 and edge_dens < 0.012:
            flagged.add(sid)
            issues.append(f"{sid}: flat/empty single-color frame (std={std_luma:.1f}, edges={edge_dens:.3f}).")
        elif is_wide and stage_edge < 0.008 and mean_luma < 80.0:
            flagged.add(sid)
            issues.append(f"{sid}: empty widescreen stage area (right 2/3 edge density={stage_edge:.4f} — add illustrated prop/diagram).")

        # Consecutive duplicate tile check via downsampled grayscale L1 difference
        small = np.array(Image.fromarray(body.astype(np.uint8)).resize((48, 27))).astype(np.float32)
        if prev_thumb is not None:
            diff = float(np.abs(small - prev_thumb).mean())
            if diff < 3.0:
                flagged.add(sid)
                issues.append(f"{sid}: nearly identical frame to S{idx:02d} (L1 diff={diff:.1f}).")
        prev_thumb = small

    # Extra code-level check: Tony-only shot missing props in shots_code
    if shots_code:
        shot_matches = list(re.finditer(r"id:\s*['\"](S\d+)['\"]", shots_code))
        prop_re = re.compile(
            r"K\.(?:sprite|asset|planet|satellite|circuitBoard|explosion|bowlingBall|"
            r"dna|atom|thermometer|brain|heart|stomach|lungs|earth|loupe|compareCard|"
            r"barChart|barCompare|explodedLayers|gauge|calendar|stopwatch|dotGrid|"
            r"progressRing|timelinePill|mediaCard|gum|bolt|flame|drop|warning|redX|arrow)\s*\("
        )
        for i, m in enumerate(shot_matches):
            sid = m.group(1)
            start = m.start()
            end = shot_matches[i + 1].start() if i + 1 < len(shot_matches) else len(shots_code)
            block = shots_code[start:end]
            has_man = bool(re.search(r"K\.man\s*\(", block))
            has_prop = bool(prop_re.search(block))
            if has_man and not has_prop:
                flagged.add(sid)
                issues.append(f"{sid}: Tony-only shot (K.man with zero props/diagrams).")

    return {
        "passed": len(issues) == 0,
        "flagged_shots": sorted(flagged),
        "issues": issues,
        "metrics": tile_metrics,
    }
