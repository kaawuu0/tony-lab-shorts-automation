"""Offline Kaggle T4x2 Batch Prop Generator for The Tony Lab (SDXL-Lightning Studio V5).

Runs completely offline (`enable_internet: false`) using attached Kaggle Models:
  - stabilityai/stable-diffusion-xl/PyTorch/base-1-0/1
  - arnavkohli2005/sdxl-lightning/PyTorch/sdxl_lightning_4step_unet/1
And optional offline segmentation Dataset (`isnet-general-use.onnx` + `onnxruntime` wheels),
falling back automatically to OpenCV Lab + GrabCut + interior cavity cutout.
Outputs transparent cel-shaded PNG props + manifest.json + quality_report.json into /kaggle/working/props/.
"""
from __future__ import annotations

import base64
import gc
import json
import multiprocessing
import os
import subprocess
import sys
import zlib
from collections import deque
from pathlib import Path
from typing import Any

DEFAULT_PROPS: list[dict[str, Any]] = [
    {"name": "black_hole_accretion", "subject": "compact small black sphere black hole orb with bright golden-orange swirling accretion ring floating centered", "cutout": True},
    {"name": "deep_sea_angler", "subject": "bioluminescent teal deep sea anglerfish with glowing cyan lure", "cutout": True},
    {"name": "hydraulic_anvil_press", "subject": "compact steel hydraulic press machine crushing small glowing blue diamond on platform", "cutout": True},
    {"name": "space_shuttle_orbit", "subject": "single compact white space shuttle rocket ship tilted upward with cyan flame, centered on pure white background", "cutout": True},
    {"name": "tectonic_crust_slice", "subject": "isometric cutaway rock block showing tectonic plates over glowing orange magma", "cutout": True},
    {"name": "human_neuron_synapse", "subject": "compact single glowing cyan and gold brain neuron cell fitting completely inside frame", "cutout": True},
    {"name": "marine_krill_cluster", "subject": "one single isolated bright orange krill shrimp creature centered", "cutout": True},
    {"name": "solar_flare_corona", "subject": "single compact glowing golden yellow sun orb with small bright orange flame arcs, centered", "cutout": True},
    {"name": "nuclear_fusion_core", "subject": "glowing cyan toroidal plasma fusion reactor core ring", "cutout": True},
    {"name": "submarine_bathysphere", "subject": "single compact yellow deep sea research submarine vessel with cyan viewport", "cutout": True},
    {"name": "lightning_supercell", "subject": "dark storm cloud unleashing jagged golden lightning bolt", "cutout": True},
    {"name": "crystal_prism_beam", "subject": "clean glass geometric triangular prism splitting light into vibrant rainbow stripe", "cutout": True},
]

EMBEDDED_PROPS_B64 = "__PROMPTS_B64__"

# PBR 3D studio prompt suffixes (keep clean isolated white backdrop on cutouts so alpha segmentation stays razor sharp).
STYLE_SUFFIX = (
    "single centered isolated 3D object on pure solid flat stark white background, wide blank empty margin, "
    "Blender Octane 3D render, PBR materials, subtle subsurface scattering, soft studio rim light, ambient occlusion, no border"
)
PLATE_STYLE_SUFFIX = (
    "3D animated science-explainer miniature tabletop diorama, dark charcoal-grey matte ground with faint thin white grid lines, "
    "volumetric rim light, soft shadows, subsurface scattering, PBR textures, shallow depth of field, one saturated focal subject, zero text"
)
CHAR_SHEET_SUFFIX = (
    "character turnaround reference sheet, front view and three-quarter view full body, neutral pose, plain solid dark grey background, "
    "bold consistent outfit color, stylized 3D PBR clay character, subsurface skin sheen, soft studio lighting"
)
NEGATIVE_PROMPT = (
    "flat 2d sticker, clipart, gray background, dark background, radial gradient, vignette, "
    "circular badge, round frame, square border, ornate frame, picture frame, polaroid border, border, tabletop, drop shadow, text, watermark, collage, cropped"
)
PLATE_NEGATIVE_PROMPT = (
    "captions, subtitles, floating text, typography, labels, UI, arrows, red X, watermark, logo, split screen, "
    "collage, morphing faces, extra limbs, distorted hands, noisy cluttered background"
)


