#!/usr/bin/env python3
"""Export BiuBiu English course metadata and optionally media files.

Use only for content you own or are authorized to archive.

Examples:
  # Run these commands from the project root.

  # One episode, JSON only
  python3 scripts/export-content.py --episode 214

  # All course JSON, no media (default)
  python3 scripts/export-content.py --all

  # All course JSON plus covers/audio/video
  python3 scripts/export-content.py --all --media cover,audio,video

  # Resume an interrupted media export by running the same command again
  python3 scripts/export-content.py --all --media cover,audio,video
"""

from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import os
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

API_BASE = "https://api.biubiuenglish.com"
USER_AGENT = "BiuBiuContentExporter/1.0"


def request_json(url: str, token: str | None = None, attempts: int = 4) -> Any:
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    encoded_url = encode_url(url)
    last_error: Exception | None = None
    for attempt in range(attempts):
        try:
            req = urllib.request.Request(encoded_url, headers=headers)
            with urllib.request.urlopen(req, timeout=60) as response:
                return json.load(response)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            last_error = exc
            if attempt + 1 < attempts:
                time.sleep(2**attempt)
    raise RuntimeError(f"Request failed after {attempts} attempts: {url}: {last_error}")


def login_token(phone: str, password: str) -> str:
    body = json.dumps({"phone": phone, "password": password}).encode("utf-8")
    req = urllib.request.Request(
        f"{API_BASE}/api/auth/login",
        data=body,
        headers={"User-Agent": USER_AGENT, "Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as response:
        payload = json.load(response)
    data = unwrap(payload)
    token = data.get("token") if isinstance(data, dict) else None
    if not token:
        raise RuntimeError(f"Login succeeded without token: {payload}")
    return str(token)


def unwrap(payload: Any) -> Any:
    if isinstance(payload, dict) and "data" in payload:
        if payload.get("success") is False:
            raise RuntimeError(payload.get("message") or payload.get("error") or "API error")
        return payload["data"]
    return payload


def atomic_json(path: pathlib.Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


def extension_from_url(url: str, fallback: str) -> str:
    suffix = pathlib.Path(urllib.parse.urlparse(url).path).suffix.lower()
    return suffix if re.fullmatch(r"\.[a-z0-9]{1,8}", suffix) else fallback


def sha256_file(path: pathlib.Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def encode_url(url: str) -> str:
    """Encode URL to handle non-ASCII characters like Chinese."""
    parsed = urllib.parse.urlparse(url)
    encoded_path = urllib.parse.quote(parsed.path, safe="/:@!$&'()*+,;=-._~")
    return urllib.parse.urlunparse(parsed._replace(path=encoded_path))


def download_resumable(url: str, destination: pathlib.Path, attempts: int = 4) -> dict[str, Any]:
    destination.parent.mkdir(parents=True, exist_ok=True)
    partial = destination.with_suffix(destination.suffix + ".part")

    if destination.exists() and destination.stat().st_size > 0:
        return {
            "path": str(destination),
            "bytes": destination.stat().st_size,
            "sha256": sha256_file(destination),
            "status": "existing",
        }

    encoded_url = encode_url(url)
    last_error: Exception | None = None
    for attempt in range(attempts):
        start = partial.stat().st_size if partial.exists() else 0
        headers = {"User-Agent": USER_AGENT}
        if start:
            headers["Range"] = f"bytes={start}-"
        try:
            req = urllib.request.Request(encoded_url, headers=headers)
            with urllib.request.urlopen(req, timeout=120) as response:
                status = getattr(response, "status", response.getcode())
                # Server ignored Range: restart instead of appending duplicate bytes.
                if start and status == 200:
                    start = 0
                    partial.unlink(missing_ok=True)
                mode = "ab" if start and status == 206 else "wb"
                with partial.open(mode) as output:
                    while True:
                        chunk = response.read(1024 * 1024)
                        if not chunk:
                            break
                        output.write(chunk)
            partial.replace(destination)
            return {
                "path": str(destination),
                "bytes": destination.stat().st_size,
                "sha256": sha256_file(destination),
                "status": "downloaded",
            }
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_error = exc
            if attempt + 1 < attempts:
                time.sleep(2**attempt)
    raise RuntimeError(f"Download failed after {attempts} attempts: {url}: {last_error}")


def fetch_episode(episode: int, token: str | None) -> dict[str, Any]:
    payload = request_json(f"{API_BASE}/api/videos/episode/{episode}", token)
    data = unwrap(payload)
    if not isinstance(data, dict):
        raise RuntimeError(f"Unexpected episode response for {episode}")
    return data


def course_summary(course: dict[str, Any]) -> dict[str, Any]:
    fields = (
        "id", "episode", "title", "author", "duration", "category",
        "level", "accent", "gender", "cover", "video_url", "audio_url",
        "youtube_url", "podcast_url", "has_deep_reading",
    )
    result = {field: course.get(field) for field in fields if field in course}
    result["transcript_count"] = len(course.get("transcript") or [])
    result["vocab_count"] = len(course.get("vocab") or [])
    return result


def export_course(
    course: dict[str, Any],
    output_root: pathlib.Path,
    media_types: set[str],
) -> dict[str, Any]:
    episode = int(course["episode"])
    course_dir = output_root / "courses" / f"{episode:04d}"
    course_dir.mkdir(parents=True, exist_ok=True)

    original_urls = {
        "video": course.get("video_url"),
        "audio": course.get("audio_url"),
        "cover": course.get("cover"),
    }
    local_media: dict[str, Any] = {}
    defaults = {"video": ".mp4", "audio": ".mp3", "cover": ".webp"}
    names = {"video": "video", "audio": "audio", "cover": "cover"}

    for media_type in ("cover", "audio", "video"):
        url = original_urls.get(media_type)
        if media_type not in media_types or not url:
            continue
        suffix = extension_from_url(url, defaults[media_type])
        target = course_dir / f"{names[media_type]}{suffix}"
        print(f"  downloading {media_type}: {url}", flush=True)
        local_media[media_type] = download_resumable(url, target)

    exported = dict(course)
    exported["source_urls"] = original_urls
    if local_media:
        exported["local_media"] = local_media
    atomic_json(course_dir / "content.json", exported)

    return {
        **course_summary(course),
        "content_path": str((course_dir / "content.json").relative_to(output_root)),
        "local_media": local_media,
    }


def download_missing_media_files(output_root: pathlib.Path, media_types: set[str], workers: int) -> int:
    catalog_path = output_root / "catalog.json"
    if not catalog_path.exists():
        raise SystemExit(f"catalog.json not found: {catalog_path}")
    manifest = json.loads(catalog_path.read_text(encoding="utf-8"))
    defaults = {"video": ".mp4", "audio": ".mp3", "cover": ".webp"}
    names = {"video": "video", "audio": "audio", "cover": "cover"}

    tasks: list[tuple[int, pathlib.Path, dict[str, Any]]] = []
    for entry in manifest.get("courses") or []:
        ep = int(entry["episode"])
        cdir = output_root / "courses" / f"{ep:04d}"
        cfile = cdir / "content.json"
        if not cfile.exists():
            continue
        need = False
        for mt in media_types:
            if not any(cdir.glob(f"{names[mt]}.*")):
                need = True
                break
        if need:
            tasks.append((ep, cdir, entry))

    print(f"Missing media episodes: {len(tasks)} (types: {', '.join(sorted(media_types))})", flush=True)
    if not tasks:
        return 0

    def process_one(item: tuple[int, pathlib.Path, dict[str, Any]]) -> tuple[int, dict[str, Any], str | None]:
        ep, cdir, _ = item
        try:
            cfile = cdir / "content.json"
            data = json.loads(cfile.read_text(encoding="utf-8"))
            src = data.get("source_urls") or {
                "cover": data.get("cover"),
                "audio": data.get("audio_url"),
                "video": data.get("video_url"),
            }
            lm = dict(data.get("local_media") or {})
            for mt in ("cover", "audio", "video"):
                url = src.get(mt)
                if mt not in media_types or not url:
                    continue
                suffix = extension_from_url(url, defaults[mt])
                target = cdir / f"{names[mt]}{suffix}"
                lm[mt] = download_resumable(url, target)
            data["source_urls"] = src
            data["local_media"] = lm
            atomic_json(cfile, data)
            return ep, lm, None
        except Exception as exc:
            return ep, {}, str(exc)

    by_ep = {int(c["episode"]): c for c in manifest.get("courses") or []}
    done, failures = 0, []
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
        for ep, lm, err in ex.map(process_one, tasks):
            done += 1
            if err:
                failures.append({"episode": ep, "error": err})
                print(f"[{done}/{len(tasks)}] ep {ep} ERROR: {err}", file=sys.stderr, flush=True)
            else:
                if ep in by_ep:
                    by_ep[ep]["local_media"] = lm
                if done % 10 == 0 or done == len(tasks):
                    print(f"[{done}/{len(tasks)}] downloaded ep {ep}", flush=True)

    manifest["media_types"] = sorted(set(manifest.get("media_types") or []) | media_types)
    manifest["exported_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    manifest["failures"] = failures
    atomic_json(catalog_path, manifest)
    print(f"Media download finished: {len(tasks) - len(failures)} ok, {len(failures)} failed", flush=True)
    return 1 if failures else 0


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Export authorized BiuBiu English course content")
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--episode", type=int, help="Export one episode")
    target.add_argument("--all", action="store_true", help="Export all episodes")
    target.add_argument("--download-missing-media", action="store_true", help="Download missing cover/audio/video for existing local content.json files")
    parser.add_argument("--output", default="data/content", help="Output directory")
    parser.add_argument(
        "--media",
        default="",
        help="Comma-separated media types: cover,audio,video. Empty means JSON only.",
    )
    parser.add_argument("--workers", type=int, default=6, help="Concurrent metadata requests (default: 6)")
    parser.add_argument("--incremental", action="store_true", help="Only fetch episodes missing from existing catalog.json")
    parser.add_argument("--token", default=os.environ.get("BIUBIU_TOKEN"), help="Optional bearer token")
    parser.add_argument("--phone", default=os.environ.get("BIUBIU_PHONE"), help="Login phone (env BIUBIU_PHONE)")
    parser.add_argument("--password", default=os.environ.get("BIUBIU_PASSWORD"), help="Login password (env BIUBIU_PASSWORD)")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    media_types = {x.strip().lower() for x in args.media.split(",") if x.strip()}
    unknown = media_types - {"cover", "audio", "video"}
    if unknown:
        raise SystemExit(f"Unknown media types: {', '.join(sorted(unknown))}")

    output_root = pathlib.Path(args.output).resolve()
    output_root.mkdir(parents=True, exist_ok=True)

    if args.download_missing_media:
        wanted = media_types or {"cover", "audio", "video"}
        return download_missing_media_files(output_root, wanted, max(1, args.workers))

    token = args.token
    if not token and args.phone and args.password:
        print("Logging in to fetch bearer token...", flush=True)
        token = login_token(args.phone, args.password)

    list_payload = request_json(f"{API_BASE}/api/videos/summary", token)
    listing = unwrap(list_payload)
    if not isinstance(listing, list):
        raise RuntimeError("Unexpected /api/videos/summary response")
    atomic_json(output_root / "source-catalog.json", list_payload)

    existing_by_ep: dict[int, dict[str, Any]] = {}
    catalog_path = output_root / "catalog.json"
    if args.incremental and catalog_path.exists():
        old_manifest = json.loads(catalog_path.read_text(encoding="utf-8"))
        for entry in old_manifest.get("courses") or []:
            ep_num = int(entry["episode"])
            existing_by_ep[ep_num] = entry

    if args.episode is not None:
        episodes = [args.episode]
    else:
        all_eps = sorted({int(item["episode"]) for item in listing})
        episodes = [ep for ep in all_eps if ep not in existing_by_ep] if args.incremental else all_eps

    print(f"API courses: {len(listing)}; existing: {len(existing_by_ep)}; todo: {len(episodes)}", flush=True)
    print(f"Output: {output_root}")
    print(f"Media: {', '.join(sorted(media_types)) if media_types else 'JSON only (CDN links)'}")

    details: dict[int, dict[str, Any]] = {}
    if episodes:
        with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as executor:
            futures = {executor.submit(fetch_episode, ep, token): ep for ep in episodes}
            for future in concurrent.futures.as_completed(futures):
                ep = futures[future]
                details[ep] = future.result()
                print(f"  metadata {ep}: transcript={len(details[ep].get('transcript') or [])}, vocab={len(details[ep].get('vocab') or [])}", flush=True)

    merged: dict[int, dict[str, Any]] = dict(existing_by_ep)
    failures: list[dict[str, Any]] = []
    for index, episode in enumerate(sorted(details), 1):
        print(f"[{index}/{len(details)}] episode {episode}", flush=True)
        try:
            merged[episode] = export_course(details[episode], output_root, media_types)
        except Exception as exc:  # Continue so one broken file does not discard the export.
            failures.append({"episode": episode, "error": str(exc)})
            print(f"  ERROR: {exc}", file=sys.stderr)

    catalog = sorted(merged.values(), key=lambda x: int(x["episode"]), reverse=True)
    manifest = {
        "source": API_BASE,
        "exported_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "course_count": len(catalog),
        "media_types": sorted(media_types),
        "courses": catalog,
        "failures": failures,
    }
    atomic_json(catalog_path, manifest)
    print(f"Done: added {len(details) - len(failures)}, total {len(catalog)} course(s), {len(failures)} failure(s)")
    print(f"Catalog: {catalog_path}")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
