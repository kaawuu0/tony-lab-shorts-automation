"""Offline Kaggle T4x2 Batch Prop Generator for The Tony Lab (SDXL-Lightning + rembg).

Designed to run inside a Kaggle GPU kernel (`enable_internet: false` with attached
Kaggle Model/Dataset weights, or `enable_internet: true` with HuggingFace cache).
Outputs transparent cel-shaded PNG props + manifest.json into /kaggle/working/props/.
"""
from __future__ import annotations

import base64
import concurrent.futures
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

# __PROMPTS_B64__ is dynamically replaced by scripts/kaggle_client.py per run.
DEFAULT_PROPS: list[dict[str, Any]] = [
    {"name": "black_hole_accretion", "subject": "glowing black hole with golden-orange accretion disk in space", "cutout": True},
    {"name": "deep_sea_angler", "subject": "bioluminescent deep sea anglerfish with glowing cyan lure", "cutout": True},
    {"name": "hydraulic_anvil_press", "subject": "heavy steel hydraulic press crushing a glowing blue diamond", "cutout": True},
    {"name": "space_shuttle_orbit", "subject": "sleek white and black space shuttle orbiter with cyan thrusters", "cutout": True},
    {"name": "tectonic_crust_slice", "subject": "cross section of earth tectonic plates with glowing orange magma", "cutout": True},
    {"name": "human_neuron_synapse", "subject": "glowing cyan and gold brain neuron firing electrical synapse", "cutout": True},
    {"name": "marine_krill_cluster", "subject": "cluster of translucent orange-pink ocean krill", "cutout": True},
    {"name": "solar_flare_corona", "subject": "bright golden sun erupting a fierce solar flare arc", "cutout": True},
    {"name": "nuclear_fusion_core", "subject": "glowing cyan plasma fusion reactor core ring", "cutout": True},
    {"name": "submarine_bathysphere", "subject": "yellow deep-sea research submersible with glowing cyan spotlight", "cutout": True},
    {"name": "lightning_supercell", "subject": "dark storm cloud unleashing a jagged golden lightning bolt", "cutout": True},
    {"name": "crystal_prism_beam", "subject": "glass triangle prism splitting white light into vibrant rainbow rays", "cutout": True},
]

EMBEDDED_PROPS_B64 = "__PROMPTS_B64__"

STYLE_PREFIX = (
    "flat 2D vector illustration, Kurzgesagt and modern graphic science explainer style, "
    "crisp bold dark ink outlines, clean 2-tone cel shading, vibrant cyan #4FD1E8 and warm gold #FFD43B accents, "
    "centered single isolated subject on pure solid stark white #FFFFFF background, high contrast, studio artwork"
)
NEGATIVE_PROMPT = (
    "photorealistic, 3d render photograph, blurry, noisy, text, words, watermark, signature, "
    "multiple unrelated objects, cluttered background, gradients on background, cropped edges, frame, border"
)


def _install_offline_wheels() -> None:
    """Install pre-bundled wheels from /kaggle/input/*/wheels if present (zero internet needed)."""
    input_root = Path("/kaggle/input")
    if not input_root.exists():
        return
    wheel_dirs = [p for p in input_root.rglob("wheels") if p.is_dir()]
    if not wheel_dirs:
        return
    for pkg in ("diffusers", "accelerate", "safetensors", "rembg", "onnxruntime"):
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
    """Locate pre-mounted SDXL base, SDXL-Lightning UNet/LoRA, and u2net.onnx inside /kaggle/input."""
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


def _strip_white_background(img: Any, threshold: int = 242) -> Any:
    """Deterministic edge-flood alpha cutout fallback when rembg isn't available."""
    from collections import deque
    from PIL import Image

    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    visited = bytearray(w * h)
    q: deque[tuple[int, int]] = deque()

    def is_bg(r: int, g: int, b: int) -> bool:
        return r >= threshold and g >= threshold and b >= threshold

    for x in range(w):
        for y in (0, h - 1):
            r, g, b, _ = px[x, y]
            if is_bg(r, g, b):
                visited[y * w + x] = 1
                q.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            idx = y * w + x
            if not visited[idx]:
                r, g, b, _ = px[x, y]
                if is_bg(r, g, b):
                    visited[idx] = 1
                    q.append((x, y))

    while q:
        cx, cy = q.popleft()
        px[cx, cy] = (255, 255, 255, 0)
        for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
            if 0 <= nx < w and 0 <= ny < h:
                idx = ny * w + nx
                if not visited[idx]:
                    r, g, b, _ = px[nx, ny]
                    if is_bg(r, g, b):
                        visited[idx] = 1
                        q.append((nx, ny))
    return rgba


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
    if raw and raw != "__PROMPTS_B64__":
        try:
            data = json.loads(base64.b64decode(raw.encode("ascii")).decode("utf-8"))
            if isinstance(data, list) and data:
                return data
        except Exception as exc:
            print(f"[kaggle-warn] could not parse embedded prompts, using defaults: {exc}", flush=True)
    return DEFAULT_PROPS