def build_prop_prompt(item: dict[str, Any]) -> tuple[str, str]:
    """Return (prompt, negative_prompt) tailored to prop cutout, world plate, or character sheet."""
    name = str(item.get("name") or "object").strip().lower().replace(" ", "_")
    subj = str(item.get("subject") or name.replace("_", " ")).strip()
    mode = str(item.get("mode") or ("prop" if item.get("cutout", True) else "plate")).strip().lower()
    if mode == "character_sheet":
        return f"{subj}, {CHAR_SHEET_SUFFIX}", PLATE_NEGATIVE_PROMPT
    if mode == "plate" or not item.get("cutout", True):
        return f"{subj}, {PLATE_STYLE_SUFFIX}", PLATE_NEGATIVE_PROMPT
    return f"{subj}, {STYLE_SUFFIX}", NEGATIVE_PROMPT


def _install_offline_wheels() -> None:
    """Install pre-bundled wheels from /kaggle/input/*/wheels if present (zero internet needed)."""
    input_root = Path("/kaggle/input")
    if not input_root.exists():
        return
    wheel_dirs = [p for p in input_root.rglob("wheels") if p.is_dir()]
    if not wheel_dirs:
        return
    for pkg in ("flatbuffers", "packaging", "protobuf", "onnxruntime"):
        try:
            __import__(pkg)
            continue
        except ImportError:
            pass
        for wd in wheel_dirs:
            res = subprocess.run(
                [sys.executable, "-m", "pip", "install", "--no-index", "--no-deps", f"--find-links={wd}", pkg],
                capture_output=True,
                text=True,
                check=False,
            )
            if res.returncode == 0:
                print(f"[kaggle-setup] installed {pkg} offline from {wd}", flush=True)
                break


def _find_offline_model_paths() -> tuple[Path | None, Path | None, Path | None]:
    """Locate pre-mounted SDXL base, SDXL-Lightning UNet, and offline segmentation ONNX."""
    input_root = Path("/kaggle/input")
    if not input_root.exists():
        return None, None, None

    sdxl_dir: Path | None = None
    lightning_ckpt: Path | None = None
    seg_onnx: Path | None = None

    for p in input_root.rglob("model_index.json"):
        sdxl_dir = p.parent
        break
    for pat in ("*lightning*4step*.safetensors", "*lightning*.safetensors", "*sdxl*lightning*.bin"):
        hits = list(input_root.rglob(pat))
        if hits:
            lightning_ckpt = hits[0]
            break
    for pat in ("isnet-general-use*.onnx", "isnet*.onnx", "u2net*.onnx"):
        hits = list(input_root.rglob(pat))
        if hits:
            seg_onnx = hits[0]
            break
    return sdxl_dir, lightning_ckpt, seg_onnx


def _measure_cutout_metrics(rgba: Any) -> dict[str, float]:
    """Measure transparent %, opaque border %, and opaque neutral gray % on an RGBA image."""
    import numpy as np
    from PIL import Image

    arr = np.array(rgba.convert("RGBA") if isinstance(rgba, Image.Image) else rgba)
    a = arr[:, :, 3]
    rgb = arr[:, :, :3].astype(np.int16)
    trans_pct = float((a < 16).mean())
    sat = rgb.max(axis=2) - rgb.min(axis=2)
    lum = rgb.mean(axis=2)
    gray_opaque_pct = float(((a >= 200) & (sat <= 32) & (lum >= 50) & (lum <= 235)).mean())
    border = np.concatenate([a[:4, :].ravel(), a[-4:, :].ravel(), a[:, :4].ravel(), a[:, -4:].ravel()])
    border_opaque_pct = float((border >= 200).mean())
    return {
        "trans_pct": round(trans_pct, 4),
        "border_opaque_pct": round(border_opaque_pct, 4),
        "gray_opaque_pct": round(gray_opaque_pct, 4),
    }


def _passes_cutout_gate(metrics: dict[str, float]) -> bool:
    return (
        0.14 <= metrics.get("trans_pct", 0.0) <= 0.90
        and metrics.get("border_opaque_pct", 1.0) <= 0.06
        and metrics.get("gray_opaque_pct", 1.0) <= 0.52
    )


def _load_onnx_seg_session(seg_onnx: Path | None):
    if seg_onnx is None or not seg_onnx.exists():
        return None
    try:
        import onnxruntime as ort

        sess = ort.InferenceSession(str(seg_onnx), providers=["CPUExecutionProvider"])
        in_name = sess.get_inputs()[0].name
        in_shape = sess.get_inputs()[0].shape
        size = int(in_shape[2]) if len(in_shape) >= 4 and isinstance(in_shape[2], int) else 1024
        return (sess, in_name, size, seg_onnx.name)
    except Exception as exc:
        print(f"[kaggle-info] ONNX seg init failed ({exc}); using OpenCV fallback", flush=True)
        return None


