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

STRONG_ANATOMY_KEYWORDS = frozenset({
    "brain", "lung", "lungs", "stomach", "gut", "intestine", "intestines", "blood", "bloodstream",
    "vein", "veins", "artery", "arteries", "neuron", "neurons", "vagus", "collarbone", "clavicle",
    "skull", "muscle", "muscles", "organ", "organs", "liver", "kidney", "kidneys", "tongue",
    "tooth", "teeth", "digest", "digestion", "immune", "dna", "allergy", "alpha-gal", "hormone",
    "adrenaline", "reflex", "throat", "esophagus", "skeleton", "fever", "sweat",
    "retina", "retinal", "cornea", "entoptic", "macula", "eyeball", "photoreceptor", "photoreceptors",
    "sclera", "eardrum", "cochlea", "tinnitus", "tympanic", "synapse", "synapses",
    "capillary", "capillaries", "cardiovascular", "embolism", "hypoxia",
    "hypothermia", "leukocyte", "leukocytes", "physiology", "hemorrhage", "vessels",
})

AMBIGUOUS_ANATOMY_KEYWORDS = frozenset({
    "body", "heart", "nerve", "nerves", "bone", "bones", "skin", "eye", "eyes", "ear", "ears",
    "pupil", "vision", "breathe", "breath", "oxygen", "cell", "cells", "tick", "meat",
    "sleep", "dream", "pain", "pulse", "human", "spine", "rib", "ribs",
    "biological", "decompression", "circulation", "tissue", "tissues", "vessel",
})

ANATOMY_KEYWORDS = STRONG_ANATOMY_KEYWORDS | AMBIGUOUS_ANATOMY_KEYWORDS

_NON_BIO_COMPOUND_RE = re.compile(
    r"\b(?:"
    r"(?:titanium|aluminum|aluminium|metal|alloy|aircraft|airplane|jet|plane|rocket|fuselage|wing|hull|outer)\s+skin"
    r"|(?:fuel|solar|battery|storm|jail|prison|photovoltaic|electrochemical)\s+cells?"
    r"|(?:electromagnetic|radar|laser|sonar|engine|thruster|detonation)\s+pulse"
    r"|(?:liquid|solid|compressed|tank|oxidizer)\s+oxygen|oxygen\s+tank"
    r"|(?:celestial|airframe|fuselage|vehicle|car|water)\s+body"
    r"|(?:pressure|diving|hyperbaric|reactor|naval|cargo|space|containment)\s+vessels?"
    r"|(?:wing|fuselage|hull|bridge)\s+ribs?"
    r"|(?:human)\s+(?:error|history|flight|civilization|engineering|ingenuity)"
    r"|(?:eye)\s+of\s+the\s+storm|(?:naked|bull'?s)\s+eye"
    r")\b",
    re.IGNORECASE,
)

_NON_BIO_TECH_KEYWORDS = frozenset({
    "plane", "aircraft", "airframe", "jet", "blackbird", "sr-71", "titanium", "rocket",
    "satellite", "orbit", "spacecraft", "capsule", "parachute", "missile", "turbine",
    "engine", "fuel", "propulsion", "reactor", "nuclear", "bomb", "black", "hole",
    "planet", "galaxy", "star", "submarine", "submersible", "ocean", "trench", "volcano",
    "earthquake", "bridge", "dam", "tower", "skyscraper", "computer", "chip", "transistor",
    "camera", "lens", "lenses", "telescope", "microscope", "laser", "sensor", "fiber", "cable",
})

STATIC_MOTION_WORDS = ("static", "still", "none", "n/a", "frozen", "unchanged", "no motion")

DEFAULT_PALETTE_KEYS = frozenset({
    "skin", "pink", "red", "cyan", "yellow", "bg",
    "pinkLight", "pinkDark", "skinShade", "skinHi", "navy", "xnavy",
    "hair", "hairHi", "hairRim", "shirt", "shirtShade", "pants", "pantsShade",
    "ink", "mouth", "gum", "gumEdge", "white",
    "stomachBg", "stomachBgDark", "stomachFold", "floor", "sky",
    "leaf", "pot", "watch",
    "rimCyan", "rimGold", "rimWarm", "cardBg", "cardBorder", "inkSoft",
    # deep-dive/lib.js palette aliases
    "orange", "gold", "amber", "blue", "ice", "green", "teal", "purple",
    "gray", "grey", "black",
})

COLOR_ALIASES: dict[str, str] = {
    "orange": "rimWarm",
    "amber": "rimGold",
    "gold": "yellow",
    "yellowBright": "rimGold",
    "blue": "cyan",
    "lightBlue": "sky",
    "skyBlue": "sky",
    "ice": "rimCyan",
    "teal": "cyan",
    "aqua": "cyan",
    "navyBlue": "navy",
    "darkBlue": "navy",
    "green": "leaf",
    "emerald": "leaf",
    "lime": "leaf",
    "purple": "pinkDark",
    "violet": "pinkDark",
    "magenta": "pink",
    "crimson": "red",
    "scarlet": "red",
    "maroon": "stomachBgDark",
    "coral": "rimWarm",
    "salmon": "pinkLight",
    "peach": "skinHi",
    "tan": "skinShade",
    "brown": "hair",
    "bronze": "pot",
    "copper": "pot",
    "gray": "cardBorder",
    "grey": "cardBorder",
    "silver": "gumEdge",
    "slate": "shirt",
    "charcoal": "inkSoft",
    "black": "ink",
    "dark": "navy",
    "cream": "bg",
    "beige": "floor",
    "offWhite": "gum",
    "warm": "rimWarm",
    "undefined": "cyan",
    "null": "cyan",
}