def _build_pipeline(device: str, sdxl_dir: Path | None, lightning_ckpt: Path | None):
    import torch
    from diffusers import EulerDiscreteScheduler, StableDiffusionXLPipeline, UNet2DConditionModel
    from safetensors.torch import load_file

    offline = sdxl_dir is not None
    if offline:
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["TRANSFORMERS_OFFLINE"] = "1"
    dtype = torch.float16 if device.startswith("cuda") else torch.float32

    base_source = str(sdxl_dir) if sdxl_dir else "stabilityai/stable-diffusion-xl-base-1.0"
    if lightning_ckpt is not None:
        unet_cfg = UNet2DConditionModel.load_config(base_source, subfolder="unet", local_files_only=offline)
        unet = UNet2DConditionModel.from_config(unet_cfg).to(device, dtype)
        unet.load_state_dict(load_file(str(lightning_ckpt), device=device))
        pipe = StableDiffusionXLPipeline.from_pretrained(
            base_source,
            unet=unet,
            torch_dtype=dtype,
            variant="fp16" if (not offline and dtype == torch.float16) else None,
            local_files_only=offline,
        )
        pipe.scheduler = EulerDiscreteScheduler.from_config(pipe.scheduler.config, timestep_spacing="trailing")
        steps = 4
    else:
        pipe = StableDiffusionXLPipeline.from_pretrained(
            base_source,
            torch_dtype=dtype,
            use_safetensors=True,
            local_files_only=offline,
        )
        pipe.scheduler = EulerDiscreteScheduler.from_config(pipe.scheduler.config, timestep_spacing="trailing")
        steps = 18 if offline else 8
        if not offline:
            try:
                pipe.load_lora_weights("ByteDance/SDXL-Lightning", weight_name="sdxl_lightning_4step_lora.safetensors")
                pipe.fuse_lora()
                steps = 4
            except Exception as exc:
                print(f"[kaggle-info] SDXL-Lightning LoRA unavailable, using {steps} steps: {exc}", flush=True)

    pipe.to(device)
    pipe.enable_attention_slicing()
    try:
        pipe.enable_vae_slicing()
    except Exception:
        pass
    return pipe, steps


def main() -> None:
    _install_offline_wheels()
    import torch

    out_dir = Path("/kaggle/working/props")
    out_dir.mkdir(parents=True, exist_ok=True)
    items = _load_prompts()
    sdxl_dir, lightning_ckpt, u2net_onnx = _find_offline_model_paths()
    print(
        f"[kaggle] items={len(items)} gpus={torch.cuda.device_count()} "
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
        print(f"[kaggle] rembg unavailable ({exc}); using flood-fill alpha matte", flush=True)

    n_gpus = max(1, torch.cuda.device_count())
    buckets: list[list[dict[str, Any]]] = [[] for _ in range(min(n_gpus, len(items)))]
    for idx, it in enumerate(items):
        buckets[idx % len(buckets)].append(it)

    manifest: dict[str, str] = {}

    def _worker(gpu_idx: int, batch: list[dict[str, Any]]) -> dict[str, str]:
        device = f"cuda:{gpu_idx}" if torch.cuda.is_available() else "cpu"
        pipe, steps = _build_pipeline(device, sdxl_dir, lightning_ckpt)
        local_map: dict[str, str] = {}
        for item in batch:
            name = str(item["name"]).strip().lower().replace(" ", "_")
            subj = str(item.get("subject") or name.replace("_", " "))
            w, h = item.get("size", [1024, 1024])
            prompt = f"{subj}, {STYLE_PREFIX}"
            gen = torch.Generator(device=device).manual_seed(abs(hash(name)) % (2**31))
            img = pipe(
                prompt=prompt,
                negative_prompt=NEGATIVE_PROMPT,
                num_inference_steps=steps,
                guidance_scale=0.0 if steps <= 4 else 5.5,
                width=int(w),
                height=int(h),
                generator=gen,
            ).images[0]

            if item.get("cutout", True):
                if rembg_session is not None:
                    sess, rm_fn = rembg_session
                    rgba = rm_fn(img, session=sess)
                else:
                    rgba = _strip_white_background(img)
                final_img = _trim_transparent(rgba, pad=18)
            else:
                final_img = img

            fname = f"{name}.png"
            final_img.save(out_dir / fname, format="PNG")
            local_map[name] = fname
            print(f"[kaggle:{device}] saved {fname} ({final_img.size})", flush=True)
        return local_map

    with concurrent.futures.ThreadPoolExecutor(max_workers=len(buckets)) as pool:
        futs = [pool.submit(_worker, i, b) for i, b in enumerate(buckets)]
        for f in concurrent.futures.as_completed(futs):
            manifest.update(f.result())

    (out_dir / "manifest.json").write_text(json.dumps({"props": manifest}, indent=2) + "\n", encoding="utf-8")
    print(f"[kaggle] done: {len(manifest)} props written to {out_dir}", flush=True)


if __name__ == "__main__":
    main()
