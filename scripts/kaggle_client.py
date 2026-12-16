"""Automated Kaggle GPU batch client for The Tony Lab.

Pushes kaggle/prop_gen to Kaggle (`T4x2`), polls until complete, downloads transparent
PNG props + manifest.json, and merges them into assets/props/ (or a target project dir).
Gracefully no-ops if KAGGLE_USERNAME / KAGGLE_KEY are absent or Kaggle quota/queue fails.
"""
from __future__ import annotations

import base64
import json
import os
import random
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
KERNEL_TEMPLATE_DIR = ROOT / "kaggle" / "prop_gen"
REPO_PROPS_DIR = ROOT / "assets" / "props"


def kaggle_configured() -> bool:
    """Return True if Kaggle credentials exist in env or ~/.kaggle/."""
    if os.environ.get("KAGGLE_USERNAME", "").strip() and os.environ.get("KAGGLE_KEY", "").strip():
        return True
    has_user = bool(os.environ.get("KAGGLE_USERNAME", "").strip())
    if os.environ.get("KAGGLE_API_TOKEN", "").strip() and (has_user or (Path.home() / ".kaggle" / "kaggle.json").exists()):
        return True
    return (Path.home() / ".kaggle" / "kaggle.json").exists()


def _ensure_kaggle_auth() -> str:
    kdir = Path.home() / ".kaggle"
    kdir.mkdir(parents=True, exist_ok=True)

    token = os.environ.get("KAGGLE_API_TOKEN", "").strip()
    if token:
        tok_path = kdir / "access_token"
        tok_path.write_text(token, encoding="utf-8")
        try:
            os.chmod(tok_path, 0o600)
        except Exception:
            pass

    user = os.environ.get("KAGGLE_USERNAME", "").strip()
    key = os.environ.get("KAGGLE_KEY", "").strip()
    kjson = kdir / "kaggle.json"
    if user and key:
        kjson.write_text(json.dumps({"username": user, "key": key}), encoding="utf-8")
        try:
            os.chmod(kjson, 0o600)
        except Exception:
            pass
        return user
    if kjson.exists():
        data = json.loads(kjson.read_text(encoding="utf-8"))
        file_user = str(data.get("username", "")).strip()
        if user or file_user:
            return user or file_user
    if user:
        return user
    raise RuntimeError("Kaggle credentials not configured")


def merge_props_into(src_dir: Path, dst_dir: Path) -> list[str]:
    """Copy PNG props from src_dir into dst_dir and merge manifest.json."""
    dst_dir.mkdir(parents=True, exist_ok=True)
    man_path = dst_dir / "manifest.json"
    existing: dict[str, str] = {}
    if man_path.exists():
        try:
            existing = dict(json.loads(man_path.read_text(encoding="utf-8")).get("props") or {})
        except Exception:
            existing = {}

    added: list[str] = []
    src_man = src_dir / "manifest.json"
    src_props = src_dir / "props" if (src_dir / "props").is_dir() else src_dir
    if src_man.exists():
        entries = (json.loads(src_man.read_text(encoding="utf-8")).get("props") or {})
    elif (src_props / "manifest.json").exists():
        entries = (json.loads((src_props / "manifest.json").read_text(encoding="utf-8")).get("props") or {})
    else:
        entries = {p.stem: p.name for p in src_props.glob("*.png")}

    for key, rel in entries.items():
        src_file = src_props / Path(str(rel)).name
        if src_file.exists() and src_file.stat().st_size > 1000:
            shutil.copy2(src_file, dst_dir / src_file.name)
            norm = re.sub(r"[^a-z0-9_-]+", "", str(key).lower())
            existing[norm] = src_file.name
            added.append(norm)

    man_path.write_text(json.dumps({"props": existing}, indent=2) + "\n", encoding="utf-8")
    return added


