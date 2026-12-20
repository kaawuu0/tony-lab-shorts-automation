"""Clean-room brand style playbook bridge for The Tony Lab.

Loads `styles/tony-lab.yaml` and emits:
  - CSS custom properties (`:root { ... }`) for HTML/GSAP bumpers & local UI tools
  - Flat JSON theme tokens (`tools/theme_tokens.json`) for `bumper_render.mjs` & `thumb_render.mjs`
  - Human/agent-readable `DESIGN.md`
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_PLAYBOOK = ROOT / "styles" / "tony-lab.yaml"


def load_playbook(path: Path = DEFAULT_PLAYBOOK) -> dict[str, Any]:
    return yaml.safe_load(path.read_text(encoding="utf-8")) or {}


def extract_theme_tokens(playbook: dict[str, Any]) -> dict[str, Any]:
    vl = playbook.get("visual_language") or {}
    pal = vl.get("color_palette") or {}
    typo = playbook.get("typography") or {}
    mot = playbook.get("motion") or {}
    ident = playbook.get("identity") or {}
    return {
        "id": ident.get("id", "tony-lab"),
        "name": ident.get("name", "The Tony Lab"),
        "bgDark": pal.get("bg_dark", "#09111F"),
        "bgMid": pal.get("bg_mid", "#10213A"),
        "bgPanel": pal.get("bg_panel", "#15253B"),
        "surface": pal.get("surface", "#121E30"),
        "surfaceActive": pal.get("surface_active", "#1D324D"),
        "borderMuted": pal.get("border_muted", "#26384F"),
        "cyan": pal.get("primary", "#4FD1E8"),
        "gold": pal.get("accent", "#FFD43B"),
        "danger": pal.get("danger", "#FF5D6C"),
        "text": pal.get("text", "#FFFFFF"),
        "textSoft": pal.get("text_soft", "#A8DFEA"),
        "muted": pal.get("muted", "#96ACC5"),
        "ink": pal.get("ink", "#0E1A2B"),
        "fontHeading": (typo.get("headings") or {}).get("font", "Inter"),
        "fontBody": (typo.get("body") or {}).get("font", "Inter"),
        "springStiffness": float(mot.get("spring_stiffness", 220)),
        "springDamping": float(mot.get("spring_damping", 16)),
        "bumperDuration": float(mot.get("bumper_duration_sec", 1.4)),
    }


def to_css_vars(playbook: dict[str, Any]) -> dict[str, str]:
    t = extract_theme_tokens(playbook)
    return {
        "--tl-bg-dark": t["bgDark"],
        "--tl-bg-mid": t["bgMid"],
        "--tl-bg-panel": t["bgPanel"],
        "--tl-surface": t["surface"],
        "--tl-surface-active": t["surfaceActive"],
        "--tl-border-muted": t["borderMuted"],
        "--tl-cyan": t["cyan"],
        "--tl-gold": t["gold"],
        "--tl-danger": t["danger"],
        "--tl-text": t["text"],
        "--tl-text-soft": t["textSoft"],
        "--tl-muted": t["muted"],
        "--tl-ink": t["ink"],
        "--tl-font-heading": t["fontHeading"],
        "--tl-font-body": t["fontBody"],
    }


def render_design_md(playbook: dict[str, Any]) -> str:
    ident = playbook.get("identity") or {}
    tp = playbook.get("taste_profile") or {}
    css = to_css_vars(playbook)
    lines = [
        f"# {ident.get('name', 'The Tony Lab')} — Design System",
        "",
        f"> {tp.get('design_read', '')}",
        "",
        f"- **Pace:** `{ident.get('pace', 'rapid')}`",
        f"- **Visual variance:** `{tp.get('visual_variance', 7)}/10`",
        f"- **Motion intensity:** `{tp.get('motion_intensity', 8)}/10`",
        f"- **Information density:** `{tp.get('information_density', 5)}/10`",
        "",
        "## CSS Tokens (`:root`)",
        "```css",
        ":root {",
        *[f"  {k}: {v};" for k, v in css.items()],
        "}",
        "```",
        "",
        "## Anti-Patterns",
        *[f"- {a}" for a in (tp.get("anti_patterns") or [])],
        "",
    ]
    return "\n".join(lines)


def export_theme_bundle(
    playbook_path: Path = DEFAULT_PLAYBOOK,
    out_json: Path = ROOT / "tools" / "theme_tokens.json",
    out_css: Path | None = None,
    out_md: Path | None = None,
) -> dict[str, Any]:
    pb = load_playbook(playbook_path)
    tokens = extract_theme_tokens(pb)
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(tokens, indent=2) + "\n", encoding="utf-8")
    if out_css:
        css = to_css_vars(pb)
        body = ":root {\n" + "\n".join(f"  {k}: {v};" for k, v in css.items()) + "\n}\n"
        out_css.parent.mkdir(parents=True, exist_ok=True)
        out_css.write_text(body, encoding="utf-8")
    if out_md:
        out_md.parent.mkdir(parents=True, exist_ok=True)
        out_md.write_text(render_design_md(pb), encoding="utf-8")
    return tokens


def main() -> None:
    ap = argparse.ArgumentParser(description="Export styles/tony-lab.yaml tokens to JSON/CSS/DESIGN.md")
    ap.add_argument("--playbook", type=Path, default=DEFAULT_PLAYBOOK)
    ap.add_argument("--out-json", type=Path, default=ROOT / "tools" / "theme_tokens.json")
    ap.add_argument("--out-css", type=Path, default=ROOT / "tools" / "theme_tokens.css")
    ap.add_argument("--out-md", type=Path, default=ROOT / "styles" / "DESIGN.md")
    args = ap.parse_args()
    tokens = export_theme_bundle(args.playbook, args.out_json, args.out_css, args.out_md)
    print(f"[style-bridge] exported {len(tokens)} tokens -> {args.out_json}, {args.out_css}, {args.out_md}")


if __name__ == "__main__":
    main()