SCALE_LIMITS: dict[str, tuple[int, float, float]] = {
    "warning": (2, 0.0, 4.0),
    "redX": (2, 0.0, 4.0),
    "gum": (2, 0.0, 8.0),
    "stomach": (2, 0.0, 6.0),
    "heart": (2, 0.0, 6.0),
    "brain": (2, 0.0, 6.0),
    "lungs": (2, 0.0, 6.0),
    "stopwatch": (2, 0.0, 6.0),
    "calendar": (2, 0.0, 6.0),
}


def split_top_level_args(arg_str: str) -> list[str]:
    """Split a JS call's argument list on top-level commas (respecting nested parens/brackets/braces)."""
    args: list[str] = []
    buf: list[str] = []
    depth = 0
    for ch in arg_str:
        if ch in "([{":
            depth += 1
            buf.append(ch)
        elif ch in ")]}":
            depth = max(0, depth - 1)
            buf.append(ch)
        elif ch == "," and depth == 0:
            args.append("".join(buf).strip())
            buf = []
        else:
            buf.append(ch)
    tail = "".join(buf).strip()
    if tail or args:
        args.append(tail)
    return args


def _find_call_args_span(text: str, open_paren_idx: int) -> tuple[int, int] | None:
    """Given index of '(', return (open_paren_idx + 1, matching_close_paren_idx) or None."""
    depth = 0
    for i in range(open_paren_idx, len(text)):
        ch = text[i]
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return (open_paren_idx + 1, i)
    return None


def strip_js_comments_and_strings(code: str) -> str:
    """Replace JS comments, regex literals, and quoted strings with spaces while preserving line structure."""
    out: list[str] = []
    i = 0
    n = len(code)
    prev_word = ""
    prev_ch = ""
    _REGEX_PREV_WORDS = frozenset({
        "return", "case", "throw", "else", "typeof", "void", "delete",
        "in", "of", "await", "yield", "new", "export", "default",
    })
    _REGEX_PREV_CHARS = frozenset("=([{:;,!&|?+-*%^~<>\n")

    while i < n:
        ch = code[i]
        nxt = code[i + 1] if i + 1 < n else ""
        if ch == "/" and nxt == "/":
            while i < n and code[i] != "\n":
                out.append(" ")
                i += 1
            continue
        if ch == "/" and nxt == "*":
            out.append("  ")
            i += 2
            while i < n and not (code[i] == "*" and i + 1 < n and code[i + 1] == "/"):
                out.append("\n" if code[i] == "\n" else " ")
                i += 1
            if i < n:
                out.append("  ")
                i += 2
            continue
        if ch in ("'", '"', "`"):
            q = ch
            out.append(" ")
            i += 1
            while i < n:
                c = code[i]
                if c == "\\" and i + 1 < n:
                    out.append(" ")
                    out.append("\n" if code[i + 1] == "\n" else " ")
                    i += 2
                    continue
                out.append("\n" if c == "\n" else " ")
                i += 1
                if c == q:
                    break
            prev_word = ""
            prev_ch = q
            continue
        if ch == "/" and (not prev_ch or prev_ch in _REGEX_PREV_CHARS or prev_word in _REGEX_PREV_WORDS):
            # JS regex literal /.../flags: do not allow quotes inside regex classes to open fake strings
            out.append(" ")
            i += 1
            in_cls = False
            while i < n:
                c = code[i]
                if c == "\n":
                    out.append("\n")
                    i += 1
                    break
                if c == "\\" and i + 1 < n:
                    out.append("  " if code[i + 1] != "\n" else " \n")
                    i += 2
                    continue
                if c == "[":
                    in_cls = True
                elif c == "]":
                    in_cls = False
                elif c == "/" and not in_cls:
                    out.append(" ")
                    i += 1
                    while i < n and code[i].isalpha():
                        out.append(" ")
                        i += 1
                    break
                out.append(" ")
                i += 1
            prev_word = ""
            prev_ch = ")"
            continue
        out.append(ch)
        if ch.isalnum() or ch in ("_", "$"):
            j = i
            while j < n and (code[j].isalnum() or code[j] in ("_", "$")):
                if j > i:
                    out.append(code[j])
                j += 1
            prev_word = code[i:j]
            prev_ch = prev_word[-1]
            i = j
            continue
        if ch == "\n":
            prev_ch = "\n"
            prev_word = ""
        elif not ch.isspace():
            prev_ch = ch
            prev_word = ""
        i += 1
    return "".join(out)


