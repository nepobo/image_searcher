#!/usr/bin/env python3
"""Download image candidates from Yandex Images into one attraction folder.

Example:
  python3 yandex_image_downloader.py "Swayambhunath Kathmandu" \
    --out-root . --folder "Сваямбунатх-Катманду" --per-type 10

Files are flat in the attraction folder. Names start with the category slug,
for example distant-01.jpg, people-01.jpg, or drone-01.webp.

With --prompts-file the categories come from a JSON file exported by the UI:
  {"attraction": "Покхара", "folder": "Покхара", "per_type": 10,
   "prompts": ["Вид издалека", "Панорама"]}
"""
from __future__ import annotations

import argparse
import html
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

YANDEX_IMAGES = "https://yandex.com/images/search"
USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
RESULT_RE = re.compile(
    r'"origUrl"\s*:\s*"(?P<image>(?:\\.|[^"\\])*)"'
    r'(?:(?!"origUrl").){0,2400}?'
    r'"snippet"\s*:\s*\{\s*"title"\s*:\s*"(?P<title>(?:\\.|[^"\\])*)"'
    r'(?:(?!"origUrl").){0,1000}?'
    r'"url"\s*:\s*"(?P<page>(?:\\.|[^"\\])*)"',
    re.DOTALL,
)

CATEGORIES = [
    ("distant", "Вид издалека", ["distant view", "long shot surroundings", "from afar landscape"]),
    ("wide", "Общий план", ["wide overall view", "courtyard surroundings", "pilgrims architecture"]),
    ("details", "Мелкие детали", ["architectural details close up", "interior carvings sculpture", "unusual angle textures"]),
    ("panorama", "Панорама", ["panoramic view", "360 panorama", "hilltop skyline view"]),
    ("people", "С людьми", ["people visitors", "pilgrims monks", "people at the site"]),
    ("animals", "С животными", ["animals wildlife", "monkeys at the site", "birds animals"]),
    ("drone", "Вид с дрона", ["drone aerial view", "bird's eye view", "aerial shot from above"]),
]

# Russian → Latin transliteration for readable filenames from user prompts.
TRANSLIT = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "shch",
    "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
}


def _json_string(value: str) -> str:
    try:
        return json.loads('"' + value + '"')
    except (json.JSONDecodeError, TypeError):
        return html.unescape(value.replace(r"\/", "/"))


def safe_folder_name(name: str) -> str:
    cleaned = str(name or "").replace("/", "-").replace("\\", "-")
    cleaned = re.sub(r'[<>:"|?*,\x00-\x1f]', "", cleaned)
    cleaned = re.sub(r"\s+", "-", cleaned.strip())
    cleaned = re.sub(r"-+", "-", cleaned).strip(".-_")
    return cleaned[:120] or "photo-search"


def slugify(text: str) -> str:
    """ASCII slug for filenames: transliterate Cyrillic, keep latin/digits."""
    lowered = str(text or "").lower()
    out = []
    for ch in lowered:
        if ch in TRANSLIT:
            out.append(TRANSLIT[ch])
        elif ch.isascii() and (ch.isalnum()):
            out.append(ch)
        else:
            out.append(" ")
    slug = re.sub(r"\s+", "-", "".join(out)).strip("-")
    slug = re.sub(r"-+", "-", slug)
    return slug[:40] or "prompt"


def load_prompts(path: str | Path) -> dict:
    """Read the prompts JSON exported by the UI."""
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    prompts = data.get("prompts")
    if not isinstance(prompts, list) or not prompts:
        raise ValueError("prompts file must contain a non-empty 'prompts' array")
    cleaned = [str(p).strip() for p in prompts if str(p).strip()]
    if not cleaned:
        raise ValueError("prompts file contains no non-empty prompts")
    data["prompts"] = cleaned
    return data


