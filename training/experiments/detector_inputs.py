"""Experiment: does cropping to the pattern, or ball-color classes, improve the detector?

Builds four datasets from the labeler's output (fixtures-private/labels/), trains each
from YOLO26n, and scores them all the same way on the held-out clip:

    full-416   whole frame, one class "ball" (the current setup; the baseline)
    crop-416   a square crop around the clip's juggling area, one class "ball"
    crop-320   the same crop at a smaller input (faster in the browser)
    color-416  whole frame, classes red / green / blue / unknown (identity from the model)

Scoring: predictions (score >= 0.25) are matched to labeled boxes greedily by IoU >= 0.5.
Reported: recall, precision, F1, mean IoU and center error of the matches (in video
pixels), and for color-416 how often a matched ball gets its labeled color.

The crop stands in for the pattern box (SPEC 3.2): a CROP_PX square centered on the median
ball position of the clip, clamped to the frame; training crops are jittered so the model
doesn't learn one position. Labeled balls whose center falls outside the crop are dropped
from that variant (they're counted, since the full frame would still see them).

Everything stays in fixtures-private/ (SPEC D12): datasets/exp-<variant>/ and
runs/exp-<variant>/. No ONNX export, so fixtures-private/models/ is never touched.

    python training/experiments/detector_inputs.py --val A2
    python training/experiments/detector_inputs.py --val A2 --only crop-416 --epochs 50
"""

from __future__ import annotations

import argparse
import json
import math
import os
import random
import shutil
import statistics
import sys
import time
from pathlib import Path

os.environ["YOLO_OFFLINE"] = "1"  # before ultralytics is imported: no analytics, no downloads

REPO = Path(__file__).resolve().parents[2]
FIXTURES = REPO / "fixtures-private"
LABELS = FIXTURES / "labels"
WEIGHTS = REPO / "training" / "weights"
CROP_PX = 720
JITTER_PX = 80
COLOR_CLASSES = ["red", "green", "blue", "unknown"]
VARIANTS = {
    "full-416": {"crop": False, "classes": "ball", "imgsz": 416},
    "crop-416": {"crop": True, "classes": "ball", "imgsz": 416},
    "crop-320": {"crop": True, "classes": "ball", "imgsz": 320},
    "color-416": {"crop": False, "classes": "color", "imgsz": 416},
}


def frame_key(t_sec: float) -> str:
    """Same as frameKey() in src/labeler/labels.ts."""
    return str(math.floor(t_sec * 1e6 + 0.5)).zfill(10)


def crop_window(clip_boxes: list[dict], width: int, height: int, dx: int = 0, dy: int = 0):
    """CROP_PX square around the median ball center, shifted by (dx, dy), inside the frame."""
    cx = statistics.median((b["x1"] + b["x2"]) / 2 for b in clip_boxes) + dx
    cy = statistics.median((b["y1"] + b["y2"]) / 2 for b in clip_boxes) + dy
    side = min(CROP_PX, width, height)
    x0 = int(min(max(cx - side / 2, 0), width - side))
    y0 = int(min(max(cy - side / 2, 0), height - side))
    return x0, y0, side


def build(variant: str, val: list[str], seed: int = 0) -> tuple[Path, dict]:
    import cv2

    cfg = VARIANTS[variant]
    out = FIXTURES / "datasets" / f"exp-{variant}"
    shutil.rmtree(out, ignore_errors=True)
    for split in ("train", "val"):
        (out / "images" / split).mkdir(parents=True)
        (out / "labels" / split).mkdir(parents=True)
    rng = random.Random(seed)
    stats = {"train": 0, "val": 0, "dropped_val_boxes": 0, "val_boxes": 0}
    gt: dict[str, list[dict]] = {}  # val image name -> boxes in that image's pixels
    for label_file in sorted(LABELS.glob("*.json")):
        data = json.loads(label_file.read_text(encoding="utf-8"))
        if not data["frames"]:
            continue
        split = "val" if any(v in data["clip"] for v in val) else "train"
        width, height = int(data["videoWidthPx"]), int(data["videoHeightPx"])
        clip_boxes = [b for f in data["frames"] for b in f["boxes"]]
        for frame in data["frames"]:
            src = LABELS / label_file.stem / f"{frame_key(frame['tSec'])}.jpg"
            image = cv2.imread(str(src))
            if image is None:
                continue
            x0, y0, w, h = 0, 0, width, height
            if cfg["crop"] and clip_boxes:
                jitter = (0, 0) if split == "val" else (rng.randint(-JITTER_PX, JITTER_PX), rng.randint(-JITTER_PX, JITTER_PX))
                x0, y0, side = crop_window(clip_boxes, width, height, *jitter)
                w = h = side
                image = image[y0 : y0 + side, x0 : x0 + side]
            boxes, lines = [], []
            for b in frame["boxes"]:
                cx, cy = (b["x1"] + b["x2"]) / 2 - x0, (b["y1"] + b["y2"]) / 2 - y0
                if split == "val":
                    stats["val_boxes"] += 1
                if not (0 <= cx < w and 0 <= cy < h):
                    stats["dropped_val_boxes"] += split == "val"
                    continue
                x1, x2 = max(0.0, b["x1"] - x0), min(float(w), b["x2"] - x0)
                y1, y2 = max(0.0, b["y1"] - y0), min(float(h), b["y2"] - y0)
                if x2 - x1 < 1 or y2 - y1 < 1:
                    continue
                cls = COLOR_CLASSES.index(b["ball"]) if cfg["classes"] == "color" else 0
                boxes.append({"cls": cls, "x1": x1, "y1": y1, "x2": x2, "y2": y2})
                lines.append(f"{cls} {(x1 + x2) / 2 / w:.6f} {(y1 + y2) / 2 / h:.6f} {(x2 - x1) / w:.6f} {(y2 - y1) / h:.6f}\n")
            name = f"{label_file.stem}_{frame_key(frame['tSec'])}"
            cv2.imwrite(str(out / "images" / split / f"{name}.jpg"), image, [cv2.IMWRITE_JPEG_QUALITY, 95])
            (out / "labels" / split / f"{name}.txt").write_text("".join(lines), encoding="utf-8")
            stats[split] += 1
            if split == "val":
                gt[name] = boxes
    names = COLOR_CLASSES if cfg["classes"] == "color" else ["ball"]
    (out / "data.yaml").write_text(
        f"path: {out.as_posix()}\ntrain: images/train\nval: images/val\nnames:\n"
        + "".join(f"  {i}: {n}\n" for i, n in enumerate(names)),
        encoding="utf-8",
    )
    return out, {"stats": stats, "gt": gt}