def extract_palette_keys(lib_js_path: Path | None = None) -> frozenset[str]:
    """Parse `export const C = { ... }` or `new Proxy(_BASE_C, ...)` from `lib.js` with safe defaults."""
    if lib_js_path is None or not lib_js_path.exists():
        return DEFAULT_PALETTE_KEYS
    try:
        raw = lib_js_path.read_text(encoding="utf-8")
        cleaned = re.sub(r"//[^\n]*|/\*[\s\S]*?\*/", "", raw)
        obj_body = ""
        m = re.search(r"export\s+const\s+C\s*=\s*(?:new\s+Proxy\s*\(\s*)?\{([^}]*)\}", cleaned)
        if m:
            obj_body = m.group(1)
        else:
            m_proxy = re.search(
                r"export\s+const\s+C\s*=\s*new\s+Proxy\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*,",
                cleaned,
            )
            if m_proxy:
                ident = re.escape(m_proxy.group(1))
                m_base = re.search(
                    rf"(?:export\s+)?(?:const|let|var)\s+{ident}\s*=\s*\{{([^}}]*)\}}",
                    cleaned,
                )
                if m_base:
                    obj_body = m_base.group(1)
        if not obj_body:
            return DEFAULT_PALETTE_KEYS
        keys = set(re.findall(r"\b([A-Za-z_][A-Za-z0-9_]*)\s*:", obj_body))
        return frozenset(keys) if keys else DEFAULT_PALETTE_KEYS
    except Exception:
        return DEFAULT_PALETTE_KEYS


