"""Studio Prop Bank Auditor, Repair Queue, Topic-Gap Miner, and Kaggle Quota Manager."""
from __future__ import annotations

import argparse
import json
import math
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from history_merge import atomic_write_json, file_lock, load_json_safe
from kaggle_client import ROOT, REPO_PROPS_DIR, merge_props_into, run_prop_batch

MANIFEST_PATH = REPO_PROPS_DIR / "manifest.json"
QUOTA_LEDGER_PATH = REPO_PROPS_DIR / "quota_ledger.json"
HISTORY_PATH = ROOT / "data" / "history.json"
MAX_LEDGER_RUNS = 100
MAX_PROPS_PER_BATCH = 50
MAX_PROP_BANK_FILES = 200
MAX_PROP_BANK_BYTES = 500 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 25_000_000

CURATED_GAP_POOL: list[dict[str, Any]] = [
    {"name": "prehistoric_scorpion", "subject": "3D PBR sculpted fossil armored prehistoric scorpion with pincers and stinger tail, studio rim light", "cutout": True},
    {"name": "giant_prototaxites_fungi", "subject": "3D PBR prehistoric spiral spire fungus mushroom monolith with subsurface glow", "cutout": True},
    {"name": "hydrothermal_vent", "subject": "deep ocean 3D rocky hydrothermal chimney erupting glowing cyan and orange volumetric plumes", "cutout": True},
    {"name": "neutron_star_pulsar", "subject": "3D glowing cyan neutron star orb firing twin magnetic polar beams", "cutout": True},
    {"name": "mri_brain_cutaway", "subject": "3D translucent resin cutaway human brain with glowing cyan neural pathways", "cutout": True},
    {"name": "volcanic_magma_chamber", "subject": "3D isometric volcano cross-section showing glowing orange magma reservoir, shallow depth of field", "cutout": True},
    {"name": "glacier_subglacial_stream", "subject": "3D translucent layered blue glacier ice block over dark meltwater river channel, subsurface scattering", "cutout": True},
    {"name": "seismic_wave_globe", "subject": "3D cutaway earth planet sphere showing glowing seismic core shockwave rings", "cutout": True},
    {"name": "coral_reef_ecosystem", "subject": "3D studio PBR colorful coral reef cluster with glowing teal polyps", "cutout": True},
    {"name": "tardigrade_waterbear", "subject": "3D translucent microscopic armored tardigrade water bear side view, studio lighting", "cutout": True},
    {"name": "asteroid_impact_crater", "subject": "3D glowing molten meteor asteroid striking rocky surface crater, volumetric sparks", "cutout": True},
    {"name": "aurora_magnetosphere", "subject": "3D planet earth shielded by glowing green and cyan volumetric magnetic field ribbons", "cutout": True},
    {"name": "ct_scanner_gantry", "subject": "sleek 3D medical CT MRI scanner ring with glowing cyan diagnostic laser beam", "cutout": True},
    {"name": "jet_turbine_cutaway", "subject": "3D metallic jet engine cutaway showing spinning titanium compressor blades and orange combustion glow", "cutout": True},
    {"name": "diorama_lab_plate", "subject": "dark architectural science lab workbench isometric cutaway diorama with glowing cyan oscilloscope screens and slate-navy walls (#0B1422)", "mode": "plate", "cutout": False},
    {"name": "faraday_lightning_cage", "subject": "3D PBR steel mesh Faraday cage struck by bright cyan-gold high-voltage lightning arc on dark studio floor", "cutout": True},
    {"name": "deep_submersible_hull", "subject": "3D PBR titanium deep-sea submersible bathysphere cutaway showing glowing viewport and pressure hull ribs", "cutout": True},
    {"name": "avalanche_snow_pocket", "subject": "3D PBR cross-section translucent packed snow block revealing buried air pocket cavity and warm emergency beacon", "cutout": True},
    {"name": "roman_concrete_seawall", "subject": "3D PBR ancient weathered concrete block cutaway glowing with self-healing white mineral lime veins", "cutout": True},
    {"name": "tacoma_bridge_span", "subject": "3D PBR steel suspension bridge section twisting under glowing cyan wind vortex airflow ribbons", "cutout": True},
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
    "faraday_cage": "faraday_lightning_cage",
    "submersible": "deep_submersible_hull",
    "roman_concrete": "roman_concrete_seawall",
    "tacoma_bridge": "tacoma_bridge_span",
}

