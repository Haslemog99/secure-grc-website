#!/usr/bin/env python3
"""Check title/description lengths, OG/Twitter sync, and JSON-LD parseability."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TITLE_MAX = 60
DESC_MAX = 155


def main() -> int:
    errors: list[str] = []
    pages = sorted(
        path
        for path in ROOT.rglob("*.html")
        if "private" not in path.parts and "dist" not in path.parts and "node_modules" not in path.parts
    )
    for path in pages:
        rel = path.relative_to(ROOT)
        html = path.read_text()
        title_m = re.search(r"<title>(.*?)</title>", html, re.S)
        desc_m = re.search(r'<meta name="description" content="(.*?)"', html)
        if not title_m or not desc_m:
            errors.append(f"{rel}: missing title or description")
            continue
        title = title_m.group(1)
        desc = desc_m.group(1)
        if len(title) > TITLE_MAX:
            errors.append(f"{rel}: title {len(title)} > {TITLE_MAX}: {title}")
        if len(desc) > DESC_MAX:
            errors.append(f"{rel}: description {len(desc)} > {DESC_MAX}: {desc}")

        if path.name != "404.html":
            og_title = re.search(r'<meta property="og:title" content="(.*?)"', html)
            og_desc = re.search(r'<meta property="og:description" content="(.*?)"', html)
            tw_title = re.search(r'<meta name="twitter:title" content="(.*?)"', html)
            tw_desc = re.search(r'<meta name="twitter:description" content="(.*?)"', html)
            if not og_title or og_title.group(1) != title:
                errors.append(f"{rel}: og:title out of sync")
            if not og_desc or og_desc.group(1) != desc:
                errors.append(f"{rel}: og:description out of sync")
            if not tw_title or tw_title.group(1) != title:
                errors.append(f"{rel}: twitter:title out of sync")
            if not tw_desc or tw_desc.group(1) != desc:
                errors.append(f"{rel}: twitter:description out of sync")

        for i, block in enumerate(re.findall(r'<script type="application/ld\+json">(.*?)</script>', html, re.S), 1):
            try:
                json.loads(block)
            except json.JSONDecodeError as exc:
                errors.append(f"{rel}: JSON-LD block {i} failed to parse: {exc}")

        print(f"{rel}: title={len(title)} desc={len(desc)}")

    if errors:
        print("\nFAILED")
        for err in errors:
            print(" -", err)
        return 1
    print("\nOK: titles <= 60, descriptions <= 155, OG/Twitter in sync, JSON-LD parses")
    return 0


if __name__ == "__main__":
    sys.exit(main())