def lint_shots_code(
    code: str,
    *,
    n_lines: int | None = None,
    valid_colors: Iterable[str] | None = None,
    valid_kit_exports: Iterable[str] | None = None,
    topic: str = "",
    anatomy_scope: str | None = None,
) -> dict[str, list[str]]:
    """Static pre-Chrome validator for undefined C.<color>, invalid scales, bad indices, and addColorStop bugs."""
    errors: list[str] = []
    warnings: list[str] = []
    scrubbed = strip_js_comments_and_strings(code)
    palette = frozenset(valid_colors) if valid_colors is not None else DEFAULT_PALETTE_KEYS

    bad_colors = sorted({
        m.group(1)
        for m in re.finditer(r"(?<![.\w$])C\.([A-Za-z_][A-Za-z0-9_]*)\b", scrubbed)
        if m.group(1) not in palette
    })
    if bad_colors:
        errors.append(f"Undefined palette colors: {', '.join('C.' + c for c in bad_colors)}")

    if re.search(r"addColorStop\([^,]+,\s*(?:undefined|null|NaN|''|\"\")\s*\)", code):
        errors.append("addColorStop() contains undefined/null/NaN/empty color stop")

    if valid_kit_exports is not None:
        valid_kit = frozenset(valid_kit_exports)
        bad_kit = sorted({
            m.group(1)
            for m in re.finditer(r"(?<![.\w$])K\.([A-Za-z_][A-Za-z0-9_]*)\b", scrubbed)
            if m.group(1) not in valid_kit
        })
        if bad_kit:
            errors.append(f"Unknown kit.js exports: {', '.join('K.' + k for k in bad_kit)}")

    # Check literal scales on key K.<fn>(x, y, s, ...) calls using paren-aware arg splitting
    for fn_name, (arg_idx, lo, hi) in SCALE_LIMITS.items():
        pat = re.compile(rf"(?<![.\w$])K\.{fn_name}\s*\(")
        for m in pat.finditer(scrubbed):
            span = _find_call_args_span(scrubbed, m.end() - 1)
            if span is None:
                continue
            args = split_top_level_args(scrubbed[span[0]:span[1]])
            if len(args) <= arg_idx:
                continue
            val_tok = args[arg_idx]
            if re.fullmatch(r"-?\d+(?:\.\d+)?", val_tok):
                val = float(val_tok)
                if val < lo or val > hi:
                    errors.append(f"Invalid scale in K.{fn_name}(..., {val_tok}) (allowed [{lo:g}, {hi:g}])")
            elif val_tok in ("NaN", "Infinity", "-Infinity", "undefined"):
                errors.append(f"Invalid non-finite scale in K.{fn_name}(..., {val_tok})")

    # Check literal K.man({ ... s: <num> ... }) scale values
    for m in re.finditer(r"\bK\.man\s*\(\s*\{([^}]*)\}", scrubbed):
        sm = re.search(r"\bs\s*:\s*(-?\d+(?:\.\d+)?|NaN|Infinity|-Infinity)", m.group(1))
        if not sm:
            continue
        tok = sm.group(1)
        if tok in ("NaN", "Infinity", "-Infinity"):
            errors.append(f"Invalid K.man scale s: {tok}")
        else:
            sv = float(tok)
            if sv <= 0 or sv > 4.0:
                errors.append(f"Invalid K.man scale s: {tok} (allowed (0, 4])")

    # Check literal zoom values on shot objects
    for m in re.finditer(r"\b(zoomFrom|zoomTo|zoom)\s*:\s*(-?\d+(?:\.\d+)?|NaN|Infinity|-Infinity)", scrubbed):
        key, tok = m.group(1), m.group(2)
        if tok in ("NaN", "Infinity", "-Infinity"):
            errors.append(f"Invalid shot {key}: {tok}")
        else:
            zv = float(tok)
            if key in ("zoomFrom", "zoomTo") and (zv <= 0.1 or zv > 3.5):
                errors.append(f"Invalid shot {key}: {tok} (allowed (0.1, 3.5])")
            elif key == "zoom" and (zv < -0.5 or zv > 3.5):
                errors.append(f"Invalid shot {key}: {tok} (allowed [-0.5, 3.5])")

    # Check L / Le / cut / Wd line index bounds
    if n_lines is not None and n_lines > 0:
        for m in re.finditer(r"(?<![.\w$])(L|Le|cut)\(\s*(-?\d+)\s*\)", scrubbed):
            fn, idx = m.group(1), int(m.group(2))
            if idx < 0 or idx >= n_lines:
                errors.append(f"{fn}({idx}) out of bounds for {n_lines} lines (0..{n_lines - 1})")
        for m in re.finditer(r"(?<![.\w$])Wd\(\s*(['\"])([^'\"]+)\1\s*,\s*(-?\d+)", code):
            word_lit, idx = m.group(2), int(m.group(3))
            if idx < 0 or idx >= n_lines:
                errors.append(f"Wd({word_lit!r}, {idx}) out of bounds for {n_lines} lines (0..{n_lines - 1})")

    # Three.js deep-dive render guard: ensure E.render(...) + blit() are invoked and no 2D K.* calls leak in
    is_3d_code = bool(
        re.search(r"\b(?:Props3D|FX3D|SETS|Human|Tony|createTony|makeEngine)\b|buildShots\s*\(\s*E\b", scrubbed)
        or re.search(r"from\s+['\"]three['\"]", code)
    )
    if is_3d_code:
        if not re.search(r"\bE\.render\s*\(", scrubbed):
            errors.append("3D deep-dive shots.js missing E.render(scene, cam, ...) call.")
        if not re.search(r"(?<![.\w$])blit\s*(?:\?\.\s*)?\(", scrubbed):
            errors.append("3D deep-dive shots.js missing blit() call (causes blank canvas output).")
        bad_2d_k = sorted({
            m.group(1)
            for m in re.finditer(r"(?<![.\w$])K\.([A-Za-z_][A-Za-z0-9_]*)\s*\(", scrubbed)
        })
        if bad_2d_k:
            errors.append(
                f"3D deep-dive shots.js contains accidental 2D K.* call(s): {', '.join('K.' + k for k in bad_2d_k)} (use Props3D/FX3D/SETS/K2D instead)."
            )
        scope = anatomy_scope or (_classify_anatomy_scope(topic) if topic.strip() else "")
        if scope in ("eye", "ear", "brain"):
            if re.search(r"\bSETS\.insides\s*\(|\bsetBodyMaterial\s*\([^)]*xrayMaterial", scrubbed):
                hint = (
                    "Props3D.eyeRetinaRig"
                    if scope == "eye"
                    else ("Props3D.brainNeuralRig" if scope == "brain" else "custom 3D ear anatomy")
                )
                errors.append(
                    f"Non-torso anatomy topic (scope={scope!r}) uses torso skeleton SETS.insides()/xrayMaterial; use {hint} instead."
                )
        elif scope == "none" and (anatomy_scope == "none" or topic.strip()):
            if re.search(r"\bSETS\.(?:insides|xrayStage|vessel)\s*\(|\bsetBodyMaterial\s*\([^)]*xrayMaterial", scrubbed):
                errors.append(f"Non-anatomy topic {topic!r} uses anatomy/X-ray rig (SETS.insides/xrayStage/vessel).")

    return {"errors": errors, "warnings": warnings}


_PRIMARY_TORSO_ORGANS = frozenset({
    "heart", "lung", "lungs", "stomach", "gut", "intestine", "liver", "kidney",
    "esophagus", "skeleton", "rib", "ribs", "ribcage", "pelvis", "spine", "collarbone", "clavicle",
})
_TORSO_SCOPE_WORDS = _PRIMARY_TORSO_ORGANS | frozenset({
    "torso", "chest", "digest", "digestion", "throat", "muscle", "breathe", "breath", "hypothermia", "vagus",
    "cardiovascular", "circulation", "embolism",
})
_EYE_SCOPE_WORDS = frozenset({
    "eye", "eyes", "retina", "retinal", "cornea", "pupil", "iris", "entoptic",
    "macula", "eyeball", "photoreceptor", "sclera", "optic", "vision",
})
_EAR_SCOPE_WORDS = frozenset({
    "ear", "ears", "eardrum", "cochlea", "tinnitus", "tympanic", "auditory",
})
_BRAIN_SCOPE_WORDS = frozenset({
    "brain", "neuron", "neurons", "synapse", "synapses", "skull", "memory", "sleep", "dream", "concussion",
})


