#!/usr/bin/env python3
"""Test fixture: pretends to be the downloader, writes a fake manifest."""
import json
import sys
from pathlib import Path


def main() -> int:
    query = sys.argv[1]
    args = dict(zip(sys.argv[2::2], sys.argv[3::2]))
    out_root = Path(args.get("--out-root", "."))
    prompts_file = Path(args["--prompts-file"])
    data = json.loads(prompts_file.read_text(encoding="utf-8"))
    folder = out_root / data.get("folder", "photo-search")
    folder.mkdir(parents=True, exist_ok=True)
    categories = []
    for prompt in data["prompts"]:
        slug = "fixture-prompt"
        jpg = folder / f"{slug}-01.jpg"
        # Minimal valid-looking JPEG magic + padding.
        jpg.write_bytes(b"\xff\xd8\xff\xe0" + b"0" * 200)
        categories.append({
            "slug": slug,
            "label": prompt,
            "count": 1,
            "expected": data.get("per_type", 10),
            "images": [{"file": jpg.name, "title": f"fake for {query}", "view_type": prompt}],
        })
    (folder / "sources.json").write_text(
        json.dumps({"query": query, "categories": categories}, ensure_ascii=False),
        encoding="utf-8",
    )
    print(f"FIXTURE wrote {len(categories)} categories to {folder}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
