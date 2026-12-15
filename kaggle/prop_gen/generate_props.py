"""Offline Kaggle T4 Batch Prop Generator for The Tony Lab (SDXL-Lightning).

Runs completely offline (`enable_internet: false`) using attached Kaggle Models:
  - stabilityai/stable-diffusion-xl/PyTorch/base-1-0/1
  - arnavkohli2005/sdxl-lightning/PyTorch/sdxl_lightning_4step_unet/1
Outputs transparent cel-shaded PNG props + manifest.json into /kaggle/working/props/.
"""
from __future__ import annotations

import base64
import gc
import json
import os
import subprocess
import sys
from collections import deque
from pathlib import Path
from typing import Any

# __PROMPTS_B64__ is dynamically replaced once by scripts/kaggle_client.py per run.
DEFAULT_PROPS: list[dict[str, Any]] = [
    {"name": "black_hole_accretion", "subject": "compact small black sphere black hole orb with bright golden-orange ring floating centered", "cutout": True},
    {"name": "deep_sea_angler", "subject": "bioluminescent teal deep sea anglerfish with glowing cyan lure", "cutout": True},
    {"name": "hydraulic_anvil_press", "subject": "compact steel hydraulic press machine crushing small glowing blue diamond on platform", "cutout": True},
    {"name": "space_shuttle_orbit", "subject": "single compact white space shuttle rocket ship pointing up with cyan flame", "cutout": True},
    {"name": "tectonic_crust_slice", "subject": "isometric cutaway rock block showing tectonic plates over glowing orange magma", "cutout": True},
    {"name": "human_neuron_synapse", "subject": "compact single glowing cyan and gold brain neuron cell fitting completely inside frame", "cutout": True},
    {"name": "marine_krill_cluster", "subject": "one single isolated bright orange krill shrimp creature centered", "cutout": True},
    {"name": "solar_flare_corona", "subject": "single compact glowing golden sun orb with bright orange flame arcs", "cutout": True},
    {"name": "nuclear_fusion_core", "subject": "glowing cyan toroidal plasma fusion reactor core ring", "cutout": True},
    {"name": "submarine_bathysphere", "subject": "single compact yellow deep sea research submarine vessel with cyan viewport", "cutout": True},
    {"name": "lightning_supercell", "subject": "dark storm cloud unleashing jagged golden lightning bolt", "cutout": True},
    {"name": "crystal_prism_beam", "subject": "clean glass geometric triangular prism splitting light into vibrant rainbow stripe", "cutout": True},
]

EMBEDDED_PROPS_B64 = "__PROMPTS_B64__"

# Avoid "sticker" (triggers gray tabletops) & "Kurzgesagt" (triggers circular/dark frames). Keep < 55 CLIP tokens with {subj} FIRST.
STYLE_SUFFIX = (
    "single centered icon with wide empty blank white margin, clean flat 2D vector illustration, "
    "bold black ink outlines, cel shading, vibrant colors, no shadow, no border"
)
NEGATIVE_PROMPT = (
    "photorealistic, 3d render, gray background, colored background, circular frame, badge, sticker border, "
    "tabletop, drop shadow, text, watermark, collage, cropped"
)


def _install_offline_wheels() -> None:
    """Install pre-bundled wheels from /kaggle/input/*/wheels if present (zero internet needed)."""
    input_root = Path("/kaggle/input")
    if not input_root.exists():
        return
    wheel_dirs = [p for p in input_root.rglob("wheels") if p.is_dir()]
    if not wheel_dirs:
        return
    for pkg in ("diffusers", "accelerate", "safetensors", "peft", "rembg", "onnxruntime"):
        try:
            __import__(pkg)
            continue
        except ImportError:
            pass
        for wd in wheel_dirs:
            res = subprocess.run(
                [sys.executable, "-m", "pip", "install", "--no-index", f"--find-links={wd}", pkg],
                capture_output=True,
                text=True,
                check=False,
            )
            if res.returncode == 0:
                print(f"[kaggle-setup] installed {pkg} offline from {wd}", flush=True)
                break


def _find_offline_model_paths() -> tuple[Path | None, Path | None, Path | None]:
    """Locate pre-mounted SDXL base, SDXL-Lightning UNet, and u2net.onnx."""
    input_root = Path("/kaggle/input")
    if not input_root.exists():
        return None, None, None

    sdxl_dir: Path | None = None
    lightning_ckpt: Path | None = None
    u2net_onnx: Path | None = None

    for p in input_root.rglob("model_index.json"):
        sdxl_dir = p.parent
        break
    for pat in ("*lightning*4step*.safetensors", "*lightning*.safetensors", "*sdxl*lightning*.bin"):
        hits = list(input_root.rglob(pat))
        if hits:
            lightning_ckpt = hits[0]
            break
    u2_hits = list(input_root.rglob("u2net*.onnx"))
    if u2_hits:
        u2net_onnx = u2_hits[0]
    return sdxl_dir, lightning_ckpt, u2net_onnx