def build_category_queries(
    attraction: str, prompts: list[str] | None = None
) -> list[dict[str, object]]:
    base = str(attraction or "").strip()
    if not base:
        raise ValueError("attraction name must not be empty")
    if prompts is not None:
        used: set[str] = set()
        groups = []
        for prompt in prompts:
            slug = slugify(prompt)
            while slug in used:
                slug += "-2"
            used.add(slug)
            groups.append({
                "slug": slug,
                "label": prompt,
                "queries": [f"{base} {prompt}"],
            })
        return groups
    return [
        {"slug": slug, "label": label, "queries": [f"{base} {terms}" for terms in variants]}
        for slug, label, variants in CATEGORIES
    ]


def category_filename(slug: str, number: int, extension: str) -> str:
    ext = extension if extension.startswith(".") else "." + extension
    return f"{safe_folder_name(slug)}-{int(number):02d}{ext.lower()}"


def next_category_filename(output_dir: Path, slug: str, extension: str, limit: int) -> Path | None:
    """Find the first unused category-number name; check names only."""
    existing_stems = {path.stem for path in output_dir.iterdir() if path.is_file()}
    for number in range(1, limit + 1):
        stem = f"{safe_folder_name(slug)}-{number:02d}"
        if stem not in existing_stems:
            return output_dir / category_filename(slug, number, extension)
    return None


def fetch_url(url: str, referer: str | None = None, timeout: int = 35) -> tuple[bytes, str]:
    headers = {"User-Agent": USER_AGENT, "Accept": "*/*"}
    if referer:
        headers["Referer"] = referer
    request = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read(), response.geturl()


def search_yandex(query: str, pages: int = 1, delay: float = 0.6) -> list[dict[str, str]]:
    found = []
    for page in range(max(1, pages)):
        params = {"text": query}
        if page:
            params["p"] = str(page)
        url = YANDEX_IMAGES + "?" + urllib.parse.urlencode(params)
        try:
            body, _ = fetch_url(url)
        except urllib.error.HTTPError as exc:
            print(f"Yandex page {page + 1}: HTTP {exc.code}", flush=True)
            continue
        except Exception as exc:
            print(f"Yandex page {page + 1}: {exc}", flush=True)
            continue
        source = html.unescape(body.decode("utf-8", "replace"))
        for match in RESULT_RE.finditer(source):
            image_url = _json_string(match.group("image"))
            page_url = _json_string(match.group("page"))
            title = _json_string(match.group("title"))
            if image_url.startswith("//"):
                image_url = "https:" + image_url
            if page_url.startswith("//"):
                page_url = "https:" + page_url
            if image_url.startswith(("http://", "https://")):
                found.append({"title": title, "image_url": image_url, "page_url": page_url})
        if page + 1 < pages:
            time.sleep(delay)
    return found


def image_extension_from_url(url: str) -> str:
    suffix = Path(urllib.parse.urlparse(url).path).suffix.lower()
    if suffix in (".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"):
        return suffix
    return ".jpg"


