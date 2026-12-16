"""Studio Prop Bank Auditor, Repair Queue, Topic-Gap Miner, and Kaggle Quota Manager."""
from __future__ import annotations

import argparse
import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from kaggle_client import ROOT, REPO_PROPS_DIR, merge_props_into, run_prop_batch

MANIFEST_PATH = REPO_PROPS_DIR / "manifest.json"
QUOTA_LEDGER_PATH = REPO_PROPS_DIR / "quota_ledger.json"
HISTORY_PATH = ROOT / "data" / "history.json"

CURATED_GAP_POOL: list[dict[str, Any]] = [
    {"name": "prehistoric_scorpion", "subject": "giant fossil armored prehistoric scorpion with pincers and stinger tail", "cutout": True},
    {"name": "giant_prototaxites_fungi", "subject": "towering prehistoric spiral spire fungus mushroom monolith", "cutout": True},
    {"name": "hydrothermal_vent", "subject": "deep ocean rocky hydrothermal chimney erupting glowing cyan and orange plumes", "cutout": True},
    {"name": "neutron_star_pulsar", "subject": "bright spinning cyan neutron star orb firing twin magnetic polar beams", "cutout": True},
    {"name": "mri_brain_cutaway", "subject": "clean cross-section human brain glowing cyan neural pathways", "cutout": True},
    {"name": "volcanic_magma_chamber", "subject": "isometric volcano cross-section showing glowing orange magma reservoir", "cutout": True},
    {"name": "glacier_subglacial_stream", "subject": "isometric layered blue glacier ice block over dark meltwater river channel", "cutout": True},
    {"name": "seismic_wave_globe", "subject": "cutaway earth planet sphere showing glowing seismic core shockwave rings", "cutout": True},
    {"name": "coral_reef_ecosystem", "subject": "vibrant colorful cel-shaded coral reef cluster with glowing teal polyps", "cutout": True},
    {"name": "tardigrade_waterbear", "subject": "cute microscopic armored eight-legged tardigrade water bear side view", "cutout": True},
    {"name": "asteroid_impact_crater", "subject": "glowing molten meteor asteroid striking rocky surface crater", "cutout": True},
    {"name": "aurora_magnetosphere", "subject": "planet earth shielded by glowing green and cyan magnetic field ribbons", "cutout": True},
]

DEFAULT_ALIASES: dict[str, str] = {
    "black_hole": "black_hole_accretion",
    "anglerfish": "deep_sea_angler",
    "hydraulic_press": "hydraulic_anvil_press",
    "space_shuttle": "space_shuttle_orbit",
    "earth_crust": "tectonic_crust_slice",
    "plate_tectonics": "tectonic_crust_slice",
    "neuron": "human_neuron_synapse",
    "krill": "marine_krill_cluster",
    "solar_flare": "solar_flare_corona",
    "fusion_core": "nuclear_fusion_core",
    "submarine": "submarine_bathysphere",
    "lightning": "lightning_supercell",
    "prism": "crystal_prism_beam",
    "dna": "dna_double_helix",
    "magnet": "magnet_field_lines",
    "scorpion": "prehistoric_scorpion",
    "fungi_spire": "giant_prototaxites_fungi",
}

PROP_SUBJECT_HINTS: dict[str, str] = {
    "black_hole_accretion": "compact small black sphere black hole orb with bright golden-orange swirling accretion ring floating centered",
    "deep_sea_angler": "bioluminescent teal deep sea anglerfish with glowing cyan lure",
    "hydraulic_anvil_press": "compact steel hydraulic press machine crushing small glowing blue diamond on platform",
    "space_shuttle_orbit": "single compact white space shuttle rocket ship tilted upward with cyan flame",
    "tectonic_crust_slice": "isometric cutaway rock block showing tectonic plates over glowing orange magma",
    "human_neuron_synapse": "compact single glowing cyan and gold brain neuron cell fitting completely inside frame",
    "marine_krill_cluster": "one single isolated bright orange krill shrimp creature centered",
    "solar_flare_corona": "single compact glowing golden yellow sun orb with small bright orange flame arcs",
    "nuclear_fusion_core": "glowing cyan toroidal plasma fusion reactor core ring",
    "submarine_bathysphere": "single compact yellow deep sea research submarine vessel with cyan viewport",
    "lightning_supercell": "dark storm cloud unleashing jagged golden lightning bolt",
    "crystal_prism_beam": "clean glass geometric triangular prism splitting light into vibrant rainbow stripe",
    "dna_double_helix": "compact twisted cyan gold DNA double helix molecule icon isolated cleanly",
    "magnet_field_lines": "red and silver horseshoe magnet attracting tiny glowing blue sparks isolated",
}


def measure_prop(png_path: Path) -> dict[str, Any]:
    """Compute alpha cutout health metrics for an existing PNG sprite."""
    arr = np.array(Image.open(png_path).convert("RGBA"))
    a = arr[:, :, 3]
    rgb = arr[:, :, :3].astype(np.int16)
    trans_pct = round(float((a < 16).mean() * 100.0), 1)
    sat = rgb.max(axis=2) - rgb.min(axis=2)
    lum = rgb.mean(axis=2)
    gray_op = round(float(((a >= 200) & (sat <= 32) & (lum >= 50) & (lum <= 235)).mean() * 100.0), 1)
    border = np.concatenate([a[:4, :].ravel(), a[-4:, :].ravel(), a[:, :4].ravel(), a[:, -4:].ravel()])
    border_op = round(float((border >= 200).mean() * 100.0), 1)
    clean = trans_pct >= 14.0 and border_op <= 5.0 and gray_op <= 48.0
    return {
        "trans_pct": trans_pct,
        "border_opaque_pct": border_op,
        "opaque_gray_pct": gray_op,
        "status": "clean" if clean else "dirty",
    }