def _cutout_onnx(img: Any, seg_ctx: tuple[Any, str, int, str]) -> Any:
    """Run offline IS-Net / U2-Net ONNX mask prediction with fringe decontamination."""
    import numpy as np
    from PIL import Image

    sess, in_name, target_sz, model_name = seg_ctx
    rgb = img.convert("RGB")
    w, h = rgb.size
    resized = rgb.resize((target_sz, target_sz), Image.Resampling.BILINEAR)
    arr = np.asarray(resized, dtype=np.float32) / 255.0
    if "isnet" in model_name.lower():
        arr = (arr - 0.5) / 1.0
    else:
        mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
        std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
        arr = (arr - mean) / std
    inp = np.transpose(arr, (2, 0, 1))[None, ...].astype(np.float32)
    pred = sess.run(None, {in_name: inp})[0][0, 0]
    pmin, pmax = float(pred.min()), float(pred.max())
    norm = (pred - pmin) / max(1e-6, pmax - pmin)
    alpha_small = np.clip(norm * 255.0, 0, 255).astype(np.uint8)
    alpha_img = Image.fromarray(alpha_small, mode="L").resize((w, h), Image.Resampling.BILINEAR)
    alpha = np.asarray(alpha_img, dtype=np.uint8).copy()

    # Clamp soft tails + remove near-gray halos bordering foreground outlines
    alpha[alpha < 18] = 0
    alpha[alpha > 238] = 255
    rgb_np = np.asarray(rgb, dtype=np.int16)
    sat = rgb_np.max(axis=2) - rgb_np.min(axis=2)
    lum = rgb_np.mean(axis=2)
    edge = (alpha > 0) & (alpha < 230) & (sat < 30) & (lum > 145)
    alpha[edge] = (alpha[edge] * 0.35).astype(np.uint8)
    rgba = np.dstack([rgb_np.astype(np.uint8), alpha])
    return Image.fromarray(rgba, "RGBA")