def download_category(
    attraction: str,
    category: dict[str, object],
    output_dir: Path,
    per_type: int,
    pages: int,
) -> list[dict[str, str]]:
    slug = str(category["slug"])
    label = str(category["label"])
    saved: list[dict[str, str]] = []
    for query in category["queries"]:
        print(f"Searching [{label}]: {query}", flush=True)
        for item in search_yandex(str(query), pages=pages):
            if len(saved) >= per_type:
                break
            ext = image_extension_from_url(item["image_url"])
            target = next_category_filename(output_dir, slug, ext, per_type)
            if target is None:
                break
            # The only local duplicate guard: don't overwrite an existing filename.
            if target.exists():
                continue
            try:
                data, final_url = fetch_url(item["image_url"], referer=item.get("page_url"))
            except Exception as exc:
                print(f"SKIP fetch: {item.get('title', '')[:65]} — {exc}", flush=True)
                continue
            target.write_bytes(data)
            record = {
                "file": target.name,
                "title": item.get("title", ""),
                "view_type": label,
                "search_query": str(query),
                "image_url": item["image_url"],
                "final_image_url": final_url,
                "page_url": item.get("page_url", ""),
            }
            saved.append(record)
            print(f"SAVED {target.name}: {record['title'][:85]}", flush=True)
            time.sleep(0.25)
        if len(saved) >= per_type:
            break
    return saved


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Download Yandex Images into one attraction folder.")
    parser.add_argument("query", help="Attraction name/search phrase")
    parser.add_argument("--out-root", default=".", help="Root directory for attraction folders")
    parser.add_argument("--folder", help="Folder name; defaults to a sanitized query")
    parser.add_argument("--per-type", "--limit", dest="per_type", type=int, default=10,
                        help="Images per category (default: 10)")
    parser.add_argument("--pages", type=int, default=1, help="Yandex result pages per query (default: 1)")
    parser.add_argument("--prompts-file",
                        help="JSON file with prompts exported by the UI; overrides built-in categories")
    args = parser.parse_args(argv)
    if args.per_type < 1 or args.pages < 1:
        parser.error("--per-type and --pages must be positive integers")

    prompts: list[str] | None = None
    folder_override = args.folder
    if args.prompts_file:
        data = load_prompts(args.prompts_file)
        prompts = data["prompts"]
        if data.get("per_type"):
            args.per_type = int(data["per_type"])
        if not folder_override and data.get("folder"):
            folder_override = str(data["folder"])

    attraction_folder = Path(args.out_root).expanduser().resolve() / safe_folder_name(folder_override or args.query)
    attraction_folder.mkdir(parents=True, exist_ok=True)

    groups = build_category_queries(args.query, prompts=prompts)
    previous = {}
    metadata_path = attraction_folder / "sources.json"
    if metadata_path.is_file():
        try:
            old = json.loads(metadata_path.read_text(encoding="utf-8"))
            if old.get("query") == args.query:
                previous = {group.get("slug"): group.get("images", []) for group in old.get("categories", [])}
        except (OSError, json.JSONDecodeError):
            previous = {}

    results = []
    for category in groups:
        slug = str(category["slug"])
        saved = [item for item in previous.get(slug, []) if (attraction_folder / item.get("file", "")).is_file()]
        # Count existing files by category-prefixed filename; no content checks.
        existing_names = {p.stem for p in attraction_folder.iterdir() if p.is_file()}
        existing_count = sum(1 for n in existing_names if re.match(rf"^{re.escape(slug)}-\d+$", n))
        if existing_count < args.per_type:
            new_items = download_category(args.query, category, attraction_folder,
                                          args.per_type - existing_count, args.pages)
            saved.extend(new_items)
        results.append({
            "slug": slug,
            "label": category["label"],
            "queries": category["queries"],
            "count": min(args.per_type, max(existing_count, len(saved))),
            "expected": args.per_type,
            "images": saved,
        })
        print(f"DONE {category['label']}: {results[-1]['count']}/{args.per_type}", flush=True)

    manifest = {"query": args.query, "per_type": args.per_type, "categories": results}
    metadata_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    lines = [f"Аттракцион: {args.query}", f"Источник поиска: Yandex Images", f"Цель: {args.per_type} фото каждого типа", ""]
    for category in results:
        lines.append(f"{category['label']}: {category['count']}/{args.per_type}")
        for item in category["images"]:
            lines.extend([
                f"  {item['file']} — {item.get('title') or '(без названия)'}",
                f"    изображение: {item.get('image_url', '')}",
                f"    страница: {item.get('page_url', '')}",
            ])
        lines.append("")
    (attraction_folder / "источники.txt").write_text("\n".join(lines), encoding="utf-8")
    total = sum(category["count"] for category in results)
    print(f"Done: {total}/{len(groups) * args.per_type} images in {attraction_folder}", flush=True)
    return 0 if total else 3


if __name__ == "__main__":
    sys.exit(main())