def _load_manifest() -> dict[str, Any]:
    if MANIFEST_PATH.exists():
        doc = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        if "props" in doc:
            return doc
        return {"schema_version": 2, "props": doc, "aliases": {}, "quality": {}}
    return {"schema_version": 2, "props": {}, "aliases": {}, "quality": {}}


def audit_prop_bank() -> dict[str, Any]:
    """Audit all PNG props in assets/props/ and upgrade manifest.json to schema v2."""
    doc = _load_manifest()
    props: dict[str, str] = dict(doc.get("props") or {})
    aliases: dict[str, str] = {**DEFAULT_ALIASES, **(doc.get("aliases") or {})}
    quality: dict[str, Any] = {}

    for key, rel in sorted(props.items()):
        p = REPO_PROPS_DIR / Path(str(rel)).name
        if p.exists():
            quality[key] = measure_prop(p)
        else:
            quality[key] = {"trans_pct": 0.0, "border_opaque_pct": 100.0, "opaque_gray_pct": 0.0, "status": "missing"}

    # Clean aliases pointing to keys in props
    aliases = {k: v for k, v in sorted(aliases.items()) if v in props or any(g["name"] == v for g in CURATED_GAP_POOL)}
    updated = {"schema_version": 2, "props": props, "aliases": aliases, "quality": quality}
    MANIFEST_PATH.write_text(json.dumps(updated, indent=2) + "\n", encoding="utf-8")
    return updated


def load_quota_ledger() -> dict[str, Any]:
    iso_week = datetime.now(timezone.utc).strftime("%G-W%V")
    default = {"iso_week": iso_week, "gpu_minutes_used": 0.0, "weekly_budget_minutes": 120.0, "runs": []}
    if not QUOTA_LEDGER_PATH.exists():
        return default
    try:
        doc = json.loads(QUOTA_LEDGER_PATH.read_text(encoding="utf-8"))
        if doc.get("iso_week") != iso_week:
            return default
        return doc
    except Exception:
        return default


def save_quota_ledger(ledger: dict[str, Any]) -> None:
    REPO_PROPS_DIR.mkdir(parents=True, exist_ok=True)
    QUOTA_LEDGER_PATH.write_text(json.dumps(ledger, indent=2) + "\n", encoding="utf-8")


def plan_next_batch(max_props: int = 12) -> list[dict[str, Any]]:
    """Build prioritized queue: dirty/missing existing props first, then missing gap props."""
    doc = audit_prop_bank()
    props = doc["props"]
    quality = doc["quality"]
    queue: list[dict[str, Any]] = []

    for key, qa in quality.items():
        if qa.get("status") != "clean":
            subj = PROP_SUBJECT_HINTS.get(key, f"isolated cel-shaded {key.replace('_', ' ')}")
            queue.append({"name": key, "subject": subj, "cutout": True, "reason": f"repair:{qa.get('status')}"})

    for item in CURATED_GAP_POOL:
        if len(queue) >= max_props:
            break
        if item["name"] not in props:
            queue.append({**item, "reason": "gap_pool"})

    return queue[:max_props]


def main() -> None:
    ap = argparse.ArgumentParser(description="Studio Prop Bank auditor & Kaggle repair/gap manager")
    ap.add_argument("--audit-only", action="store_true")
    ap.add_argument("--plan-batch", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--run", action="store_true")
    ap.add_argument("--max-props", type=int, default=12)
    args = ap.parse_args()

    doc = audit_prop_bank()
    dirty = [k for k, v in doc["quality"].items() if v.get("status") != "clean"]
    clean = [k for k, v in doc["quality"].items() if v.get("status") == "clean"]
    print(f"[prop-bank] clean={len(clean)} dirty={len(dirty)} ({dirty})", flush=True)

    if args.audit_only:
        print(json.dumps(doc["quality"], indent=2))
        return

    raw_env = os.environ.get("KAGGLE_PROMPTS_JSON", "").strip()
    batch = json.loads(raw_env) if raw_env else plan_next_batch(max_props=args.max_props)
    if args.plan_batch or args.dry_run or not args.run:
        print(json.dumps({"planned": batch}, indent=2))
        return

    if not batch:
        print("[prop-bank] All props clean & gap pool covered; skipping Kaggle GPU run.", flush=True)
        return

    ledger = load_quota_ledger()
    budget = float(ledger.get("weekly_budget_minutes", 120.0))
    used = float(ledger.get("gpu_minutes_used", 0.0))
    if used >= budget:
        print(f"[prop-bank] Weekly GPU budget reached ({used:.1f}/{budget:.1f} min); skipping.", flush=True)
        return

    t0 = time.time()
    added = run_prop_batch(batch, target_dir=REPO_PROPS_DIR)
    elapsed_min = round((time.time() - t0) / 60.0, 2)
    ledger["gpu_minutes_used"] = round(used + elapsed_min, 2)
    ledger.setdefault("runs", []).append(
        {"at": datetime.now(timezone.utc).isoformat(), "props": [x["name"] for x in batch], "added": added, "min": elapsed_min}
    )
    save_quota_ledger(ledger)
    audit_prop_bank()
    if not added:
        raise SystemExit("Kaggle prop batch returned 0 props")


if __name__ == "__main__":
    main()
