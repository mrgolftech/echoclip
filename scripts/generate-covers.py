#!/usr/bin/env python3
"""
Generate custom 16:9 WebP course covers (cover-custom.webp) from local video.mp4.

Strategy (Scheme B + Subtitle-Guided + Person-in-Frame Priority):
1. Read content.json transcript cues to locate active speaking moments (avoiding
   intro/outro title cards and cut boundaries), prioritizing cues whose context
   suggests speaker/on-camera moments.
2. Fast-seek with ffmpeg to extract candidate frames across the video.
3. Score each candidate using Pillow + NumPy:
   - Person/face-in-frame score (YCbCr+RGB skin mask + multi-scale integral-image
     face-box detector with background-ring contrast & internal texture check)
   - Sharpness (gradient energy / Laplacian variance, rejects motion blur)
   - Exposure & contrast (rejects black/dark/washed-out frames)
   - Colorfulness (Hasler-Susstrunk metric)
   - Dissimilarity from original cover.webp (avoids duplicating original cover)
4. Save the highest-scoring frame as cover-custom.webp (original cover.webp untouched)
   and optionally render a side-by-side comparison contact sheet.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import io
import json
import math
import os
import re
import subprocess
import sys
import threading
import time
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import List, Optional, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageFont

os.environ.setdefault("OPENCV_LOG_LEVEL", "ERROR")
try:
    import cv2
except ImportError:
    cv2 = None

DEFAULT_COURSES_DIR = Path("data/content/courses")
DEFAULT_YUNET_MODEL = Path(__file__).resolve().parent / "models" / "face_detection_yunet_2023mar.onnx"
DEFAULT_WIDTH = 960
DEFAULT_QUALITY = 82
DEFAULT_TRIM_TOP = 0.10
DEFAULT_TRIM_BOTTOM = 0.10
DEFAULT_TRIM_SIDE = 0.08
DEFAULT_TRIM_MARGIN = 0.08

_THREAD_LOCAL = threading.local()

SPEAKER_HINTS = (
    "博主", "说话人", "主持人", "出镜", "镜头", "演示", "介绍", "讲述",
    "表情", "笑着", "开心", "对话", "采访", "访谈", "街头", "自拍", "对着",
)


@dataclass
class CandidateScore:
    ts: float
    total: float
    face_score: float
    sharpness: float
    exposure: float
    colorfulness: float
    diff_from_orig: float
    skin_ratio: float
    cue_text: str = ""


@dataclass
class EpisodeResult:
    ep: str
    status: str
    chosen_ts: float = 0.0
    duration: float = 0.0
    total_score: float = 0.0
    face_score: float = 0.0
    diff_from_orig: float = 0.0
    sharpness: float = 0.0
    cue_text: str = ""
    output_path: str = ""
    output_bytes: int = 0
    candidates_tried: int = 0
    error: str = ""


def probe_duration(video_path: Path) -> float:
    cmd = [
        "ffprobe", "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        str(video_path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
    if res.returncode != 0:
        raise RuntimeError(f"ffprobe failed: {res.stderr.strip()}")
    val = res.stdout.strip().splitlines()[0]
    return max(0.0, float(val))


def extract_frame_pil(video_path: Path, ts: float, width: int = 0) -> Optional[Image.Image]:
    vf_args = ["-vf", f"scale={width}:-2"] if width > 0 else []
    cmd = [
        "ffmpeg", "-hide_banner", "-loglevel", "error",
        "-ss", f"{max(0.0, ts):.3f}",
        "-i", str(video_path),
        "-frames:v", "1",
        *vf_args,
        "-f", "image2pipe", "-vcodec", "png", "pipe:1",
    ]
    res = subprocess.run(cmd, capture_output=True, timeout=30)
    if res.returncode != 0 or not res.stdout:
        return None
    return Image.open(io.BytesIO(res.stdout)).convert("RGB")


def select_candidate_timestamps(
    content_json: Path, duration: float, num_candidates: int = 10
) -> List[Tuple[float, str]]:
    """Pick candidate (timestamp, cue_text) pairs guided by transcript cues."""
    if duration <= 0:
        return []
    lo = min(duration * 0.08, 4.0)
    hi = max(lo + 1.0, duration * 0.90)
    if duration < 10.0:
        lo, hi = duration * 0.12, duration * 0.88

    cues = []
    if content_json.exists():
        try:
            data = json.loads(content_json.read_text(encoding="utf-8"))
            raw_transcript = data.get("transcript") or []
            for item in raw_transcript:
                st = float(item.get("start", 0) or 0)
                en = float(item.get("end", st) or st)
                mid = st + (en - st) * 0.45
                if mid < lo or mid > hi:
                    continue
                span = max(0.0, en - st)
                ctx = ""
                analysis = item.get("analysis")
                if isinstance(analysis, dict):
                    ctx = str(analysis.get("context") or "")
                text = str(item.get("text") or "").strip()
                hint_bonus = sum(1 for h in SPEAKER_HINTS if h in ctx)
                # Prefer longer active speaking cues with on-camera context hints
                weight = min(span, 6.0) * 0.5 + hint_bonus * 1.5
                cues.append((mid, weight, text[:60]))
        except Exception:
            cues = []

    selected: List[Tuple[float, str]] = []
    if cues:
        # Partition [lo, hi] into num_candidates time buckets and pick best cue per bucket
        step = (hi - lo) / num_candidates
        for i in range(num_candidates):
            b_lo = lo + i * step
            b_hi = b_lo + step
            in_bucket = [c for c in cues if b_lo <= c[0] < b_hi]
            if in_bucket:
                best = max(in_bucket, key=lambda x: x[1])
                selected.append((best[0], best[2]))
            else:
                selected.append((b_lo + step * 0.5, ""))
    else:
        for frac in np.linspace(0.12, 0.86, num_candidates):
            selected.append((float(duration * frac), ""))

    # Deduplicate timestamps closer than 1.2s
    deduped: List[Tuple[float, str]] = []
    for ts, txt in sorted(selected, key=lambda x: x[0]):
        if not deduped or abs(ts - deduped[-1][0]) >= 1.2:
            deduped.append((ts, txt))
    return deduped


def compute_face_person_score(arr_rgb: np.ndarray) -> Tuple[float, float]:
    """
    Estimate likelihood that a clear person/face is in the frame.
    arr_rgb: uint8 array of shape (H, W, 3), expected ~ (90, 160, 3).
    Returns (face_score in [0, 1], total_skin_ratio).
    """
    h, w, _ = arr_rgb.shape
    r = arr_rgb[:, :, 0].astype(np.float32)
    g = arr_rgb[:, :, 1].astype(np.float32)
    b = arr_rgb[:, :, 2].astype(np.float32)

    # YCbCr conversion (BT.601)
    y = 0.299 * r + 0.587 * g + 0.114 * b
    cb = 128.0 - 0.168736 * r - 0.331264 * g + 0.5 * b
    cr = 128.0 + 0.5 * r - 0.418688 * g - 0.081312 * b

    # Inclusive skin mask (covers light to deep skin tones under varied lighting)
    skin_ycbcr = (y > 42) & (y < 245) & (cb >= 77) & (cb <= 127) & (cr >= 133) & (cr <= 175)
    skin_rgb = (r > 55) & (g > 28) & (b > 18) & (r > g) & (r > b) & ((r - g) > 8) & ((np.maximum(np.maximum(r, g), b) - np.minimum(np.minimum(r, g), b)) > 12)
    skin = (skin_ycbcr & skin_rgb).astype(np.float32)

    total_skin_ratio = float(skin.mean())
    if total_skin_ratio < 0.004:
        return 0.0, total_skin_ratio

    # Integral image for fast multi-scale box sums
    integ = np.zeros((h + 1, w + 1), dtype=np.float32)
    integ[1:, 1:] = np.cumsum(np.cumsum(skin, axis=0), axis=1)

    # Luminance gradient magnitude for internal facial feature texture
    gx = np.abs(np.diff(y, axis=1, prepend=y[:, :1]))
    gy = np.abs(np.diff(y, axis=0, prepend=y[:1, :]))
    grad = gx + gy
    grad_integ = np.zeros((h + 1, w + 1), dtype=np.float32)
    grad_integ[1:, 1:] = np.cumsum(np.cumsum(grad, axis=0), axis=1)

    def box_mean(ii: np.ndarray, y0: int, x0: int, y1: int, x1: int) -> float:
        y0c, x0c = max(0, y0), max(0, x0)
        y1c, x1c = min(h, y1), min(w, x1)
        area = max(1, (y1c - y0c) * (x1c - x0c))
        return float(ii[y1c, x1c] - ii[y0c, x1c] - ii[y1c, x0c] + ii[y0c, x0c]) / area

    # Search portrait-proportioned face boxes in upper/middle region
    best_box_score = 0.0
    # Focus on y in [4%, 72%], x in [10%, 90%]
    y_min, y_max = int(h * 0.04), int(h * 0.72)
    x_min, x_max = int(w * 0.10), int(w * 0.90)

    for bw in (12, 18, 26, 36, 48):
        bh = int(round(bw * 1.25))
        if bh >= (y_max - y_min) or bw >= (x_max - x_min):
            continue
        stride = max(3, bw // 4)
        for yy in range(y_min, y_max - bh + 1, stride):
            for xx in range(x_min, x_max - bw + 1, stride):
                inner_skin = box_mean(integ, yy, xx, yy + bh, xx + bw)
                if inner_skin < 0.36:
                    continue
                # Outer ring contrast: reject flat beige walls/doors
                pad_x = max(4, bw // 2)
                pad_y = max(4, bh // 2)
                outer_skin = box_mean(integ, yy - pad_y, xx - pad_x, yy + bh + pad_y, xx + bw + pad_x)
                contrast = max(0.0, inner_skin - outer_skin)
                if contrast < 0.08:
                    continue
                # Internal texture: faces have eyes/brows/mouth edges (not smooth wall)
                inner_grad = box_mean(grad_integ, yy, xx, yy + bh, xx + bw)
                if inner_grad < 6.0:
                    continue
                tex_factor = min(1.0, (inner_grad - 5.0) / 22.0)
                # Prefer medium-to-close-up faces (bw 18..40) and upper-center composition
                size_factor = min(1.0, bw / 24.0)
                cx = (xx + bw * 0.5) / w
                cy = (yy + bh * 0.5) / h
                # Mild composition bonus near center / rule-of-thirds upper half
                comp_bonus = 1.0 - 0.35 * abs(cx - 0.5) - 0.30 * abs(cy - 0.36)
                score = min(1.0, inner_skin * 0.85) * min(1.0, contrast * 2.4) * tex_factor * (0.65 + 0.35 * size_factor) * comp_bonus
                if score > best_box_score:
                    best_box_score = score

    # Penalize frames where >45% of entire image is skin-toned (warm indoor wall/wood)
    if total_skin_ratio > 0.45:
        best_box_score *= max(0.2, 1.0 - (total_skin_ratio - 0.45) * 2.0)

    return float(min(1.0, best_box_score * 1.35)), total_skin_ratio


def compute_image_diff(img_a: np.ndarray, img_b: Optional[np.ndarray]) -> float:
    """Return dissimilarity in [0, 1] between two small RGB arrays (higher = more different)."""
    if img_b is None:
        return 1.0
    a = img_a.astype(np.float32) / 255.0
    b = img_b.astype(np.float32) / 255.0
    # Pixel L1 distance
    l1 = float(np.mean(np.abs(a - b)))
    # Coarse 16-bin per-channel color histogram distance
    hist_dist = 0.0
    for c in range(3):
        ha, _ = np.histogram(a[:, :, c], bins=16, range=(0.0, 1.0), density=True)
        hb, _ = np.histogram(b[:, :, c], bins=16, range=(0.0, 1.0), density=True)
        hist_dist += float(np.sum(np.abs(ha - hb)) / 32.0)
    hist_dist /= 3.0
    # Combine; typical different shots have l1 ~ 0.15-0.40, hist_dist ~ 0.25-0.75
    return float(min(1.0, l1 * 2.2 + hist_dist * 0.65))


def get_yunet_detector(model_path: Optional[Path], width: int, height: int):
    if cv2 is None or model_path is None or not model_path.exists():
        return None
    key = str(model_path.resolve())
    det = getattr(_THREAD_LOCAL, "yunet_det", None)
    det_key = getattr(_THREAD_LOCAL, "yunet_key", None)
    if det is None or det_key != key:
        det = cv2.FaceDetectorYN.create(key, "", (width, height), 0.55, 0.3, 5000)
        _THREAD_LOCAL.yunet_det = det
        _THREAD_LOCAL.yunet_key = key
        _THREAD_LOCAL.yunet_size = (width, height)
    elif getattr(_THREAD_LOCAL, "yunet_size", None) != (width, height):
        det.setInputSize((width, height))
        _THREAD_LOCAL.yunet_size = (width, height)
    return det


def compute_face_yunet_score(img: Image.Image, model_path: Optional[Path]) -> Tuple[float, float]:
    """
    Detect real human faces using OpenCV YuNet (ONNX).
    Returns (face_score in [0, 1], max_face_area_ratio).
    """
    arr = np.asarray(img.resize((320, 180), Image.Resampling.BILINEAR), dtype=np.uint8)
    h, w, _ = arr.shape
    det = get_yunet_detector(model_path, w, h)
    if det is None:
        small = np.asarray(img.resize((160, 90), Image.Resampling.BILINEAR), dtype=np.uint8)
        return compute_face_person_score(small)

    bgr = np.ascontiguousarray(arr[:, :, ::-1])
    _, faces = det.detect(bgr)
    if faces is None or len(faces) == 0:
        return 0.0, 0.0

    best_score = 0.0
    best_area = 0.0
    for f in faces:
        x, y, bw, bh = float(f[0]), float(f[1]), float(f[2]), float(f[3])
        conf = float(f[14])
        if bw <= 2 or bh <= 2 or conf < 0.55:
            continue
        area_ratio = (bw * bh) / float(w * h)
        h_ratio = bh / float(h)
        # Prefer clearly visible medium-to-close-up faces; down-weight tiny background faces
        if h_ratio < 0.06:
            size_factor = 0.25
        elif h_ratio < 0.14:
            size_factor = 0.45 + 0.45 * ((h_ratio - 0.06) / 0.08)
        elif h_ratio <= 0.58:
            size_factor = 0.90 + 0.10 * min(1.0, (h_ratio - 0.14) / 0.20)
        else:
            size_factor = max(0.75, 1.0 - (h_ratio - 0.58))

        cx = (x + bw * 0.5) / float(w)
        cy = (y + bh * 0.5) / float(h)
        # Composition: prefer upper-center, penalize heavily clipped edge faces
        comp = 1.0 - 0.30 * abs(cx - 0.5) - 0.25 * abs(cy - 0.38)
        if x < 2 or y < 2 or (x + bw) > (w - 2) or (y + bh) > (h - 2):
            comp *= 0.85

        # Mild frontal-face bonus from eye/nose landmarks
        eye_dx = abs(float(f[6]) - float(f[4])) / max(1.0, bw)
        frontal = 0.88 + 0.12 * min(1.0, eye_dx / 0.42)

        score = conf * size_factor * max(0.4, comp) * frontal
        if score > best_score:
            best_score = score
            best_area = area_ratio

    return float(min(1.0, best_score)), float(best_area)


def score_frame(
    img: Image.Image,
    orig_small: Optional[np.ndarray],
    ts: float,
    cue_text: str,
    yunet_model: Optional[Path] = None,
) -> CandidateScore:
    small = np.asarray(img.resize((160, 90), Image.Resampling.BILINEAR), dtype=np.uint8)
    gray = (0.299 * small[:, :, 0] + 0.587 * small[:, :, 1] + 0.114 * small[:, :, 2]).astype(np.float32)

    # 1. Sharpness via Laplacian variance on medium resolution (320x180)
    med = np.asarray(img.resize((320, 180), Image.Resampling.BILINEAR).convert("L"), dtype=np.float32)
    lap = (
        -4.0 * med[1:-1, 1:-1]
        + med[:-2, 1:-1] + med[2:, 1:-1]
        + med[1:-1, :-2] + med[1:-1, 2:]
    )
    lap_var = float(np.var(lap))
    sharpness = float(min(1.0, math.log1p(lap_var) / math.log1p(900.0)))

    # 2. Exposure & contrast
    mean_luma = float(np.mean(gray))
    std_luma = float(np.std(gray))
    # Ideal mean_luma around 75..185, std_luma >= 35
    if mean_luma < 25 or mean_luma > 235 or std_luma < 12:
        exposure = 0.05
    else:
        luma_ok = 1.0 - min(1.0, abs(mean_luma - 125.0) / 115.0) * 0.6
        contrast_ok = min(1.0, std_luma / 52.0)
        exposure = float(0.45 * luma_ok + 0.55 * contrast_ok)

    # 3. Colorfulness (Hasler & Susstrunk)
    r = small[:, :, 0].astype(np.float32)
    g = small[:, :, 1].astype(np.float32)
    b = small[:, :, 2].astype(np.float32)
    rg = r - g
    yb = 0.5 * (r + g) - b
    std_root = math.sqrt(float(np.var(rg) + np.var(yb)))
    mean_root = math.sqrt(float(np.mean(rg) ** 2 + np.mean(yb) ** 2))
    cf_raw = std_root + 0.3 * mean_root
    colorfulness = float(min(1.0, cf_raw / 85.0))

    # 4. Person / Face in frame (YuNet real face detector with fallback)
    face_score, face_area = compute_face_yunet_score(img, yunet_model)

    # 5. Difference from original cover.webp
    diff_from_orig = compute_image_diff(small, orig_small)

    # Weighted total: strongly reward real face in frame + distinct from original + sharp + well-exposed
    total = (
        0.48 * face_score
        + 0.19 * sharpness
        + 0.14 * exposure
        + 0.07 * colorfulness
        + 0.12 * diff_from_orig
    )
    # Hard penalties for near-duplicate of original cover or black/blurry frames
    if diff_from_orig < 0.20:
        total -= 0.42 * (0.20 - diff_from_orig) / 0.20
    if exposure < 0.2:
        total -= 0.40
    if sharpness < 0.25:
        total -= 0.25

    return CandidateScore(
        ts=round(ts, 2),
        total=round(total, 4),
        face_score=round(face_score, 4),
        sharpness=round(sharpness, 4),
        exposure=round(exposure, 4),
        colorfulness=round(colorfulness, 4),
        diff_from_orig=round(diff_from_orig, 4),
        skin_ratio=round(face_area, 4),
        cue_text=cue_text,
    )


def crop_16_9(img: Image.Image, target_w: int, trim_margin: float = DEFAULT_TRIM_MARGIN) -> Image.Image:
    w, h = img.size
    if 0.0 < trim_margin < 0.25:
        scale = trim_margin / DEFAULT_TRIM_MARGIN
        mx = int(round(w * min(0.22, DEFAULT_TRIM_SIDE * scale)))
        mt = int(round(h * min(0.25, DEFAULT_TRIM_TOP * scale)))
        mb = int(round(h * min(0.20, DEFAULT_TRIM_BOTTOM * scale)))
        if (w - 2 * mx) >= 64 and (h - mt - mb) >= 36:
            img = img.crop((mx, mt, w - mx, h - mb))
            w, h = img.size
    target_ratio = 16.0 / 9.0
    cur_ratio = w / max(1, h)
    if abs(cur_ratio - target_ratio) > 0.02:
        if cur_ratio > target_ratio:
            new_w = int(round(h * target_ratio))
            left = (w - new_w) // 2
            img = img.crop((left, 0, left + new_w, h))
        else:
            new_h = int(round(w / target_ratio))
            # Bias crop slightly toward upper third to keep faces
            top = max(0, int((h - new_h) * 0.35))
            img = img.crop((0, top, w, top + new_h))
    target_h = int(round(target_w * 9 / 16))
    if img.size != (target_w, target_h):
        img = img.resize((target_w, target_h), Image.Resampling.LANCZOS)
    return img


def process_episode(
    ep_dir: Path,
    width: int,
    quality: int,
    num_candidates: int,
    manual_ts: Optional[float] = None,
    yunet_model: Optional[Path] = DEFAULT_YUNET_MODEL,
    skip_existing: bool = False,
    trim_margin: float = DEFAULT_TRIM_MARGIN,
    retrim_existing: bool = False,
) -> EpisodeResult:
    ep = ep_dir.name
    video_path = ep_dir / "video.mp4"
    orig_cover = ep_dir / "cover.webp"
    content_json = ep_dir / "content.json"
    out_path = ep_dir / "cover-custom.webp"

    if retrim_existing and out_path.exists() and out_path.stat().st_size > 1024:
        try:
            with Image.open(out_path) as im:
                trimmed = crop_16_9(im.convert("RGB"), width, trim_margin=trim_margin)
            tmp_path = ep_dir / f".cover-custom.{os.getpid()}.{threading.get_ident()}.tmp"
            try:
                trimmed.save(tmp_path, format="WEBP", quality=quality, method=4)
                os.replace(tmp_path, out_path)
            finally:
                if tmp_path.exists():
                    try:
                        tmp_path.unlink()
                    except OSError:
                        pass
            return EpisodeResult(ep=ep, status="ok", output_path=str(out_path), output_bytes=out_path.stat().st_size)
        except Exception as exc:
            return EpisodeResult(ep=ep, status="error", error=str(exc))

    if skip_existing and manual_ts is None and out_path.exists():
        try:
            sz = out_path.stat().st_size
            if sz > 1024:
                return EpisodeResult(
                    ep=ep,
                    status="skipped",
                    output_path=str(out_path),
                    output_bytes=sz,
                )
        except OSError:
            pass

    if not video_path.exists():
        return EpisodeResult(ep=ep, status="missing_video", error=f"missing {video_path}")

    try:
        duration = probe_duration(video_path)
        orig_small = None
        if orig_cover.exists():
            with Image.open(orig_cover) as oi:
                orig_small = np.asarray(oi.convert("RGB").resize((160, 90), Image.Resampling.BILINEAR), dtype=np.uint8)

        if manual_ts is not None:
            candidates = [(min(max(0.0, manual_ts), max(0.0, duration - 0.2)), "manual")]
        else:
            candidates = select_candidate_timestamps(content_json, duration, num_candidates=num_candidates)

        best_score: Optional[CandidateScore] = None
        best_ts = 0.0
        tried = 0

        # Stage 1: fast low-res extraction (320px wide) for scoring
        for ts, cue_text in candidates:
            frame = extract_frame_pil(video_path, ts, width=320)
            if frame is None:
                continue
            tried += 1
            sc = score_frame(frame, orig_small, ts, cue_text, yunet_model=yunet_model)
            if best_score is None or sc.total > best_score.total:
                best_score = sc
                best_ts = ts

        if best_score is None:
            return EpisodeResult(ep=ep, status="extract_failed", duration=duration, error="no frames extracted")

        # Stage 2: extract chosen frame at full/target resolution and save WebP
        full_frame = extract_frame_pil(video_path, best_ts, width=0)
        if full_frame is None:
            return EpisodeResult(ep=ep, status="extract_failed", duration=duration, error="final frame extract failed")

        final_img = crop_16_9(full_frame, width, trim_margin=trim_margin)
        tmp_path = ep_dir / f".cover-custom.{os.getpid()}.{threading.get_ident()}.tmp"
        try:
            final_img.save(tmp_path, format="WEBP", quality=quality, method=4)
            os.replace(tmp_path, out_path)
        finally:
            if tmp_path.exists():
                try:
                    tmp_path.unlink()
                except OSError:
                    pass
        size_bytes = out_path.stat().st_size

        return EpisodeResult(
            ep=ep,
            status="ok",
            chosen_ts=best_score.ts,
            duration=round(duration, 2),
            total_score=best_score.total,
            face_score=best_score.face_score,
            diff_from_orig=best_score.diff_from_orig,
            sharpness=best_score.sharpness,
            cue_text=best_score.cue_text,
            output_path=str(out_path),
            output_bytes=size_bytes,
            candidates_tried=tried,
        )
    except Exception as exc:
        return EpisodeResult(ep=ep, status="error", error=str(exc))


def render_comparison_sheet(courses_dir: Path, results: List[EpisodeResult], sheet_path: Path) -> None:
    """Render a side-by-side (Left: Original cover.webp | Right: New cover-custom.webp) contact sheet."""
    ok_results = [r for r in results if r.status == "ok"]
    if not ok_results:
        return

    thumb_w, thumb_h = 384, 216
    pad = 14
    header_h = 34
    pair_gap = 10
    row_h = thumb_h + header_h + pad
    cols = 2 if len(ok_results) > 5 else 1
    rows = math.ceil(len(ok_results) / cols)
    cell_w = thumb_w * 2 + pair_gap + pad * 2
    canvas_w = cols * cell_w + pad
    canvas_h = rows * row_h + 48

    canvas = Image.new("RGB", (canvas_w, canvas_h), (18, 20, 26))
    draw = ImageDraw.Draw(canvas)
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 15)
        font_title = ImageFont.truetype("C:/Windows/Fonts/msyhbd.ttc", 20)
    except Exception:
        font = ImageFont.load_default()
        font_title = font

    draw.text(
        (pad, 12),
        f"EchoClip Cover Comparison (Left: Original | Right: New Scheme B + YuNet Face)  [{len(ok_results)} eps]",
        fill=(240, 244, 250),
        font=font_title,
    )

    for idx, r in enumerate(ok_results):
        col = idx % cols
        row = idx // cols
        ox = pad + col * cell_w
        oy = 48 + row * row_h

        label = (
            f"EP {r.ep} | t={r.chosen_ts:.1f}s/{r.duration:.0f}s | "
            f"face={r.face_score:.2f} | diff={r.diff_from_orig:.2f} | total={r.total_score:.2f}"
        )
        draw.text((ox, oy + 6), label, fill=(210, 224, 245), font=font)

        ep_dir = courses_dir / r.ep
        orig_p = ep_dir / "cover.webp"
        new_p = ep_dir / "cover-custom.webp"

        if orig_p.exists():
            with Image.open(orig_p) as im:
                canvas.paste(im.convert("RGB").resize((thumb_w, thumb_h), Image.Resampling.LANCZOS), (ox, oy + header_h))
        if new_p.exists():
            with Image.open(new_p) as im:
                canvas.paste(im.convert("RGB").resize((thumb_w, thumb_h), Image.Resampling.LANCZOS), (ox + thumb_w + pair_gap, oy + header_h))

        # Subtle tags
        draw.rectangle([ox + 6, oy + header_h + 6, ox + 64, oy + header_h + 26], fill=(0, 0, 0))
        draw.text((ox + 12, oy + header_h + 7), "ORIG", fill=(200, 200, 200), font=font)
        nx = ox + thumb_w + pair_gap
        draw.rectangle([nx + 6, oy + header_h + 6, nx + 64, oy + header_h + 26], fill=(22, 119, 255))
        draw.text((nx + 14, oy + header_h + 7), "NEW", fill=(255, 255, 255), font=font)

    sheet_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(sheet_path, format="JPEG", quality=88)


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Generate custom course covers from local video.mp4")
    p.add_argument("--courses-dir", type=Path, default=DEFAULT_COURSES_DIR)
    p.add_argument("--sample", type=int, default=0, help="Process N evenly spaced sample episodes")
    p.add_argument("--eps", type=str, default="", help="Comma-separated episode numbers, e.g. 1,100,352")
    p.add_argument("--all", action="store_true", help="Process all episodes")
    p.add_argument("--ep", type=int, default=0, help="Single episode number (use with --at)")
    p.add_argument("--at", type=float, default=None, help="Manual timestamp in seconds for --ep")
    p.add_argument("--candidates", type=int, default=12, help="Candidate frames per episode")
    p.add_argument("--yunet-model", type=Path, default=DEFAULT_YUNET_MODEL, help="Path to YuNet ONNX model")
    p.add_argument("--width", type=int, default=DEFAULT_WIDTH)
    p.add_argument("--quality", type=int, default=DEFAULT_QUALITY)
    p.add_argument("--trim-margin", type=float, default=DEFAULT_TRIM_MARGIN, help="Border crop ratio per side to remove corner watermarks (default 0.075)")
    p.add_argument("--retrim-existing", action="store_true", help="Trim border watermark margin from existing cover-custom.webp files in place")
    p.add_argument("--workers", type=int, default=6)
    p.add_argument("--skip-existing", action="store_true", help="Skip episodes that already have a valid non-empty cover-custom.webp")
    p.add_argument("--sheet", type=Path, default=None, help="Optional comparison contact sheet output path")
    p.add_argument("--report", type=Path, default=None, help="Optional JSON report output path")
    return p.parse_args()


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    args = parse_args()
    courses_dir: Path = args.courses_dir
    if not courses_dir.is_dir():
        print(f"ERROR: courses dir not found: {courses_dir}", file=sys.stderr)
        return 1

    all_dirs = sorted([d for d in courses_dir.iterdir() if d.is_dir() and re.fullmatch(r"\d{4}", d.name)])
    if not all_dirs:
        print(f"ERROR: no episode directories found in {courses_dir}", file=sys.stderr)
        return 1

    target_dirs: List[Path] = []
    if args.ep > 0:
        ep_name = f"{args.ep:04d}"
        d = courses_dir / ep_name
        if not d.is_dir():
            print(f"ERROR: episode dir not found: {d}", file=sys.stderr)
            return 1
        target_dirs = [d]
    elif args.eps:
        wanted = {f"{int(x.strip()):04d}" for x in args.eps.split(",") if x.strip()}
        target_dirs = [d for d in all_dirs if d.name in wanted]
    elif args.sample > 0:
        n = min(args.sample, len(all_dirs))
        indices = sorted({int(round(i)) for i in np.linspace(0, len(all_dirs) - 1, n)})
        target_dirs = [all_dirs[i] for i in indices]
    elif args.all:
        target_dirs = all_dirs
    else:
        print("ERROR: specify --sample N, --eps ..., --all, or --ep N [--at SEC]", file=sys.stderr)
        return 1

    t0 = time.perf_counter()
    total_targets = len(target_dirs)
    results: List[EpisodeResult] = []
    done_count = 0

    def record_progress(r: EpisodeResult) -> None:
        nonlocal done_count
        done_count += 1
        if total_targets > 10 and (done_count % 20 == 0 or done_count == total_targets or r.status not in ("ok", "skipped")):
            dt = time.perf_counter() - t0
            print(f"[{done_count}/{total_targets}] EP {r.ep} {r.status} (face={r.face_score:.2f}, total={r.total_score:.2f}, {dt:.1f}s)", flush=True)

    if total_targets == 1 or args.workers <= 1:
        for d in target_dirs:
            r = process_episode(d, args.width, args.quality, args.candidates, args.at, args.yunet_model, args.skip_existing, args.trim_margin, args.retrim_existing)
            results.append(r)
            record_progress(r)
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
            futs = {
                ex.submit(process_episode, d, args.width, args.quality, args.candidates, None, args.yunet_model, args.skip_existing, args.trim_margin, args.retrim_existing): d.name
                for d in target_dirs
            }
            for fut in concurrent.futures.as_completed(futs):
                r = fut.result()
                results.append(r)
                record_progress(r)
    results.sort(key=lambda r: r.ep)
    elapsed = time.perf_counter() - t0

    ok = [r for r in results if r.status == "ok"]
    skipped = [r for r in results if r.status == "skipped"]
    failed = [r for r in results if r.status not in ("ok", "skipped")]
    no_face = [r for r in ok if r.face_score <= 0.0]

    if args.sheet and ok:
        render_comparison_sheet(courses_dir, results, args.sheet)
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(
            json.dumps(
                {
                    "elapsed_sec": round(elapsed, 2),
                    "total": len(results),
                    "ok": len(ok),
                    "skipped": len(skipped),
                    "no_face_ok": len(no_face),
                    "failed": len(failed),
                    "results": [asdict(r) for r in results],
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )

    print(f"DONE: {len(ok)} ok ({len(no_face)} without face), {len(skipped)} skipped, {len(failed)} failed / {len(results)} total in {elapsed:.2f}s", flush=True)
    if total_targets <= 25:
        for r in results:
            if r.status == "ok":
                print(
                    f"  EP {r.ep} | t={r.chosen_ts:6.2f}s/{r.duration:6.1f}s | "
                    f"face={r.face_score:.2f} | diff={r.diff_from_orig:.2f} | "
                    f"sharp={r.sharpness:.2f} | total={r.total_score:.2f} | "
                    f"{r.output_bytes/1024:.1f}KB | cue={r.cue_text}"
                )
            elif r.status == "skipped":
                print(f"  EP {r.ep} | SKIPPED ({r.output_bytes/1024:.1f}KB)")
            else:
                print(f"  EP {r.ep} | FAILED ({r.status}): {r.error}")
    elif failed:
        for r in failed:
            print(f"  EP {r.ep} | FAILED ({r.status}): {r.error}")
    if args.sheet and ok:
        print(f"SHEET: {args.sheet.resolve()}")
    if args.report:
        print(f"REPORT: {args.report.resolve()}")
    return 0 if not failed else 2


if __name__ == "__main__":
    raise SystemExit(main())