PROP_SUBJECT_HINTS: dict[str, str] = {
    "black_hole_accretion": "3D PBR black hole sphere orb with bright golden-orange swirling accretion ring and subtle cyan lensing halo floating centered",
    "deep_sea_angler": "3D PBR bioluminescent teal deep sea anglerfish with glowing cyan lure, dark studio rim light",
    "hydraulic_anvil_press": "3D PBR steel hydraulic press rig crushing small glowing cyan diamond on dark test platform",
    "space_shuttle_orbit": "3D PBR white orbital space shuttle tilted upward with glowing cyan-gold thruster plume",
    "tectonic_crust_slice": "3D PBR isometric cutaway rock block showing tectonic plates over glowing orange magma",
    "human_neuron_synapse": "3D PBR glowing cyan and gold brain neuron synapse cell with translucent subsurface axon",
    "marine_krill_cluster": "3D PBR translucent bright orange bioluminescent krill shrimp centered with rim light",
    "solar_flare_corona": "3D PBR glowing golden sun orb with swirling plasma flare arcs and corona bloom",
    "nuclear_fusion_core": "3D PBR glowing cyan toroidal tokamak plasma fusion reactor core ring",
    "submarine_bathysphere": "3D PBR compact titanium-yellow deep sea research submarine vessel with glowing cyan viewport",
    "lightning_supercell": "3D PBR dark storm supercell cloud unleashing jagged cyan-gold plasma lightning bolt",
    "crystal_prism_beam": "3D PBR optical glass triangular prism splitting white beam into crisp glowing spectral rays",
    "dna_double_helix": "3D PBR twisted translucent cyan and gold DNA double helix molecule on clean studio silhouette",
    "magnet_field_lines": "3D PBR brushed red and silver horseshoe magnet with glowing cyan field arc sparks",
}


def measure_prop(png_path: Path) -> dict[str, Any]:
    """Compute alpha cutout health metrics for a PNG sprite without crashing on corrupt files."""
    if not png_path.exists():
        return {"trans_pct": 0.0, "border_opaque_pct": 100.0, "opaque_gray_pct": 0.0, "status": "missing"}
    try:
        if png_path.stat().st_size == 0:
            return {"trans_pct": 0.0, "border_opaque_pct": 100.0, "opaque_gray_pct": 0.0, "status": "corrupt", "error": "empty_file"}
        with Image.open(png_path) as im:
            im.load()
            arr = np.array(im.convert("RGBA"))
    except Exception as exc:
        return {
            "trans_pct": 0.0,
            "border_opaque_pct": 100.0,
            "opaque_gray_pct": 0.0,
            "status": "corrupt",
            "error": str(exc)[:120],
        }

    if arr.ndim != 3 or arr.shape[2] < 4 or arr.shape[0] < 4 or arr.shape[1] < 4:
        return {"trans_pct": 0.0, "border_opaque_pct": 100.0, "opaque_gray_pct": 0.0, "status": "corrupt", "error": "invalid_dimensions"}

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


def cleanup_prop_temp_files(props_dir: Path | None = None) -> int:
    """Remove leftover partial/temp files and 0-byte stub PNGs from props directory."""
    d = props_dir if props_dir is not None else REPO_PROPS_DIR
    if not d.exists():
        return 0
    removed = 0
    for p in list(d.iterdir()):
        if not p.is_file():
            continue
        is_temp = p.suffix.lower() in (".tmp", ".part")
        try:
            is_empty_png = p.suffix.lower() == ".png" and p.stat().st_size == 0
        except OSError:
            continue
        if is_temp or is_empty_png:
            try:
                p.unlink(missing_ok=True)
                removed += 1
            except OSError:
                pass
    return removed