def _strip_white_background(img: Any) -> tuple[Any, float]:
    """Corner-adaptive solid & vertical-gradient flood-fill alpha cutout (100% offline)."""
    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()

    # Inspect 4 near-corner 12x12 patches to detect flat white/gray/slate or vertical gradient backgrounds.
    corners = ((14, 14), (w - 15, 14), (14, h - 15), (w - 15, h - 15))
    corner_stats: list[tuple[tuple[int, int, int], bool, int]] = []
    for cx, cy in corners:
        patch: list[tuple[int, int, int]] = []
        for dy in range(-5, 6, 2):
            for dx in range(-5, 6, 2):
                sx = max(0, min(w - 1, cx + dx))
                sy = max(0, min(h - 1, cy + dy))
                r, g, b, _ = px[sx, sy]
                patch.append((r, g, b))
        rs = sorted(c[0] for c in patch)
        gs = sorted(c[1] for c in patch)
        bs = sorted(c[2] for c in patch)
        med = (rs[len(rs) // 2], gs[len(gs) // 2], bs[len(bs) // 2])
        spread = max(rs[-1] - rs[0], gs[-1] - gs[0], bs[-1] - bs[0])
        sat = max(med) - min(med)
        lum = sum(med) // 3
        is_flat = spread <= 24 and sat <= 42 and lum >= 55
        corner_stats.append((med, is_flat, lum))

    def cdist(a: tuple[int, int, int], b: tuple[int, int, int]) -> int:
        return max(abs(a[0] - b[0]), abs(a[1] - b[1]), abs(a[2] - b[2]))

    # Keep flat corner colors agreed upon by at least 2 corners (covers flat gray/slate/beige/white canvases).
    agreed_bgs: list[tuple[int, int, int]] = []
    for i, (med_i, flat_i, _) in enumerate(corner_stats):
        if not flat_i:
            continue
        matches = sum(1 for j, (med_j, flat_j, _) in enumerate(corner_stats) if j != i and flat_j and cdist(med_i, med_j) <= 36)
        if matches >= 1:
            agreed_bgs.append(med_i)

    # Also detect vertical neutral gradients (top-left ≈ top-right & bottom-left ≈ bottom-right).
    tl, tr, bl, br = corner_stats
    has_vgrad = (
        tl[1] and tr[1] and bl[1] and br[1]
        and cdist(tl[0], tr[0]) <= 36
        and cdist(bl[0], br[0]) <= 36
    )
    if has_vgrad:
        top_rgb = ((tl[0][0] + tr[0][0]) / 2.0, (tl[0][1] + tr[0][1]) / 2.0, (tl[0][2] + tr[0][2]) / 2.0)
        bot_rgb = ((bl[0][0] + br[0][0]) / 2.0, (bl[0][1] + br[0][1]) / 2.0, (bl[0][2] + br[0][2]) / 2.0)
    else:
        top_rgb = bot_rgb = (250.0, 250.0, 250.0)

    visited = bytearray(w * h)
    q: deque[tuple[int, int]] = deque()

    def is_bg(x: int, y: int, r: int, g: int, b: int) -> bool:
        sat = max(r, g, b) - min(r, g, b)
        lum = (r + g + b) / 3.0
        if lum >= 224 and sat <= 24:
            return True
        if sat <= 42:
            for bg in agreed_bgs:
                if abs(r - bg[0]) <= 30 and abs(g - bg[1]) <= 30 and abs(b - bg[2]) <= 30:
                    return True
        if has_vgrad and sat <= 36:
            t = y / max(1.0, h - 1.0)
            er = top_rgb[0] + (bot_rgb[0] - top_rgb[0]) * t
            eg = top_rgb[1] + (bot_rgb[1] - top_rgb[1]) * t
            eb = top_rgb[2] + (bot_rgb[2] - top_rgb[2]) * t
            if abs(r - er) <= 30 and abs(g - eg) <= 30 and abs(b - eb) <= 30:
                return True
        return False

    def try_seed(x: int, y: int) -> None:
        idx = y * w + x
        if visited[idx]:
            return
        r, g, b, _ = px[x, y]
        if is_bg(x, y, r, g, b):
            visited[idx] = 1
            q.append((x, y))

    for x in range(w):
        try_seed(x, 0)
        try_seed(x, h - 1)
    for y in range(h):
        try_seed(0, y)
        try_seed(w - 1, y)
    for (cx, cy), (med, flat, _) in zip(corners, corner_stats):
        if flat or (sum(med) / 3.0 >= 210):
            try_seed(cx, cy)

    cleared = 0
    while q:
        cx, cy = q.popleft()
        px[cx, cy] = (0, 0, 0, 0)
        cleared += 1
        for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
            if 0 <= nx < w and 0 <= ny < h:
                idx = ny * w + nx
                if not visited[idx]:
                    r, g, b, _ = px[nx, ny]
                    if is_bg(nx, ny, r, g, b):
                        visited[idx] = 1
                        q.append((nx, ny))

    # Strip hairline 0-5px perimeter frame lines if interior pixels adjacent to them were cleared.
    border_band = 5
    for y in range(h):
        for x in range(w):
            if (x < border_band or x >= w - border_band or y < border_band or y >= h - border_band) and not visited[y * w + x]:
                ix = max(border_band, min(w - 1 - border_band, x))
                iy = max(border_band, min(h - 1 - border_band, y))
                if visited[iy * w + ix]:
                    px[x, y] = (0, 0, 0, 0)
                    visited[y * w + x] = 1

    # Soften 1px anti-aliased fringe pixels bordering transparent background.
    ref_lum = (sum(agreed_bgs[0]) / 3.0) if agreed_bgs else 245.0
    for y in range(1, h - 1):
        for x in range(1, w - 1):
            if visited[y * w + x]:
                continue
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            adj_bg = any(visited[(y + dy) * w + (x + dx)] for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
            lum = (r + g + b) / 3.0
            sat = max(r, g, b) - min(r, g, b)
            if adj_bg and sat <= 34 and (lum >= 210 or (agreed_bgs and abs(lum - ref_lum) <= 28)):
                alpha = max(0, min(255, int(abs(ref_lum - lum) * 4.5)))
                px[x, y] = (max(0, r - 20), max(0, g - 20), max(0, b - 20), alpha)
    return rgba, cleared / float(w * h)


def _trim_transparent(rgba: Any, pad: int = 18) -> Any:
    bbox = rgba.getbbox()
    if not bbox:
        return rgba
    x0, y0, x1, y1 = bbox
    x0 = max(0, x0 - pad)
    y0 = max(0, y0 - pad)
    x1 = min(rgba.width, x1 + pad)
    y1 = min(rgba.height, y1 + pad)
    return rgba.crop((x0, y0, x1, y1))


def _load_prompts() -> list[dict[str, Any]]:
    raw = EMBEDDED_PROPS_B64.strip()
    if raw and not raw.startswith("__PROMPTS"):
        try:
            data = json.loads(base64.b64decode(raw.encode("ascii")).decode("utf-8"))
            if isinstance(data, list) and data:
                return data
        except Exception as exc:
            print(f"[kaggle-warn] could not parse embedded prompts, using defaults: {exc}", flush=True)
    return DEFAULT_PROPS


def _load_sdxl_base(base_source: str, unet: Any, dtype: Any, offline: bool):
    from diffusers import StableDiffusionXLPipeline

    kwargs: dict[str, Any] = {
        "torch_dtype": dtype,
        "use_safetensors": True,
        "local_files_only": offline,
    }
    if unet is not None:
        kwargs["unet"] = unet
    if dtype.is_floating_point:
        try:
            return StableDiffusionXLPipeline.from_pretrained(base_source, variant="fp16", **kwargs)
        except Exception as exc:
            print(f"[kaggle-info] variant='fp16' load fell back to default weights: {exc}", flush=True)
    return StableDiffusionXLPipeline.from_pretrained(base_source, **kwargs)


def _build_pipeline(device: str, sdxl_dir: Path | None, lightning_ckpt: Path | None):
    import torch
    from diffusers import EulerDiscreteScheduler, UNet2DConditionModel
    from safetensors.torch import load_file

    offline = sdxl_dir is not None
    if offline:
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["TRANSFORMERS_OFFLINE"] = "1"
    if device.startswith("cuda") and torch.cuda.is_available():
        torch.cuda.set_device(0)
    dtype = torch.float16 if device.startswith("cuda") else torch.float32
    base_source = str(sdxl_dir) if sdxl_dir else "stabilityai/stable-diffusion-xl-base-1.0"

    if lightning_ckpt is not None:
        unet_cfg = UNet2DConditionModel.load_config(base_source, subfolder="unet", local_files_only=offline)
        unet = UNet2DConditionModel.from_config(unet_cfg).to(device=device, dtype=dtype)
        state_dict = load_file(str(lightning_ckpt), device="cpu")
        unet.load_state_dict(state_dict)
        del state_dict
        gc.collect()
        pipe = _load_sdxl_base(base_source, unet, dtype, offline)
        pipe.scheduler = EulerDiscreteScheduler.from_config(pipe.scheduler.config, timestep_spacing="trailing")
        steps = 4
        cfg_scale = 0.0
    else:
        pipe = _load_sdxl_base(base_source, None, dtype, offline)
        pipe.scheduler = EulerDiscreteScheduler.from_config(pipe.scheduler.config, timestep_spacing="trailing")
        steps = 18 if offline else 8
        cfg_scale = 6.5 if offline else 0.0
        if not offline:
            try:
                pipe.load_lora_weights("ByteDance/SDXL-Lightning", weight_name="sdxl_lightning_4step_lora.safetensors")
                pipe.fuse_lora()
                steps = 4
                cfg_scale = 0.0
            except Exception as exc:
                print(f"[kaggle-info] SDXL-Lightning LoRA unavailable, using {steps} steps: {exc}", flush=True)

    # Explicitly keep every pipeline module aligned in device & dtype to prevent Half/Float mismatch.
    pipe.to(device)
    for comp_name in ("unet", "vae", "text_encoder", "text_encoder_2"):
        comp = getattr(pipe, comp_name, None)
        if comp is not None:
            comp.to(device=device, dtype=dtype)
    pipe.enable_attention_slicing()
    try:
        pipe.enable_vae_slicing()
    except Exception:
        pass
    return pipe, steps, cfg_scale


def main() -> None:
    _install_offline_wheels()
    import torch

    out_dir = Path("/kaggle/working/props")
    out_dir.mkdir(parents=True, exist_ok=True)
    items = _load_prompts()
    sdxl_dir, lightning_ckpt, u2net_onnx = _find_offline_model_paths()
    device = "cuda:0" if torch.cuda.is_available() else "cpu"
    print(
        f"[kaggle] items={len(items)} gpus={torch.cuda.device_count()} device={device} "
        f"sdxl_offline={sdxl_dir} lightning={lightning_ckpt} u2net={u2net_onnx}",
        flush=True,
    )

    rembg_session = None
    try:
        if u2net_onnx:
            os.environ["U2NET_HOME"] = str(u2net_onnx.parent)
        from rembg import new_session, remove
        rembg_session = (new_session("u2net"), remove)
        print("[kaggle] rembg cutout enabled", flush=True)
    except Exception as exc:
        print(f"[kaggle] rembg unavailable ({exc}); using offline corner-adaptive flood-fill cutout", flush=True)

    pipe, steps, cfg_scale = _build_pipeline(device, sdxl_dir, lightning_ckpt)
    manifest: dict[str, str] = {}

    for item in items:
        name = str(item["name"]).strip().lower().replace(" ", "_")
        subj = str(item.get("subject") or name.replace("_", " ")).strip()
        w, h = item.get("size", [1024, 1024])
        prompt = f"{subj}, {STYLE_SUFFIX}"
        gen = torch.Generator(device=device).manual_seed(abs(hash(name)) % (2**31))
        img = pipe(
            prompt=prompt,
            negative_prompt=NEGATIVE_PROMPT,
            num_inference_steps=steps,
            guidance_scale=cfg_scale,
            width=int(w),
            height=int(h),
            generator=gen,
        ).images[0]

        if item.get("cutout", True):
            if rembg_session is not None:
                sess, rm_fn = rembg_session
                rgba = rm_fn(img, session=sess)
                cleared_pct = -1.0
            else:
                rgba, cleared_pct = _strip_white_background(img)
            final_img = _trim_transparent(rgba, pad=20)
        else:
            cleared_pct = 0.0
            final_img = img

        fname = f"{name}.png"
        final_img.save(out_dir / fname, format="PNG")
        manifest[name] = fname
        print(f"[kaggle:{device}] saved {fname} size={final_img.size} cleared={cleared_pct:.1%}", flush=True)

    (out_dir / "manifest.json").write_text(json.dumps({"props": manifest}, indent=2) + "\n", encoding="utf-8")
    print(f"[kaggle] done: {len(manifest)} props written to {out_dir}", flush=True)


if __name__ == "__main__":
    main()
