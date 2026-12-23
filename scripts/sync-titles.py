#!/usr/bin/env python3
"""
Incremental course title & author override manager for EchoClip.

Maintains a version-controlled override dictionary at scripts/title-overrides.json
so that:
  1. Original CDN titles stay untouched in data/content/courses/*/content.json
     (and in SQLite videos.original_title when migrated).
  2. Future incremental CDN syncs (export-content.py + npm --prefix server run seed)
     automatically preserve all existing overridden titles and author mappings.
  3. Newly synced episodes without overrides can be listed via --list-pending,
     added to scripts/title-overrides.json, and applied via --apply.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DB = PROJECT_ROOT / "data" / "biubiu.db"
DEFAULT_OVERRIDES = Path(__file__).resolve().parent / "title-overrides.json"


def load_overrides(path: Path) -> tuple[dict[str, str], dict[str, str]]:
    if not path.exists():
        return {}, {}
    data = json.loads(path.read_text(encoding="utf-8"))
    titles = {str(k): str(v).strip() for k, v in (data.get("titles") or {}).items() if str(v).strip()}
    authors = {str(k): str(v).strip() for k, v in (data.get("author_overrides") or {}).items() if str(v).strip()}
    return titles, authors


def ensure_original_title_column(con: sqlite3.Connection) -> None:
    cols = {row[1] for row in con.execute("PRAGMA table_info(videos)").fetchall()}
    if "original_title" not in cols:
        con.execute("ALTER TABLE videos ADD COLUMN original_title TEXT")
        con.execute("UPDATE videos SET original_title = title WHERE original_title IS NULL")


def apply_overrides(db_path: Path, overrides_path: Path, dry_run: bool = False) -> dict:
    titles, author_map = load_overrides(overrides_path)
    con = sqlite3.connect(str(db_path))
    try:
        if not dry_run:
            ensure_original_title_column(con)
        cols = {row[1] for row in con.execute("PRAGMA table_info(videos)").fetchall()}
        has_source_ep = "source_episode" in cols
        sql = (
            "SELECT id, episode, COALESCE(source_episode, episode), title, author FROM videos ORDER BY episode ASC"
            if has_source_ep
            else "SELECT id, episode, episode, title, author FROM videos ORDER BY episode ASC"
        )
        rows = con.execute(sql).fetchall()
        title_updated = 0
        author_updated = 0
        pending = []
        for vid, ep, source_ep, cur_title, cur_author in rows:
            ep_key = str(source_ep)
            new_title = titles.get(ep_key)
            if new_title:
                if new_title != cur_title:
                    if not dry_run:
                        con.execute("UPDATE videos SET title = ? WHERE id = ?", (new_title, vid))
                    title_updated += 1
            else:
                pending.append({"ep": ep, "source_ep": source_ep, "title": cur_title, "author": cur_author})

            if cur_author:
                clean_author = cur_author.lstrip("\ufeff").strip()
                mapped_author = author_map.get(clean_author, clean_author)
                if mapped_author != cur_author:
                    if not dry_run:
                        con.execute("UPDATE videos SET author = ? WHERE id = ?", (mapped_author, vid))
                    author_updated += 1
        if not dry_run:
            con.commit()
        return {
            "total": len(rows),
            "overridden": len(rows) - len(pending),
            "title_updated": title_updated,
            "author_updated": author_updated,
            "pending_count": len(pending),
            "pending": pending,
        }
    finally:
        con.close()


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description="Apply or inspect incremental EchoClip title overrides")
    p.add_argument("--db", type=Path, default=DEFAULT_DB)
    p.add_argument("--overrides", type=Path, default=DEFAULT_OVERRIDES)
    p.add_argument("--apply", action="store_true", help="Apply title & author overrides to SQLite DB")
    p.add_argument("--list-pending", action="store_true", help="List episodes not yet in title-overrides.json")
    p.add_argument("--check", action="store_true", help="Dry-run check of override coverage")
    args = p.parse_args()

    if not args.db.exists():
        print(f"ERROR: database not found: {args.db}", file=sys.stderr)
        return 1

    dry_run = not args.apply
    res = apply_overrides(args.db, args.overrides, dry_run=dry_run)
    if args.list_pending:
        print(json.dumps(res["pending"], ensure_ascii=False, indent=2))
        return 0

    mode = "APPLIED" if args.apply else "CHECK"
    print(
        f"{mode}: total={res['total']} overridden={res['overridden']} "
        f"title_updated={res['title_updated']} author_updated={res['author_updated']} "
        f"pending={res['pending_count']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