def _cutout_opencv_fallback(img: Any) -> Any:
    """Offline Lab-distance + GrabCut + interior neutral-cavity punch + halo despill."""
    import cv2
    import numpy as np
    from PIL import Image

    rgb = np.array(img.convert("RGB"))
    h, w = rgb.shape[:2]
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)

    border = np.concatenate(
        [lab[:12, :].reshape(-1, 3), lab[-12:, :].reshape(-1, 3), lab[:, :12].reshape(-1, 3), lab[:, -12:].reshape(-1, 3)],
        axis=0,
    )
    bg_lab = np.median(border, axis=0)
    de = np.linalg.norm(lab - bg_lab, axis=2)

    sat = rgb.max(axis=2).astype(np.int16) - rgb.min(axis=2).astype(np.int16)
    lum = rgb.mean(axis=2)
    gc_mask = np.full((h, w), cv2.GC_PR_FGD, dtype=np.uint8)
    gc_mask[:10, :] = cv2.GC_BGD
    gc_mask[-10:, :] = cv2.GC_BGD
    gc_mask[:, :10] = cv2.GC_BGD
    gc_mask[:, -10:] = cv2.GC_BGD
    gc_mask[(de < 18.0) & (sat < 26)] = cv2.GC_BGD
    gc_mask[(de > 42.0) | (sat > 55)] = cv2.GC_PR_FGD

    bgd, fgd = np.zeros((1, 65), np.float64), np.zeros((1, 65), np.float64)
    cv2.grabCut(rgb, gc_mask, None, bgd, fgd, 4, cv2.GC_INIT_WITH_MASK)
    fg = np.where((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)

    # Punch enclosed interior neutral-gray/white cavities (e.g. inside DNA helix loops)
    neutral_pocket = ((sat < 20) & (lum > 115) & (de < 32.0)).astype(np.uint8) * 255
    n_lbl, labels, stats, _ = cv2.connectedComponentsWithStats(neutral_pocket, connectivity=4)
    for cid in range(1, n_lbl):
        area = int(stats[cid, cv2.CC_STAT_AREA])
        if 400 <= area <= (h * w * 0.35):
            fg[labels == cid] = 0

    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    fg = cv2.erode(fg, kernel, iterations=1)
    alpha = cv2.GaussianBlur(fg, (3, 3), 0.7)
    rgba = np.dstack([rgb, alpha])
    edge = (alpha > 0) & (alpha < 230) & (sat < 30) & (lum > 150)
    rgba[edge, 3] = (rgba[edge, 3] * 0.35).astype(np.uint8)
    return Image.fromarray(rgba, "RGBA")


def _strip_white_background(img: Any) -> Any:
    """Corner-adaptive flood-fill backup if neither ONNX nor OpenCV is importable."""
    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    visited = bytearray(w * h)
    q: deque[tuple[int, int]] = deque()

    def is_bg(r: int, g: int, b: int) -> bool:
        return (max(r, g, b) - min(r, g, b)) <= 24 and ((r + g + b) / 3.0) >= 224

    for x in range(w):
        for y in (0, h - 1):
            idx = y * w + x
            if not visited[idx] and is_bg(*px[x, y][:3]):
                visited[idx] = 1
                q.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            idx = y * w + x
            if not visited[idx] and is_bg(*px[x, y][:3]):
                visited[idx] = 1
                q.append((x, y))
    while q:
        cx, cy = q.popleft()
        px[cx, cy] = (0, 0, 0, 0)
        for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
            if 0 <= nx < w and 0 <= ny < h:
                idx = ny * w + nx
                if not visited[idx] and is_bg(*px[nx, ny][:3]):
                    visited[idx] = 1
                    q.append((nx, ny))
    return rgba


def _trim_transparent(rgba: Any, pad: int = 20) -> Any:
    bbox = rgba.getbbox()
    if not bbox:
        return rgba
    x0, y0, x1, y1 = bbox
    return rgba.crop((max(0, x0 - pad), max(0, y0 - pad), min(rgba.width, x1 + pad), min(rgba.height, y1 + pad)))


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

    kwargs: dict[str, Any] = {"torch_dtype": dtype, "use_safetensors": True, "local_files_only": offline}
    if unet is not None:
        kwargs["unet"] = unet
    if dtype.is_floating_point:
        try:
            return StableDiffusionXLPipeline.from_pretrained(base_source, variant="fp16", **kwargs)
        except Exception as exc:
            print(f"[kaggle-info] variant='fp16' load fell back to default weights: {exc}", flush=True)
    return StableDiffusionXLPipeline.from_pretrained(base_source, **kwargs)


def _build_pipeline(gpu_idx: int, sdxl_dir: Path | None, lightning_ckpt: Path | None):
    import torch
    from diffusers import EulerDiscreteScheduler, UNet2DConditionModel
    from safetensors.torch import load_file

    offline = sdxl_dir is not None
    if offline:
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["TRANSFORMERS_OFFLINE"] = "1"
    if torch.cuda.is_available():
        torch.cuda.set_device(gpu_idx)
        device = f"cuda:{gpu_idx}"
        dtype = torch.float16
    else:
        device = "cpu"
        dtype = torch.float32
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
        # Enable mild CFG (> 1.0) so NEGATIVE_PROMPT suppresses radial gray backdrops & circular frames
        steps = 6
        cfg_scale = 1.35
    else:
        pipe = _load_sdxl_base(base_source, None, dtype, offline)
        pipe.scheduler = EulerDiscreteScheduler.from_config(pipe.scheduler.config, timestep_spacing="trailing")
        steps = 18 if offline else 6
        cfg_scale = 6.5 if offline else 1.35
        if not offline:
            try:
                pipe.load_lora_weights("ByteDance/SDXL-Lightning", weight_name="sdxl_lightning_4step_lora.safetensors")
                pipe.fuse_lora()
            except Exception as exc:
                print(f"[kaggle-info] SDXL-Lightning LoRA unavailable, using {steps} steps: {exc}", flush=True)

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
    return pipe, device, steps, cfg_scale


def _apply_cutout(img: Any, seg_ctx: Any) -> tuple[Any, dict[str, float]]:
    if seg_ctx is not None:
        try:
            rgba = _cutout_onnx(img, seg_ctx)
            m = _measure_cutout_metrics(rgba)
            if _passes_cutout_gate(m):
                return rgba, m
        except Exception as exc:
            print(f"[kaggle-info] ONNX cutout error ({exc}); trying OpenCV GrabCut", flush=True)
    try:
        rgba = _cutout_opencv_fallback(img)
        return rgba, _measure_cutout_metrics(rgba)
    except Exception as exc:
        print(f"[kaggle-info] OpenCV cutout error ({exc}); using flood-fill", flush=True)
        rgba = _strip_white_background(img)
        return rgba, _measure_cutout_metrics(rgba)


def _worker_proc(
    gpu_idx: int,
    shard: list[dict[str, Any]],
    out_dir_str: str,
    sdxl_str: str | None,
    lightning_str: str | None,
    seg_onnx_str: str | None,
) -> tuple[dict[str, str], dict[str, dict[str, Any]]]:
    import torch

    out_dir = Path(out_dir_str)
    sdxl_dir = Path(sdxl_str) if sdxl_str else None
    lightning_ckpt = Path(lightning_str) if lightning_str else None
    seg_onnx = Path(seg_onnx_str) if seg_onnx_str else None

    pipe, device, steps, cfg_scale = _build_pipeline(gpu_idx, sdxl_dir, lightning_ckpt)
    seg_ctx = _load_onnx_seg_session(seg_onnx)
    manifest: dict[str, str] = {}
    quality: dict[str, dict[str, Any]] = {}

    for item in shard:
        name = str(item["name"]).strip().lower().replace(" ", "_")
        w, h = item.get("size", [1024, 1024])
        prompt, neg_prompt = build_prop_prompt(item)
        base_seed = zlib.crc32(name.encode("utf-8"))

        best_img = None
        best_metrics: dict[str, float] = {"trans_pct": 0.0, "border_opaque_pct": 1.0, "gray_opaque_pct": 1.0}
        best_score = -1.0

        attempts = 3 if item.get("cutout", True) else 1
        for attempt in range(attempts):
            seed = (base_seed + attempt * 7919) % (2**31)
            gen = torch.Generator(device=device).manual_seed(seed)
            raw_img = pipe(
                prompt=prompt,
                negative_prompt=neg_prompt,
                num_inference_steps=steps,
                guidance_scale=cfg_scale,
                width=int(w),
                height=int(h),
                generator=gen,
            ).images[0]

            if not item.get("cutout", True):
                best_img = raw_img
                best_metrics = {"trans_pct": 0.0, "border_opaque_pct": 0.0, "gray_opaque_pct": 0.0}
                break

            rgba, metrics = _apply_cutout(raw_img, seg_ctx)
            score = metrics["trans_pct"] - metrics["border_opaque_pct"] * 2.0 - max(0.0, metrics["gray_opaque_pct"] - 0.45)
            if _passes_cutout_gate(metrics):
                best_img = _trim_transparent(rgba, pad=20)
                best_metrics = metrics
                break
            if best_img is None or score > best_score:
                best_score = score
                best_img = _trim_transparent(rgba, pad=20)
                best_metrics = metrics

        fname = f"{name}.png"
        assert best_img is not None
        best_img.save(out_dir / fname, format="PNG")
        manifest[name] = fname
        quality[name] = {
            **best_metrics,
            "status": "clean" if _passes_cutout_gate(best_metrics) else "dirty",
            "seg_backend": seg_ctx[3] if seg_ctx else "opencv_grabcut",
        }
        print(f"[kaggle:{device}] saved {fname} size={best_img.size} qa={quality[name]}", flush=True)
    return manifest, quality


def main() -> None:
    _install_offline_wheels()
    import torch

    out_dir = Path("/kaggle/working/props")
    out_dir.mkdir(parents=True, exist_ok=True)
    items = _load_prompts()
    sdxl_dir, lightning_ckpt, seg_onnx = _find_offline_model_paths()
    gpus = torch.cuda.device_count()
    print(
        f"[kaggle] items={len(items)} gpus={gpus} sdxl_offline={sdxl_dir} "
        f"lightning={lightning_ckpt} seg_onnx={seg_onnx}",
        flush=True,
    )

    manifest: dict[str, str] = {}
    quality: dict[str, dict[str, Any]] = {}
    if gpus >= 2 and len(items) >= 4:
        shards = [items[0::2], items[1::2]]
        ctx = multiprocessing.get_context("spawn")
        with ctx.Pool(processes=2) as pool:
            results = pool.starmap(
                _worker_proc,
                [
                    (
                        i,
                        shard,
                        str(out_dir),
                        str(sdxl_dir) if sdxl_dir else None,
                        str(lightning_ckpt) if lightning_ckpt else None,
                        str(seg_onnx) if seg_onnx else None,
                    )
                    for i, shard in enumerate(shards)
                    if shard
                ],
            )
        for m, q in results:
            manifest.update(m)
            quality.update(q)
    else:
        manifest, quality = _worker_proc(
            0,
            items,
            str(out_dir),
            str(sdxl_dir) if sdxl_dir else None,
            str(lightning_ckpt) if lightning_ckpt else None,
            str(seg_onnx) if seg_onnx else None,
        )

    (out_dir / "manifest.json").write_text(
        json.dumps({"schema_version": 2, "props": manifest, "quality": quality}, indent=2) + "\n",
        encoding="utf-8",
    )
    (out_dir / "quality_report.json").write_text(json.dumps(quality, indent=2) + "\n", encoding="utf-8")
    print(f"[kaggle] done: {len(manifest)} props written to {out_dir}", flush=True)


if __name__ == "__main__":
    main()