def check_prop_cache_bounds(
    props_dir: Path | None = None,
    *,
    max_files: int = MAX_PROP_BANK_FILES,
    max_bytes: int = MAX_PROP_BANK_BYTES,
) -> dict[str, Any]:
    """Measure PNG bank size against bounds without deleting tracked studio assets."""
    d = props_dir if props_dir is not None else REPO_PROPS_DIR
    count = 0
    total_bytes = 0
    if d.exists():
        for p in d.iterdir():
            if not p.is_file() or p.suffix.lower() != ".png":
                continue
            try:
                total_bytes += p.stat().st_size
                count += 1
            except OSError:
                continue
    return {
        "files": count,
        "bytes": total_bytes,
        "within_bounds": count < max_files and total_bytes < max_bytes,
    }


def _load_manifest() -> dict[str, Any]:
    doc = load_json_safe(MANIFEST_PATH, {"schema_version": 2, "props": {}, "aliases": {}, "quality": {}})
    if "props" in doc and isinstance(doc["props"], dict):
        return doc
    if isinstance(doc, dict):
        clean_props = {str(k): str(v) for k, v in doc.items() if isinstance(v, str)}
        return {"schema_version": 2, "props": clean_props, "aliases": {}, "quality": {}}
    return {"schema_version": 2, "props": {}, "aliases": {}, "quality": {}}


def audit_prop_bank() -> dict[str, Any]:
    """Audit all PNG props in assets/props/, clean temp files, and atomically update manifest.json."""
    cleanup_prop_temp_files(REPO_PROPS_DIR)
    with file_lock(MANIFEST_PATH):
        doc = _load_manifest()
        props: dict[str, str] = {str(k): str(v) for k, v in (doc.get("props") or {}).items() if isinstance(v, str)}
        aliases: dict[str, str] = {**DEFAULT_ALIASES, **{str(k): str(v) for k, v in (doc.get("aliases") or {}).items() if isinstance(v, str)}}
        quality: dict[str, Any] = {}

        for key, rel in sorted(props.items()):
            p = REPO_PROPS_DIR / Path(str(rel)).name
            quality[key] = measure_prop(p)

        aliases = {k: v for k, v in sorted(aliases.items()) if v in props or any(g["name"] == v for g in CURATED_GAP_POOL)}
        updated = {"schema_version": 2, "props": props, "aliases": aliases, "quality": quality}
        atomic_write_json(MANIFEST_PATH, updated)
        return updated


def load_quota_ledger() -> dict[str, Any]:
    iso_week = datetime.now(timezone.utc).strftime("%G-W%V")
    default = {"iso_week": iso_week, "gpu_minutes_used": 0.0, "weekly_budget_minutes": 120.0, "runs": []}
    doc = load_json_safe(QUOTA_LEDGER_PATH, default)
    if doc.get("iso_week") != iso_week:
        return default
    if not isinstance(doc.get("runs"), list):
        doc["runs"] = []
    try:
        used = float(doc.get("gpu_minutes_used", 0.0))
        doc["gpu_minutes_used"] = max(0.0, used) if math.isfinite(used) else 0.0
    except (TypeError, ValueError):
        doc["gpu_minutes_used"] = 0.0
    try:
        budget = float(doc.get("weekly_budget_minutes", 120.0))
        doc["weekly_budget_minutes"] = max(0.0, budget) if math.isfinite(budget) else 120.0
    except (TypeError, ValueError):
        doc["weekly_budget_minutes"] = 120.0
    return doc


def save_quota_ledger(ledger: dict[str, Any]) -> None:
    bounded = dict(ledger)
    runs = bounded.get("runs")
    if isinstance(runs, list) and len(runs) > MAX_LEDGER_RUNS:
        bounded["runs"] = runs[-MAX_LEDGER_RUNS:]
    with file_lock(QUOTA_LEDGER_PATH):
        atomic_write_json(QUOTA_LEDGER_PATH, bounded)


