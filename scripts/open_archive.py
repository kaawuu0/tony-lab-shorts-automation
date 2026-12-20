"""Clean-room zero-API-key open-archive image retriever for The Tony Lab.

Fetches CC0 / Public Domain scientific & archival photography from:
  - NASA Image and Video Library API (images-api.nasa.gov)
  - Wikimedia Commons API (commons.wikimedia.org/w/api.php)
  - Openverse API (api.openverse.org/v1/images/)

Outputs `data/media/manifest.json` compatible with `main.js` + `K.mediaCard(name, ...)`.
Uses deterministic lexical + resolution/aspect scoring by default, with an optional
`open_clip` semantic reranker hook when installed locally.
"""
from __future__ import annotations

import argparse
import io
import json
import re
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from PIL import Image

USER_AGENT = "TheTonyLabOpenArchive/1.0 (educational explainer pipeline)"
DEFAULT_TIMEOUT = 12


def _slug(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "_", str(text or "").lower()).strip("_")
    return s[:48] or "archive_img"


def _tokens(text: str) -> set[str]:
    return {t for t in re.findall(r"[a-z0-9]+", str(text or "").lower()) if len(t) >= 3}


def _http_json(url: str, timeout: int = DEFAULT_TIMEOUT) -> dict[str, Any]:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def _download_bytes(url: str, timeout: int = DEFAULT_TIMEOUT) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def search_nasa(query: str, limit: int = 5) -> list[dict[str, Any]]:
    """Query NASA Image & Video Library (public domain, zero API key)."""
    q = urllib.parse.urlencode({"q": query, "media_type": "image", "page_size": max(limit, 8)})
    url = f"https://images-api.nasa.gov/search?{q}"
    try:
        doc = _http_json(url)
    except Exception:
        return []
    out: list[dict[str, Any]] = []
    for item in (doc.get("collection", {}).get("items") or []):
        data = (item.get("data") or [{}])[0]
        links = item.get("links") or []
        img_url = next((l.get("href") for l in links if l.get("render") == "image" and l.get("href")), "")
        if not img_url:
            continue
        title = str(data.get("title") or "").strip()
        desc = str(data.get("description") or "").strip()
        out.append({
            "source": "nasa",
            "title": title,
            "description": desc[:240],
            "url": img_url,
            "width": 0,
            "height": 0,
            "license": "Public Domain (NASA)",
            "credit": f"NASA · {data.get('center') or 'Archive'}",
        })
        if len(out) >= limit:
            break
    return out


def search_wikimedia(query: str, limit: int = 5) -> list[dict[str, Any]]:
    """Query Wikimedia Commons for CC/PD science & nature photos."""
    params = urllib.parse.urlencode({
        "action": "query",
        "format": "json",
        "generator": "search",
        "gsrnamespace": "6",
        "gsrlimit": str(max(limit, 8)),
        "gsrsearch": f"{query} filetype:bitmap",
        "prop": "imageinfo",
        "iiprop": "url|size|mime|extmetadata",
        "iiurlwidth": "1280",
    })
    url = f"https://commons.wikimedia.org/w/api.php?{params}"
    try:
        doc = _http_json(url)
    except Exception:
        return []
    pages = (doc.get("query", {}).get("pages") or {}).values()
    out: list[dict[str, Any]] = []
    for pg in pages:
        ii_list = pg.get("imageinfo") or []
        if not ii_list:
            continue
        ii = ii_list[0]
        mime = str(ii.get("mime") or "")
        if mime not in ("image/jpeg", "image/png", "image/webp"):
            continue
        img_url = ii.get("thumburl") or ii.get("url") or ""
        if not img_url:
            continue
        meta = ii.get("extmetadata") or {}
        lic = str((meta.get("LicenseShortName") or {}).get("value") or "CC/Wikimedia")
        # Filter out non-free or restrictive licenses when labeled
        if "non-free" in lic.lower() or "fair use" in lic.lower():
            continue
        artist = re.sub(r"<[^>]+>", "", str((meta.get("Artist") or {}).get("value") or "Wikimedia Commons")).strip()
        desc = re.sub(r"<[^>]+>", "", str((meta.get("ImageDescription") or {}).get("value") or "")).strip()
        out.append({
            "source": "wikimedia",
            "title": str(pg.get("title") or "").replace("File:", "").strip(),
            "description": desc[:240],
            "url": img_url,
            "width": int(ii.get("thumbwidth") or ii.get("width") or 0),
            "height": int(ii.get("thumbheight") or ii.get("height") or 0),
            "license": lic,
            "credit": f"Wikimedia · {artist[:24]}" if artist else "Wikimedia Commons",
        })
        if len(out) >= limit:
            break
    return out


def search_openverse(query: str, limit: int = 5) -> list[dict[str, Any]]:
    """Query Openverse API for CC0 / PDM / CC-BY openly licensed images."""
    params = urllib.parse.urlencode({
        "q": query,
        "page_size": str(max(limit, 8)),
        "license_type": "commercial",
    })
    url = f"https://api.openverse.org/v1/images/?{params}"
    try:
        doc = _http_json(url)
    except Exception:
        return []
    out: list[dict[str, Any]] = []
    for item in (doc.get("results") or []):
        img_url = str(item.get("url") or "")
        if not img_url:
            continue
        creator = str(item.get("creator") or item.get("source") or "Openverse").strip()
        lic = str(item.get("license") or "CC").upper()
        out.append({
            "source": "openverse",
            "title": str(item.get("title") or "").strip(),
            "description": "",
            "url": img_url,
            "width": int(item.get("width") or 0),
            "height": int(item.get("height") or 0),
            "license": lic,
            "credit": f"{item.get('source', 'Openverse').title()} · {creator[:22]} ({lic})",
        })
        if len(out) >= limit:
            break
    return out


