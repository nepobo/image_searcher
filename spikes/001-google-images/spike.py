#!/usr/bin/env python3
"""Spike 001 — Google Images: extract original image URLs from HTML alone.

Throwaway prototype. No production code, no tests — the live run is the test.

Exit codes:
  0 — page fetched, original URLs extracted, downloads succeeded
  2 — page fetched but no original image URLs found
  3 — blocked (consent page / unusual traffic / HTTP error)
"""
from __future__ import annotations

import argparse
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

# Classic Google Images "ou" (original url) field inside AF_initDataCallback.
OU_RE = re.compile(r'"ou"\s*:\s*"(https?:[^"]+)"')
# Generic image URL anywhere in the page (after unescaping \/).
IMG_RE = re.compile(
    r'https?://[^"\\\s\]]+?\.(?:jpg|jpeg|png|webp)(?:\?[^\s"\\]*)?', re.I
)
BLOCK_MARKERS = (
    "detected unusual traffic",
    "consent.google",
    "/sorry/",
    "captcha",
)
IMG_MAGIC = (
    (b"\xff\xd8\xff", ".jpg"),
    (b"\x89PNG\r\n\x1a\n", ".png"),
    (b"GIF87a", ".gif"),
    (b"GIF89a", ".gif"),
    (b"RIFF", ".webp"),
)


def fetch(url: str, referer: str | None = None) -> tuple[str, str, int]:
    headers = {"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"}
    if referer:
        headers["Referer"] = referer
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=30) as response:
        return response.read().decode("utf-8", "replace"), response.geturl(), response.status


def search_page(query: str) -> tuple[str, str]:
    """Fetch Google Images HTML (tbm=isch) for the query."""
    url = "https://www.google.com/search?" + urllib.parse.urlencode(
        {"q": query, "tbm": "isch", "hl": "en"}
    )
    html, final_url, status = fetch(url)
    low = html.lower()
    if any(marker in low for marker in BLOCK_MARKERS):
        raise RuntimeError(f"BLOCKED: {final_url} (HTTP {status})")
    return html, final_url


def extract_originals(html: str) -> list[str]:
    """Collect original image URLs, deduped, order preserved."""
    unescaped = html.replace("\\/", "/")
    found: list[str] = []
    seen: set[str] = set()

    def add(url: str) -> None:
        url = url.replace("\\u003d", "=").replace("\\u0026", "&").replace("\\u003d", "=")
        host = urllib.parse.urlparse(url).netloc.lower()
        # Skip Google's own UI assets and encrypted-tbn thumbnails; keep
        # googleusercontent (blogger/picasa originals) as a legitimate host.
        if "encrypted-tbn" in host:
            return
        if host.endswith("gstatic.com") or host in ("www.google.com", "google.com"):
            return
        if url not in seen:
            seen.add(url)
            found.append(url)

    for match in OU_RE.finditer(unescaped):
        add(match.group(1))
    for match in IMG_RE.finditer(unescaped):
        add(match.group(0))
    return found


def sniff_ext(data: bytes) -> str | None:
    for magic, ext in IMG_MAGIC:
        if data.startswith(magic):
            if ext == ".webp" and not (data[8:12] == b"WEBP"):
                continue
            return ext
    return None


def download(urls: list[str], out_dir: Path, want: int) -> list[Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    saved: list[Path] = []
    for url in urls:
        if len(saved) >= want:
            break
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=25) as response:
                data = response.read()
        except Exception as exc:
            print(f"  skip download {url[:90]} — {exc}", flush=True)
            continue
        ext = sniff_ext(data)
        if not ext or len(data) < 5000:
            print(f"  skip not-an-image {url[:90]} ({len(data)} bytes)", flush=True)
            continue
        path = out_dir / f"{len(saved) + 1:02d}{ext}"
        path.write_bytes(data)
        saved.append(path)
        print(f"  SAVED {path.name} ({len(data) // 1024} KB) ← {url[:100]}", flush=True)
        time.sleep(0.4)
    return saved


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("query", help="search query")
    parser.add_argument("--download", type=int, default=3, help="how many originals to download")
    parser.add_argument(
        "--out",
        default=str(Path(__file__).parent / "out"),
        help="output dir (default: ./out next to this script)",
    )
    args = parser.parse_args(argv)

    print(f"QUERY: {args.query}", flush=True)
    try:
        html, final_url = search_page(args.query)
    except Exception as exc:
        print(f"FAILED: {exc}", flush=True)
        return 3
    print(f"PAGE OK: {final_url} ({len(html)} chars)", flush=True)
    print(f"markers: unusual-traffic={'detected unusual traffic' in html.lower()} "
          f"consent={'consent.google' in html.lower()} "
          f"AF_initData={'AF_initDataCallback' in html}", flush=True)

    urls = extract_originals(html)
    print(f"EXTRACTED: {len(urls)} original URLs", flush=True)
    for url in urls[:10]:
        print(f"  {url[:130]}", flush=True)
    if not urls:
        print("VERDICT-INPUT: no original URLs in HTML", flush=True)
        return 2

    saved = download(urls, Path(args.out), args.download)
    print(f"DOWNLOADED: {len(saved)}/{args.download}", flush=True)
    return 0 if saved else 2


if __name__ == "__main__":
    sys.exit(main())