def _is_anatomy_topic(text: str) -> bool:
    scrubbed = _NON_BIO_COMPOUND_RE.sub(" ", text.lower())
    tokens = set(re.findall(r"[a-z0-9-]+", scrubbed))
    if tokens & STRONG_ANATOMY_KEYWORDS:
        return True
    weak_hits = tokens & AMBIGUOUS_ANATOMY_KEYWORDS
    if not weak_hits:
        return False
    if re.search(r"\b(?:your|our|human)\s+(?:body|skin|eye|eyes|ear|ears|vision|heart|nerve|bone|spine|pulse|breath)\b", scrubbed):
        return True
    tech_hits = tokens & _NON_BIO_TECH_KEYWORDS
    if tech_hits and len(weak_hits) <= len(tech_hits):
        return False
    return len(weak_hits) >= 2 or not tech_hits


def _classify_anatomy_scope(text: str) -> str:
    """Classify anatomical focus into 'torso' | 'eye' | 'ear' | 'brain' | 'none'."""
    if not _is_anatomy_topic(text):
        return "none"
    scrubbed = _NON_BIO_COMPOUND_RE.sub(" ", text.lower())
    tokens = set(re.findall(r"[a-z0-9-]+", scrubbed))
    torso_hits = len(tokens & _TORSO_SCOPE_WORDS)
    eye_hits = len(tokens & _EYE_SCOPE_WORDS)
    ear_hits = len(tokens & _EAR_SCOPE_WORDS)
    brain_hits = len(tokens & _BRAIN_SCOPE_WORDS)
    best_local = max(eye_hits, ear_hits, brain_hits)
    if best_local > 0 and torso_hits <= best_local and not (tokens & _PRIMARY_TORSO_ORGANS):
        if eye_hits == best_local:
            return "eye"
        if ear_hits == best_local:
            return "ear"
        return "brain"
    return "torso"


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
    expected_lines: int | None = None,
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
    board = [s for s in board if isinstance(s, dict)]
    if not board:
        return {
            "score": 5.0,
            "verdict": "fail",
            "dimensions": {},
            "violations": ["Storyboard contains no valid shot objects."],
            "suggestions": ["Generate one shot per narration line with distinct environments and hero props."],
        }

    n = len(board)
    violations: list[str] = []
    suggestions: list[str] = []
    anatomy_scope = _classify_anatomy_scope(f"{topic} {script_text}")
    anatomy = anatomy_scope != "none"
    known_assets = {_norm_asset(x) for x in (*available_sprites, *curated_assets)}

    # 1. Repetition (consecutive environments, non-adjacent stage/rig repeats, uniform transitions)
    envs = [str(s.get("environment") or "").strip() for s in board]
    env_keys = [e.lower().removeprefix("sets.").removesuffix("()").strip() for e in envs]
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

    non_adj_dups: list[str] = []
    if n >= 4:
        fixed_stage_sids: dict[str, list[str]] = {}
        env_rig_first: dict[tuple[str, tuple[str, ...]], str] = {}
        for i, s in enumerate(board):
            sid = f"S{i + 1:02d}"
            ek = env_keys[i]
            if ek in ("tonylab", "xraystage", "spacestage", "physicslab", "oceanabyss", "vessel"):
                fixed_stage_sids.setdefault(ek, []).append(sid)
            asset_sig = tuple(sorted(str(a).strip().lower() for a in (s.get("sprites_or_assets") or []) if str(a).strip()))
            if ek and asset_sig:
                pair = (ek, asset_sig)
                if pair in env_rig_first:
                    non_adj_dups.append(f"{sid} repeats ({envs[i]}, {list(asset_sig)}) from {env_rig_first[pair]}")
                else:
                    env_rig_first[pair] = sid
        for ek, sids in fixed_stage_sids.items():
            if len(sids) > 1:
                non_adj_dups.append(f"Fixed stage {ek!r} repeats across {', '.join(sids)} — diversify with SETS.studioStage themes & distinct rigs.")

    transitions = [str(s.get("transition") or "").strip().lower() for s in board if str(s.get("transition") or "").strip()]
    non_cut_trans = [tr for tr in transitions if tr != "cut"]
    uniform_trans = n >= 4 and len(transitions) >= 4 and len(non_cut_trans) >= 3 and len(set(non_cut_trans)) <= 1

    rep_score = 0.0
    if consec_env:
        rep_score += min(3.0, len(consec_env) * 1.2)
        violations.extend(consec_env[:4])
        suggestions.append("Alternate environments on consecutive shots (e.g. tonyLab -> studioStage -> physicsLab -> xrayStage).")
    if non_adj_dups:
        rep_score += min(2.5, len(non_adj_dups) * 1.2)
        violations.extend(non_adj_dups[:4])
        suggestions.append("Give every shot a unique 3D set/theme and hero rig; use SETS.studioStage with varied themes instead of repeating stages.")
    if uniform_trans:
        rep_score += 1.0
        violations.append(f"Transitions repeat uniformly ({non_cut_trans[0]!r}); mix whip, zoomThrough, xrayScan, and irisWipe.")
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
                # Allow compound descriptions or kit / 3D engine functions
                if a.startswith(("K.", "SETS.", "Props3D.", "FX3D.", "PBR.", "K2D.")):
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

    # 5. Domain compliance (no X-ray skeleton on non-anatomy or mismatched-organ topics)
    dom_issues: list[str] = []
    torso_organs = {"stomach", "heart", "lungs", "digestive"}
    for i, s in enumerate(board):
        sid = f"S{i + 1:02d}"
        tony = str(s.get("tony") or "").lower()
        organ = str(s.get("organ") or "none").lower()
        env = str(s.get("environment") or "").lower()
        env_key = env.removeprefix("sets.").removesuffix("()").strip()
        assets_str = " ".join(str(x).lower() for x in (s.get("sprites_or_assets") or []))
        if not anatomy and (tony == "xray" or (organ and organ != "none") or env_key in ("insidestomach", "xraystage", "vessel")):
            dom_issues.append(f"{sid}: anatomy/X-ray element used on non-anatomy topic {topic!r}.")
        elif anatomy_scope in ("eye", "ear", "brain"):
            if organ in torso_organs or "sets.insides" in assets_str:
                dom_issues.append(
                    f"{sid}: torso organ/skeleton ({organ or 'SETS.insides'}) mismatched on {anatomy_scope} topic {topic!r}."
                )
            elif anatomy_scope in ("eye", "ear") and tony == "xray":
                dom_issues.append(
                    f"{sid}: tony='xray' torso X-ray mismatched on {anatomy_scope} topic {topic!r}; use focal {anatomy_scope} 3D anatomy."
                )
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

    # 7. Macro-shot line coverage check when `lines: [start, end]` ranges are used
    if expected_lines and expected_lines > 0 and any(isinstance(s, dict) and isinstance(s.get("lines"), list) for s in board):
        covered: set[int] = set()
        for i, s in enumerate(board):
            if not isinstance(s, dict):
                continue
            lr = s.get("lines")
            if isinstance(lr, list) and len(lr) == 2:
                try:
                    a, b = int(lr[0]), int(lr[1])
                    if a < 0 or b >= expected_lines or a > b:
                        pill_issues.append(f"S{i + 1:02d}: invalid lines range {lr} (expected 0..{expected_lines - 1})")
                    else:
                        covered.update(range(a, b + 1))
                except Exception:
                    pill_issues.append(f"S{i + 1:02d}: non-integer lines range {lr}")
            elif s.get("line") is not None:
                try:
                    li = int(s["line"])
                    if 0 <= li < expected_lines:
                        covered.add(li)
                    else:
                        pill_issues.append(f"S{i + 1:02d}: line index {li} out of range 0..{expected_lines - 1}")
                except Exception:
                    pill_issues.append(f"S{i + 1:02d}: non-integer line index {s.get('line')!r}")
        missing_lines = [li for li in range(expected_lines) if li not in covered]
        if missing_lines:
            pill_issues.append(f"Macro storyboard leaves narration lines uncovered: {missing_lines}")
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
    topic: str = "",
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

    try:
        lines_doc = json.loads(lines_path.read_text(encoding="utf-8-sig"))
    except Exception as exc:
        errors.append(f"Invalid data/lines.json: {exc}")
        return {"valid": False, "errors": errors, "warnings": warnings, "info": info}
    lines = lines_doc.get("lines") or []
    if not lines:
        errors.append("data/lines.json has no lines")
        return {"valid": False, "errors": errors, "warnings": warnings, "info": info}

    # Check monotonic line timings and overlaps
    prev_end = 0.0
    max_line_end = 0.0
    def _line_span(ln: dict[str, Any]) -> tuple[float, float]:
        s_val = ln["s"] if ln.get("s") is not None else ln.get("start", 0.0)
        e_val = ln["e"] if ln.get("e") is not None else ln.get("end", 0.0)
        return float(s_val), float(e_val)

    for idx, ln in enumerate(lines):
        s, e = _line_span(ln)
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
        try:
            words = json.loads(words_path.read_text(encoding="utf-8-sig"))
            for w in words:
                li = int(w.get("line", -1))
                nw = re.sub(r"[^a-z0-9']+", "", str(w.get("w", "")).lower())
                if nw:
                    words_by_line.setdefault(li, []).append(nw)
        except Exception as exc:
            errors.append(f"Invalid data/words.json: {exc}")
    else:
        warnings.append("Missing data/words.json")

    # Check cues/duration sync (clean-room pacing alignment)
    if cues_path.exists():
        try:
            cues_doc = json.loads(cues_path.read_text(encoding="utf-8-sig"))
        except Exception as exc:
            errors.append(f"Invalid data/cues.json: {exc}")
            cues_doc = None
    else:
        warnings.append("Missing data/cues.json")
        cues_doc = None
    if isinstance(cues_doc, dict):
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
            ls, le = _line_span(ln)
            if le - ls > 5.2:
                has_mid_cue = any(ls + 0.4 <= float(c.get("t", -1.0)) <= le - 0.3 for c in cues)
                if not has_mid_cue:
                    warnings.append(f"L{idx} lasts {le - ls:.1f}s with no mid-line pacing cue.")

    # Check K.sprite references resolve to real raster sprites, media, or curated SVGs
    if shots_path.exists():
        code = shots_path.read_text(encoding="utf-8")
        known_assets = {_norm_asset(x) for x in curated_assets}
        for d in (proj / "data" / "props", proj / "data" / "media", *extra_props_dirs):
            known_assets |= _load_manifest_keys(Path(d))

        referenced_sprites = sorted(set(
            re.findall(r"K\.sprite\(\s*['\"]([^'\"]+)['\"]", code)
            + re.findall(r"Props3D\.billboardProp\(\s*['\"]([^'\"]+)['\"]", code)
        ))
        missing_sprites = [s for s in referenced_sprites if _norm_asset(s) not in known_assets]
        if missing_sprites:
            warnings.append(f"Sprite/3D billboard references not found in sprite bank/curated vectors: {missing_sprites}")

        referenced_media = sorted(set(
            re.findall(r"(?:K|K2D)\.(?:mediaCard|circleInset)\(\s*['\"]([^'\"]+)['\"]", code)
            + re.findall(r"Props3D\.backdropPlate\(\s*['\"]([^'\"]+)['\"]", code)
        ))
        media_keys = _load_manifest_keys(proj / "data" / "media")
        media_keys |= _load_manifest_keys(proj / "data" / "props")
        for d in (proj / "data" / "media",):
            if d.exists():
                for ext in ("*.jpg", "*.jpeg", "*.webp", "*.png"):
                    for p in d.glob(ext):
                        media_keys.add(_norm_asset(p.stem))
        missing_media = [m for m in referenced_media if _norm_asset(m) not in media_keys]
        if missing_media:
            warnings.append(f"Media card/plate references not found in data/media or props: {missing_media}")

        # Verify Wd('word', lineIdx) references
        n_lines = len(lines)
        for m in re.finditer(r"Wd\(\s*(['\"])([^'\"]+)\1\s*,\s*(-?\d+)", code):
            word_lit, line_idx = m.group(2), int(m.group(3))
            if line_idx < 0 or line_idx >= n_lines:
                continue  # Reported cleanly by lint_shots_code below
            nw = re.sub(r"[^a-z0-9']+", "", word_lit.lower())
            lw_list = words_by_line.get(line_idx) or []
            if lw_list and nw and not any(lw.startswith(nw) or nw in lw for lw in lw_list):
                warnings.append(f"Wd({word_lit!r}, {line_idx}) not found in line words")

        # Static pre-Chrome checks for undefined C.<color>, bad scales, and bad L/Le/cut/Wd indices
        valid_colors = extract_palette_keys(proj / "src" / "core" / "lib.js")
        topic_blob = (topic + " " + " ".join(str(ln.get("text") or "") for ln in lines)).strip()
        code_lint = lint_shots_code(code, n_lines=n_lines, valid_colors=valid_colors, topic=topic_blob)
        errors.extend(code_lint["errors"])
        warnings.extend(code_lint["warnings"])

    # Validate optional declarative overlays.json
    overlays_path = proj / "data" / "overlays.json"
    if overlays_path.exists():
        try:
            ov_doc = json.loads(overlays_path.read_text(encoding="utf-8-sig"))
            ov_list = ov_doc.get("overlays") if isinstance(ov_doc, dict) else []
            valid_types = {"arrow", "x", "question", "pin", "label", "title", "circle", "card"}
            cap_limit = 785 if aspect == "16x9" else 1210
            known_all = {_norm_asset(x) for x in curated_assets}
            for d in (proj / "data" / "props", proj / "data" / "media", *extra_props_dirs):
                known_all |= _load_manifest_keys(Path(d))
            for idx, ov in enumerate(ov_list or []):
                otype = str(ov.get("type") or "")
                if otype not in valid_types:
                    errors.append(f"overlays[{idx}]: unknown type {otype!r}")
                at = ov.get("at")
                if isinstance(at, dict) and at.get("line") is not None:
                    li = int(at["line"])
                    if li < 0 or li >= len(lines):
                        errors.append(f"overlays[{idx}]: line {li} out of range 0..{len(lines) - 1}")
                oy = ov.get("y")
                if oy is not None and not ov.get("allowCaptionBand") and float(oy) > cap_limit:
                    warnings.append(f"overlays[{idx}] ({otype}): y={oy} collides with caption band (>{cap_limit})")
                if otype in ("card", "circle") and ov.get("img"):
                    if _norm_asset(ov["img"]) not in known_all:
                        warnings.append(f"overlays[{idx}] ({otype}): image {ov['img']!r} not in media/props/curated assets")
            info.append(f"overlays={len(ov_list or [])}")
        except Exception as exc:
            errors.append(f"Invalid data/overlays.json: {exc}")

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

    try:
        img = np.array(Image.open(sheet_path).convert("RGB"))
    except Exception as exc:
        return {
            "passed": False,
            "flagged_shots": [],
            "issues": [f"Corrupt or unreadable contact sheet {sheet_path}: {exc}"],
            "metrics": {},
        }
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
    seen_thumbs: list[tuple[str, np.ndarray]] = []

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
        if body.size == 0 or body.shape[0] < 4 or body.shape[1] < 4:
            continue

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

        if (black_pct > 92.0 and edge_dens < 0.015) or (mean_luma < 14.0 and edge_dens < 0.015):
            flagged.add(sid)
            issues.append(f"{sid}: blank/black frame detected (black={black_pct:.0f}%, luma={mean_luma:.1f}, edges={edge_dens:.3f}).")
        elif std_luma < 8.0 and edge_dens < 0.012:
            flagged.add(sid)
            issues.append(f"{sid}: flat/empty single-color frame (std={std_luma:.1f}, edges={edge_dens:.3f}).")
        elif is_wide and stage_edge < 0.008 and mean_luma < 80.0:
            flagged.add(sid)
            issues.append(f"{sid}: empty widescreen stage area (right 2/3 edge density={stage_edge:.4f} — add illustrated prop/diagram).")

        # Center foreground camera-clipping obstruction check (e.g. unscaled sphere/box blocking camera)
        cy0, cy1 = int(body.shape[0] * 0.25), int(body.shape[0] * 0.75)
        cx0, cx1 = int(body.shape[1] * 0.28), int(body.shape[1] * 0.72)
        center_patch = body[cy0:cy1, cx0:cx1]
        if center_patch.size > 64 and sid not in flagged:
            c_mean = float(center_patch.mean())
            c_std = float(center_patch.std())
            c_edge = _tile_edge_density(center_patch)
            if c_mean > 135.0 and c_std < 8.0 and c_edge < 0.012:
                flagged.add(sid)
                issues.append(
                    f"{sid}: bright featureless center foreground obstruction (luma={c_mean:.0f}, std={c_std:.1f} — scale down or wrap with Props3D.fitHero)."
                )

        # Consecutive + non-adjacent duplicate tile checks via downsampled grayscale L1 difference
        small = np.array(Image.fromarray(body.astype(np.uint8)).resize((48, 27))).astype(np.float32)
        if prev_thumb is not None:
            diff = float(np.abs(small - prev_thumb).mean())
            if diff < 3.0:
                flagged.add(sid)
                issues.append(f"{sid}: nearly identical frame to S{idx:02d} (L1 diff={diff:.1f}).")
        for prior_sid, prior_arr in seen_thumbs[:-1]:
            diff_prior = float(np.abs(small - prior_arr).mean())
            if diff_prior < 3.0:
                flagged.add(sid)
                issues.append(f"{sid}: repeats nearly identical frame from {prior_sid} (L1 diff={diff_prior:.1f}).")
                break
        seen_thumbs.append((sid, small))
        prev_thumb = small

    # Extra code-level check: Tony-only shot missing props in shots_code (2D K.man or 3D Tony/Human)
    if shots_code:
        shot_matches = list(re.finditer(r"id:\s*['\"](S\d+)['\"]", shots_code))
        prop_re = re.compile(
            r"(?<![.\w$])K\.(?:sprite|asset|planet|satellite|circuitBoard|explosion|bowlingBall|"
            r"dna|atom|thermometer|brain|heart|stomach|lungs|earth|loupe|compareCard|"
            r"barChart|barCompare|explodedLayers|gauge|calendar|stopwatch|dotGrid|"
            r"progressRing|timelinePill|mediaCard|circleInset|gum|bolt|flame|drop|"
            r"warning|redX|listX|arrow|arrow3d|pin3d|label3d)\s*\("
        )
        tony3d_re = re.compile(r"\b(?:createTony|new\s+(?:Tony|Human))\s*\(")
        rig3d_re = re.compile(
            r"\b(?:Props3D\.\w+|FX3D\.\w+|"
            r"SETS\.(?:xrayStage|spaceStage|physicsLab|oceanAbyss|vessel|insides|studioStage)|"
            r"(?:billboardProp|planetOrb|blackHoleCore|turbineCutaway|dnaHelix|lightningArc|scannerRig)\s*\()"
        )
        for i, m in enumerate(shot_matches):
            sid = m.group(1)
            start = m.start()
            end = shot_matches[i + 1].start() if i + 1 < len(shot_matches) else len(shots_code)
            block = strip_js_comments_and_strings(shots_code[start:end])
            has_man = bool(re.search(r"(?<![.\w$])K\.man\s*\(", block))
            has_prop = bool(prop_re.search(block))
            has_3d_tony = bool(tony3d_re.search(block))
            has_3d_rig = bool(rig3d_re.search(block))
            if has_man and not has_prop:
                flagged.add(sid)
                issues.append(f"{sid}: Tony-only shot (K.man with zero props/diagrams).")
            elif has_3d_tony and not has_3d_rig:
                flagged.add(sid)
                issues.append(f"{sid}: 3D Tony-only shot (createTony/Tony/Human with zero 3D props/hero sets).")

    return {
        "passed": len(issues) == 0,
        "flagged_shots": sorted(flagged),
        "issues": issues,
        "metrics": tile_metrics,
    }