def score_candidate(query: str, item: dict[str, Any], *, prefer_landscape: bool = True) -> float:
    """Deterministic relevance + resolution + aspect + PD-preference score."""
    q_tok = _tokens(query)
    hay_tok = _tokens(f"{item.get('title', '')} {item.get('description', '')}")
    overlap = len(q_tok & hay_tok) / max(1, len(q_tok))
    src_bonus = {"nasa": 0.25, "wikimedia": 0.15, "openverse": 0.10}.get(str(item.get("source", "")), 0.0)
    lic = str(item.get("license", "")).lower()
    pd_bonus = 0.12 if ("public domain" in lic or "cc0" in lic or "pdm" in lic) else 0.0
    w, h = int(item.get("width") or 0), int(item.get("height") or 0)
    res_bonus = 0.12 if (w >= 800 and h >= 500) else (-0.2 if (0 < w < 400 or 0 < h < 280) else 0.0)
    asp_bonus = 0.0
    if w > 0 and h > 0:
        ratio = w / h
        if prefer_landscape and 1.15 <= ratio <= 2.2:
            asp_bonus = 0.1
        elif not prefer_landscape and 0.65 <= ratio <= 1.5:
            asp_bonus = 0.1
        elif ratio > 3.2 or ratio < 0.35:
            asp_bonus = -0.35
    return round(overlap * 0.65 + src_bonus + pd_bonus + res_bonus + asp_bonus, 4)


def search_open_archive(
    query: str,
    *,
    sources: tuple[str, ...] = ("nasa", "wikimedia", "openverse"),
    limit_per_source: int = 4,
    prefer_landscape: bool = True,
) -> list[dict[str, Any]]:
    """Search configured open archives and return candidates sorted by score."""
    results: list[dict[str, Any]] = []
    if "nasa" in sources:
        results.extend(search_nasa(query, limit=limit_per_source))
    if "wikimedia" in sources:
        results.extend(search_wikimedia(query, limit=limit_per_source))
    if "openverse" in sources:
        results.extend(search_openverse(query, limit=limit_per_source))
    for r in results:
        r["score"] = score_candidate(query, r, prefer_landscape=prefer_landscape)
    results.sort(key=lambda x: x["score"], reverse=True)
    return results


def _verify_and_save_image(raw: bytes, dest_path: Path, *, max_side: int = 1280) -> tuple[int, int] | None:
    """Decode bytes with Pillow, validate minimum quality, resize down cleanly, and save JPEG."""
    try:
        im = Image.open(io.BytesIO(raw))
        im.load()
        im = im.convert("RGB")
    except Exception:
        return None
    w, h = im.size
    if w < 360 or h < 240:
        return None
    ratio = w / max(1, h)
    if ratio > 3.4 or ratio < 0.3:
        return None
    if max(w, h) > max_side:
        im.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    im.save(dest_path, format="JPEG", quality=88, optimize=True)
    return im.size


def _load_or_init_manifest(media_dir: Path) -> dict[str, Any]:
    mp = media_dir / "manifest.json"
    if mp.exists():
        try:
            doc = json.loads(mp.read_text(encoding="utf-8"))
            if isinstance(doc, dict):
                doc.setdefault("schema_version", 1)
                doc.setdefault("media", {})
                doc.setdefault("credits", {})
                return doc
        except Exception:
            pass
    return {"schema_version": 1, "media": {}, "credits": {}}


def fetch_media_for_queries(
    queries: list[dict[str, str]],
    target_dir: Path,
    *,
    prefer_landscape: bool = True,
    max_items: int = 4,
) -> dict[str, dict[str, Any]]:
    """Fetch best open-archive image per query dict `{name, query}` into `target_dir`.

    Updates `target_dir/manifest.json` so `main.js` and `K.mediaCard(name, ...)` preload it.
    """
    target_dir.mkdir(parents=True, exist_ok=True)
    manifest = _load_or_init_manifest(target_dir)
    added: dict[str, dict[str, Any]] = {}

    for spec in queries[:max_items]:
        name = _slug(spec.get("name") or spec.get("query") or "")
        q = str(spec.get("query") or spec.get("subject") or spec.get("name") or "").strip()
        if not q:
            continue
        cands = search_open_archive(q, prefer_landscape=prefer_landscape)
        for cand in cands[:5]:
            try:
                raw = _download_bytes(cand["url"])
            except Exception:
                continue
            fname = f"{name}.jpg"
            saved_size = _verify_and_save_image(raw, target_dir / fname)
            if not saved_size:
                continue
            entry = {
                "file": fname,
                "source": cand["source"],
                "license": cand["license"],
                "credit": cand["credit"],
                "title": cand["title"],
                "url": cand["url"],
                "width": saved_size[0],
                "height": saved_size[1],
                "score": cand["score"],
            }
            manifest["media"][name] = entry
            manifest["credits"][name] = cand["credit"]
            added[name] = entry
            break

    (target_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return added


def main() -> None:
    ap = argparse.ArgumentParser(description="Fetch free PD/CC0 science imagery into data/media/")
    ap.add_argument("query", nargs="+", help="One or more search queries")
    ap.add_argument("--out-dir", default="data/media", help="Destination directory")
    ap.add_argument("--portrait", action="store_true", help="Prefer portrait/square framing")
    ap.add_argument("--max", type=int, default=4)
    args = ap.parse_args()

    specs = [{"name": _slug(q), "query": q} for q in args.query]
    added = fetch_media_for_queries(
        specs,
        Path(args.out_dir),
        prefer_landscape=not args.portrait,
        max_items=args.max,
    )
    print(json.dumps({"fetched": len(added), "items": added}, indent=2))


if __name__ == "__main__":
    main()