def run_prop_batch(
    prompts: list[dict[str, Any]] | None = None,
    *,
    target_dir: Path = REPO_PROPS_DIR,
    timeout_sec: int | None = None,
    enable_internet: bool | None = None,
    model_sources: list[str] | None = None,
    dataset_sources: list[str] | None = None,
) -> list[str]:
    """Push Kaggle GPU job, wait for completion, download & merge props. Non-fatal on failure."""
    if timeout_sec is None:
        timeout_sec = int(os.environ.get("KAGGLE_TIMEOUT_SEC", "1500") or 1500)
    if not kaggle_configured():
        print("[kaggle] KAGGLE_USERNAME/KAGGLE_KEY not set; skipping GPU prop batch.", flush=True)
        return []
    if shutil.which("kaggle") is None:
        print("[kaggle] 'kaggle' CLI not installed; skipping GPU prop batch.", flush=True)
        return []

    username = _ensure_kaggle_auth()
    slug = os.environ.get("KAGGLE_KERNEL_SLUG", "tony-lab-prop-gen").strip() or "tony-lab-prop-gen"
    kernel_id = f"{username}/{slug}"

    with tempfile.TemporaryDirectory(prefix="tony-kaggle-") as td:
        work = Path(td)
        meta = json.loads((KERNEL_TEMPLATE_DIR / "kernel-metadata.json").read_text(encoding="utf-8"))
        meta["id"] = kernel_id
        # Kaggle derives initial kernel URL slug from `title`, so match `slug` to avoid 403/404 on poll.
        meta["title"] = slug
        if enable_internet is not None:
            meta["enable_internet"] = bool(enable_internet)
        elif os.environ.get("KAGGLE_ENABLE_INTERNET", "").strip().lower() in ("1", "true", "yes"):
            meta["enable_internet"] = True
        if model_sources:
            meta["model_sources"] = model_sources
        elif os.environ.get("KAGGLE_MODEL_SOURCES", "").strip():
            meta["model_sources"] = [s.strip() for s in os.environ["KAGGLE_MODEL_SOURCES"].split(",") if s.strip()]
        if dataset_sources:
            meta["dataset_sources"] = dataset_sources
        elif os.environ.get("KAGGLE_DATASET_SOURCES", "").strip():
            meta["dataset_sources"] = [s.strip() for s in os.environ["KAGGLE_DATASET_SOURCES"].split(",") if s.strip()]

        (work / "kernel-metadata.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
        script_txt = (KERNEL_TEMPLATE_DIR / "generate_props.py").read_text(encoding="utf-8")
        if prompts:
            b64 = base64.b64encode(json.dumps(prompts).encode("utf-8")).decode("ascii")
            script_txt = script_txt.replace('"__PROMPTS_B64__"', f'"{b64}"', 1)
        (work / "generate_props.py").write_text(script_txt, encoding="utf-8")

        push_out = ""
        push_ok = False
        for attempt in range(3):
            try:
                push = subprocess.run(
                    ["kaggle", "kernels", "push", "-p", str(work)],
                    capture_output=True,
                    text=True,
                    check=False,
                    timeout=120,
                )
                push_out = ((push.stdout or "") + "\n" + (push.stderr or "")).strip()
                if push.returncode == 0:
                    push_ok = True
                    break
            except subprocess.TimeoutExpired:
                push_out = "kaggle kernels push timed out after 120s"
            print(f"[kaggle] push attempt {attempt + 1}/3 failed: {push_out}", flush=True)
            if attempt < 2:
                time.sleep(5 * (attempt + 1))
        if not push_ok:
            print(f"[kaggle] push failed (non-fatal fallback active): {push_out}", flush=True)
            return []
        m_url = re.search(r"kaggle\.com/code/([A-Za-z0-9_-]+/[A-Za-z0-9_-]+)", push_out)
        if m_url:
            kernel_id = m_url.group(1)
        print(f"[kaggle] pushed {kernel_id}; polling status...", flush=True)

    return poll_and_fetch_kernel(kernel_id, target_dir=target_dir, timeout_sec=timeout_sec)


def poll_and_fetch_kernel(
    kernel_id: str,
    *,
    target_dir: Path = REPO_PROPS_DIR,
    timeout_sec: int | None = None,
) -> list[str]:
    """Poll an active Kaggle kernel (resilient to transient SSL/HTTP blips) and merge PNG outputs."""
    if timeout_sec is None:
        timeout_sec = int(os.environ.get("KAGGLE_TIMEOUT_SEC", "1500") or 1500)
    deadline = time.time() + timeout_sec
    completed = False
    consecutive_net_errs = 0
    while time.time() < deadline:
        time.sleep(20)
        try:
            st = subprocess.run(
                ["kaggle", "kernels", "status", kernel_id],
                capture_output=True,
                text=True,
                check=False,
                timeout=45,
            )
            out = (st.stdout or st.stderr or "").strip()
        except subprocess.TimeoutExpired:
            out = "timeout polling kaggle kernels status"
        print(f"[kaggle] status: {out}", flush=True)
        low = out.lower()
        if "kernelworkerstatus.complete" in low or ('"complete"' in low and "status" in low):
            completed = True
            break
        if any(
            term in low
            for term in (
                "kernelworkerstatus.error",
                "kernelworkerstatus.cancel",
                "kernelworkerstatus.failed",
                "permission 'kernels.get' was denied",
            )
        ):
            print(f"[kaggle] kernel failed: {out}", flush=True)
            return []
        if any(net in low for net in ("ssl", "eof", "connection", "timeout", "max retries", "502", "503")):
            consecutive_net_errs += 1
            if consecutive_net_errs >= 8:
                print(f"[kaggle] aborting after {consecutive_net_errs} consecutive network/timeout errors.", flush=True)
                return []
            time.sleep(min(60.0, 10.0 * consecutive_net_errs) + random.uniform(0, 5))
        else:
            consecutive_net_errs = 0

    if not completed:
        print("[kaggle] timed out waiting for kernel; falling back to vector bank.", flush=True)
        return []

    with tempfile.TemporaryDirectory(prefix="tony-kaggle-dl-") as td:
        dl_dir = Path(td) / "out"
        dl_ok = False
        dl_err = ""
        for attempt in range(5):
            try:
                dl = subprocess.run(
                    ["kaggle", "kernels", "output", kernel_id, "-p", str(dl_dir)],
                    capture_output=True,
                    text=True,
                    check=False,
                    timeout=180,
                )
                if dl.returncode == 0 or list(dl_dir.rglob("*.png")):
                    dl_ok = True
                    break
                dl_err = (dl.stderr or dl.stdout or "").strip()
            except subprocess.TimeoutExpired:
                dl_err = "kaggle kernels output timed out after 180s"
            print(f"[kaggle] output download attempt {attempt + 1}/5 failed: {dl_err}", flush=True)
            if attempt < 4:
                time.sleep(5 * (attempt + 1))
        if not dl_ok:
            print(f"[kaggle] output download failed: {dl_err}", flush=True)
            return []

        added = merge_props_into(dl_dir, target_dir)
        print(f"[kaggle] merged {len(added)} studio PNG props into {target_dir}: {added}", flush=True)
        return added


if __name__ == "__main__":
    raw_prompts = os.environ.get("KAGGLE_PROMPTS_JSON", "").strip()
    parsed = json.loads(raw_prompts) if raw_prompts else None
    run_prop_batch(parsed)