def plan_next_batch(max_props: int = 12) -> list[dict[str, Any]]:
    """Build prioritized queue: corrupt/dirty/missing existing props first, then missing gap props."""
    cap = max(1, min(MAX_PROPS_PER_BATCH, int(max_props)))
    doc = audit_prop_bank()
    props = doc["props"]
    quality = doc["quality"]
    queue: list[dict[str, Any]] = []

    for key, qa in quality.items():
        if qa.get("status") != "clean":
            subj = PROP_SUBJECT_HINTS.get(
                key,
                f"3D PBR studio cutaway {key.replace('_', ' ')}, crisp cyan rim lighting, clean centered silhouette",
            )
            queue.append({"name": key, "subject": subj, "cutout": True, "reason": f"repair:{qa.get('status')}"})

    bounds = check_prop_cache_bounds(REPO_PROPS_DIR)
    if bounds["within_bounds"]:
        for item in CURATED_GAP_POOL:
            if len(queue) >= cap:
                break
            if item["name"] not in props:
                queue.append({**item, "reason": "gap_pool"})
    else:
        print(
            f"[prop-bank] Cache bound reached ({bounds['files']} files, {bounds['bytes'] // (1024 * 1024)} MiB); "
            "repairs only, skipping gap_pool growth.",
            flush=True,
        )

    return queue[:cap]


def _resolve_batch(raw_env: str, max_props: int) -> list[dict[str, Any]]:
    cap = max(1, min(MAX_PROPS_PER_BATCH, int(max_props)))
    if raw_env:
        try:
            parsed = json.loads(raw_env)
            if isinstance(parsed, list):
                valid = [x for x in parsed if isinstance(x, dict) and str(x.get("name") or "").strip()]
                return valid[:cap]
            print("[prop-bank] warn: KAGGLE_PROMPTS_JSON is not a JSON list; falling back to auto-plan.", flush=True)
        except Exception as exc:
            print(f"[prop-bank] warn: invalid KAGGLE_PROMPTS_JSON ({exc}); falling back to auto-plan.", flush=True)
    return plan_next_batch(max_props=cap)


def main() -> None:
    ap = argparse.ArgumentParser(description="Studio Prop Bank auditor & Kaggle repair/gap manager")
    ap.add_argument("--audit-only", action="store_true")
    ap.add_argument("--plan-batch", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--run", action="store_true")
    ap.add_argument("--strict", action="store_true", help="Exit non-zero even on transient Kaggle queue timeouts")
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
    batch = _resolve_batch(raw_env, max_props=args.max_props)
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

    t0 = time.monotonic()
    error_msg = ""
    added: list[str] = []
    try:
        added = run_prop_batch(batch, target_dir=REPO_PROPS_DIR) or []
    except Exception as exc:
        error_msg = str(exc)[:200]
        print(f"[prop-bank] Kaggle batch failed gracefully (existing bank preserved): {error_msg}", flush=True)
    elapsed_min = max(0.0, round((time.monotonic() - t0) / 60.0, 2))

    run_rec: dict[str, Any] = {
        "at": datetime.now(timezone.utc).isoformat(),
        "props": [x["name"] for x in batch],
        "added": added,
        "min": elapsed_min,
    }
    if error_msg:
        run_rec["error"] = error_msg
    ledger["gpu_minutes_used"] = round(used + elapsed_min, 2)
    ledger.setdefault("runs", []).append(run_rec)
    save_quota_ledger(ledger)
    audit_prop_bank()
    if not added:
        low_err = error_msg.lower()
        is_auth_err = any(tok in low_err for tok in ("401", "403", "unauthorized", "forbidden", "invalid api", "missing kaggle"))
        if args.strict or is_auth_err:
            raise SystemExit(f"Kaggle prop batch returned 0 props{': ' + error_msg if error_msg else ''}")
        print(
            "[prop-bank] Kaggle queue unavailable/deferred (0 new props); preserving existing bank cleanly.",
            flush=True,
        )


if __name__ == "__main__":
    main()