def iou(a: dict, b: dict) -> float:
    ix = max(0.0, min(a["x2"], b["x2"]) - max(a["x1"], b["x1"]))
    iy = max(0.0, min(a["y2"], b["y2"]) - max(a["y1"], b["y1"]))
    inter = ix * iy
    union = (a["x2"] - a["x1"]) * (a["y2"] - a["y1"]) + (b["x2"] - b["x1"]) * (b["y2"] - b["y1"]) - inter
    return inter / union if union > 0 else 0.0


def evaluate(model, dataset: Path, gt: dict, imgsz: int, device) -> dict:
    tp = fp = fn = same_color = 0
    ious, center_errs, ms = [], [], []
    for name, truth in gt.items():
        t0 = time.perf_counter()
        result = model.predict(str(dataset / "images" / "val" / f"{name}.jpg"), imgsz=imgsz, conf=0.25, device=device, verbose=False)[0]
        ms.append((time.perf_counter() - t0) * 1000)
        preds = [
            {"cls": int(c), "score": float(s), "x1": float(x[0]), "y1": float(x[1]), "x2": float(x[2]), "y2": float(x[3])}
            for x, s, c in zip(result.boxes.xyxy.tolist(), result.boxes.conf.tolist(), result.boxes.cls.tolist())
        ]
        preds.sort(key=lambda p: -p["score"])
        unmatched = list(range(len(truth)))
        for p in preds:
            best, best_iou = None, 0.5
            for j in unmatched:
                v = iou(p, truth[j])
                if v >= best_iou:
                    best, best_iou = j, v
            if best is None:
                fp += 1
                continue
            unmatched.remove(best)
            tp += 1
            t = truth[best]
            ious.append(best_iou)
            center_errs.append(math.hypot((p["x1"] + p["x2"] - t["x1"] - t["x2"]) / 2, (p["y1"] + p["y2"] - t["y1"] - t["y2"]) / 2))
            same_color += p["cls"] == t["cls"]
        fn += len(unmatched)
    recall = tp / (tp + fn) if tp + fn else 0.0
    precision = tp / (tp + fp) if tp + fp else 0.0
    return {
        "recall": recall,
        "precision": precision,
        "f1": 2 * recall * precision / (recall + precision) if recall + precision else 0.0,
        "tp": tp, "fp": fp, "fn": fn,
        "mean_iou": statistics.fmean(ious) if ious else 0.0,
        "center_err_px": statistics.median(center_errs) if center_errs else 0.0,
        "color_acc": same_color / tp if tp else 0.0,
        "gpu_ms": statistics.median(ms[1:]) if len(ms) > 1 else 0.0,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--val", action="append", required=True, help="clip-name substring for the val split")
    parser.add_argument("--only", action="append", choices=list(VARIANTS), help="run only these variants")
    parser.add_argument("--epochs", type=int, default=100)
    parser.add_argument("--device", default=None)
    args = parser.parse_args()

    from ultralytics import YOLO

    results = {}
    for variant in args.only or list(VARIANTS):
        cfg = VARIANTS[variant]
        dataset, built = build(variant, args.val)
        s = built["stats"]
        print(f"== {variant}: {s['train']} train / {s['val']} val frames; "
              f"{s['dropped_val_boxes']} of {s['val_boxes']} val balls outside the crop", flush=True)
        model = YOLO(str(WEIGHTS / "yolo26n.pt"))
        model.train(
            data=str(dataset / "data.yaml"), imgsz=cfg["imgsz"], epochs=args.epochs, patience=30,
            batch=16, device=args.device, project=str(FIXTURES / "runs"), name=f"exp-{variant}",
            exist_ok=True, single_cls=cfg["classes"] == "ball", plots=False, verbose=False, seed=0,
        )
        trained = YOLO(str(model.trainer.best))
        r = evaluate(trained, dataset, built["gt"], cfg["imgsz"], args.device)
        r["dropped"] = s["dropped_val_boxes"]
        r["val_boxes"] = s["val_boxes"]
        results[variant] = r
        print(f"   {json.dumps(r)}", flush=True)

    print("\nvariant     recall  precision  F1     IoU    center px  color  balls outside crop  GPU ms")
    for v, r in results.items():
        color = f"{r['color_acc']:.3f}" if VARIANTS[v]["classes"] == "color" else "  -  "
        print(f"{v:<10}  {r['recall']:.3f}   {r['precision']:.3f}      {r['f1']:.3f}  {r['mean_iou']:.3f}  "
              f"{r['center_err_px']:6.1f}     {color}  {r['dropped']:>3} of {r['val_boxes']:<14}  {r['gpu_ms']:.1f}")
    (FIXTURES / "runs" / "exp-detector-inputs.json").write_text(json.dumps(results, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
