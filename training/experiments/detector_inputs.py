"""Experiment: does cropping to the pattern, or ball-color classes, improve the detector?

Builds four datasets from the labeler's output (fixtures-private/labels/), trains each
from YOLO26n, and scores them all the same way on the held-out clip:

    full-416   whole frame, one class "ball" (the current setup; the baseline)
    crop-416   a square crop around the clip's juggling area, one class "ball"
    crop-320   the same crop at a smaller input (faster in the browser)
    color-416  whole frame, classes red / green / blue / unknown (identity from the model)

Scoring: predictions (score >= 0.25, one box per ball whatever its class) are matched to
labeled boxes greedily by score, IoU >= 0.5. Reported: recall, precision, F1, mean IoU and
median center error of the matches (in video pixels), for color-416 how often a matched ball
gets its labeled color, and the model's own GPU time per frame (Python, not the browser).

The crop stands in for the pattern box (SPEC 3.2): a CROP_PX square centered on the median
ball position of the clip, clamped to the frame; training crops are jittered so the model
doesn't learn one position. Labeled balls whose center falls outside the crop count as
missed (the full frame would still see them); a detection on a ball the crop edge cuts off
isn't counted as false. The held-out crop is placed from that clip's own labels, which the
app won't have, so crop variants are also scored with the crop shifted by SHIFT_PX in each
direction (mean and worst case; the frame edge can limit a shift, e.g. near the top), and with ZOOM_CROPS_PX crops (scaled to the same input,
like another zoom level). All fixtures share one camera position, zoom and room, so none of
this measures other backgrounds. Caveat: the held-out clip also picks each run's best
checkpoint (Ultralytics' val split). That flatters all variants, and the crop variants'
centered scores most, since their val split is the centered, label-placed crop.

Everything stays in fixtures-private/ (SPEC D12): datasets/exp-<variant>/ and
runs/exp-<variant>/. No ONNX export, so fixtures-private/models/ is never touched.

    python training/experiments/detector_inputs.py --val A2 --exclude _G1_ --exclude _G2_ --exclude _G3_ --exclude _H1_lights-dim_02
    python training/experiments/detector_inputs.py --val A2 --only crop-416 --epochs 50
    python training/experiments/detector_inputs.py --val A2 --eval-only   # rescore saved runs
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
from pathlib import Path

os.environ["YOLO_OFFLINE"] = "1"  # before ultralytics is imported: no analytics, no downloads

REPO = Path(__file__).resolve().parents[2]
sys.path.append(str(REPO / "training"))  # after site-packages: train.py etc. never shadow a dependency
from build_dataset import check_split, split_of, unmatched_val  # noqa: E402  (same split rule as the dataset)

FIXTURES = REPO / "fixtures-private"
LABELS = FIXTURES / "labels"
WEIGHTS = REPO / "training" / "weights"
CROP_PX = 720
JITTER_PX = 80
SHIFT_PX = 80
ZOOM_CROPS_PX = (560, 960)  # scored besides CROP_PX: like zooming in / out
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


def norm_box(b: dict) -> dict:
    """The labeler doesn't guarantee x1 < x2 / y1 < y2."""
    return {
        "ball": b["ball"],
        "x1": min(b["x1"], b["x2"]), "x2": max(b["x1"], b["x2"]),
        "y1": min(b["y1"], b["y2"]), "y2": max(b["y1"], b["y2"]),
    }


def crop_window(clip_boxes: list[dict], width: int, height: int, dx: int = 0, dy: int = 0, crop_px: int = CROP_PX):
    """crop_px square around the median ball center, shifted by (dx, dy), inside the frame."""
    cx = statistics.median((b["x1"] + b["x2"]) / 2 for b in clip_boxes) + dx
    cy = statistics.median((b["y1"] + b["y2"]) / 2 for b in clip_boxes) + dy
    side = min(crop_px, width, height)
    x0 = int(min(max(cx - side / 2, 0), width - side))
    y0 = int(min(max(cy - side / 2, 0), height - side))
    return x0, y0, side


def build(variant: str, val: list[str], exclude: list[str], seed: int = 0) -> tuple[Path, dict]:
    import cv2

    cfg = VARIANTS[variant]
    out = FIXTURES / "datasets" / f"exp-{variant}"
    shutil.rmtree(out, ignore_errors=True)
    for split in ("train", "val"):
        (out / "images" / split).mkdir(parents=True)
        (out / "labels" / split).mkdir(parents=True)
    rng = random.Random(seed)
    stats = {"train": 0, "val": 0, "dropped_val_boxes": 0, "val_boxes": 0}
    for label_file in sorted(LABELS.glob("*.json")):
        data = json.loads(label_file.read_text(encoding="utf-8"))
        split = split_of(data["clip"], val, exclude)
        if not data["frames"] or split is None:
            continue
        width, height = int(data["videoWidthPx"]), int(data["videoHeightPx"])
        clip_boxes = [norm_box(b) for f in data["frames"] for b in f["boxes"]]
        for frame in data["frames"]:
            src = LABELS / label_file.stem / f"{frame_key(frame['tSec'])}.jpg"
            image = cv2.imread(str(src))
            if image is None or image.shape[:2] != (height, width):
                continue
            x0, y0, w, h = 0, 0, width, height
            if cfg["crop"] and clip_boxes:
                jitter = (0, 0) if split == "val" else (rng.randint(-JITTER_PX, JITTER_PX), rng.randint(-JITTER_PX, JITTER_PX))
                x0, y0, side = crop_window(clip_boxes, width, height, *jitter)
                w = h = side
                image = image[y0 : y0 + side, x0 : x0 + side]
            boxes, lines = [], []
            for b in map(norm_box, frame["boxes"]):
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
    names = COLOR_CLASSES if cfg["classes"] == "color" else ["ball"]
    (out / "data.yaml").write_text(
        f"path: {out.as_posix()}\ntrain: images/train\nval: images/val\nnames:\n"
        + "".join(f"  {i}: {n}\n" for i, n in enumerate(names)),
        encoding="utf-8",
    )
    return out, {"stats": stats}


def iou(a: dict, b: dict) -> float:
    ix = max(0.0, min(a["x2"], b["x2"]) - max(a["x1"], b["x1"]))
    iy = max(0.0, min(a["y2"], b["y2"]) - max(a["y1"], b["y1"]))
    inter = ix * iy
    union = (a["x2"] - a["x1"]) * (a["y2"] - a["y1"]) + (b["x2"] - b["x1"]) * (b["y2"] - b["y1"]) - inter
    return inter / union if union > 0 else 0.0


def val_samples(variant: str, val: list[str], shift: tuple[int, int] = (0, 0), crop_px: int = CROP_PX) -> list[dict]:
    """Held-out frames, cropped as the variant does (the crop moved by `shift`), with boxes.

    Each sample: image (BGR), truth (boxes centered inside the crop, clipped to it),
    partial (boxes centered outside the crop but partly visible), dropped (how many balls
    the crop lost).
    """
    import cv2

    cfg = VARIANTS[variant]
    samples = []
    for label_file in sorted(LABELS.glob("*.json")):
        data = json.loads(label_file.read_text(encoding="utf-8"))
        if not data["frames"] or split_of(data["clip"], val, []) != "val":
            continue
        width, height = int(data["videoWidthPx"]), int(data["videoHeightPx"])
        clip_boxes = [norm_box(b) for f in data["frames"] for b in f["boxes"]]
        for frame in data["frames"]:
            image = cv2.imread(str(LABELS / label_file.stem / f"{frame_key(frame['tSec'])}.jpg"))
            if image is None or image.shape[:2] != (height, width):
                continue
            x0, y0, w, h = 0, 0, width, height
            if cfg["crop"] and clip_boxes:
                x0, y0, side = crop_window(clip_boxes, width, height, *shift, crop_px=crop_px)
                w = h = side
                image = image[y0 : y0 + side, x0 : x0 + side]
            truth, partial, dropped = [], [], 0
            for b in map(norm_box, frame["boxes"]):
                cx, cy = (b["x1"] + b["x2"]) / 2 - x0, (b["y1"] + b["y2"]) / 2 - y0
                box = {
                    "cls": COLOR_CLASSES.index(b["ball"]) if cfg["classes"] == "color" else 0,
                    "x1": max(0.0, b["x1"] - x0), "x2": min(float(w), b["x2"] - x0),
                    "y1": max(0.0, b["y1"] - y0), "y2": min(float(h), b["y2"] - y0),
                }
                visible = box["x2"] - box["x1"] >= 1 and box["y2"] - box["y1"] >= 1
                if 0 <= cx < w and 0 <= cy < h and visible:
                    truth.append(box)
                else:
                    dropped += 1
                    if visible:
                        partial.append(box)
            applied = (0, 0)  # the requested shift, limited by the frame edge (per clip)
            if cfg["crop"] and clip_boxes:
                cx0, cy0, _ = crop_window(clip_boxes, width, height, crop_px=crop_px)
                applied = (x0 - cx0, y0 - cy0)
            samples.append({"image": image, "truth": truth, "partial": partial, "dropped": dropped, "applied": applied})
    return samples


def evaluate(model, samples: list[dict], imgsz: int, device) -> dict:
    tp = fp = fn = same_color = cut_off = 0
    ious, center_errs, ms = [], [], []
    for sample in samples:
        truth = sample["truth"]
        result = model.predict(sample["image"], imgsz=imgsz, conf=0.25, device=device, agnostic_nms=True, verbose=False)[0]
        ms.append(result.speed["inference"])
        found = sorted(
            (
                {"cls": int(c), "score": float(sc), "x1": float(x[0]), "y1": float(x[1]), "x2": float(x[2]), "y2": float(x[3])}
                for x, sc, c in zip(result.boxes.xyxy.tolist(), result.boxes.conf.tolist(), result.boxes.cls.tolist())
            ),
            key=lambda p: -p["score"],
        )
        # One box per ball whatever its class: a ball called both red and blue is one detection.
        preds: list[dict] = []
        for p in found:
            if all(iou(p, q) < 0.7 for q in preds):
                preds.append(p)
        unmatched = list(range(len(truth)))
        for p in preds:
            best, best_iou = None, 0.5
            for j in unmatched:
                v = iou(p, truth[j])
                if v >= best_iou:
                    best, best_iou = j, v
            if best is None:
                if not any(iou(p, q) >= 0.3 for q in sample["partial"]):  # a ball the crop cuts off
                    fp += 1
                continue
            unmatched.remove(best)
            tp += 1
            t = truth[best]
            ious.append(best_iou)
            center_errs.append(math.hypot((p["x1"] + p["x2"] - t["x1"] - t["x2"]) / 2, (p["y1"] + p["y2"] - t["y1"] - t["y2"]) / 2))
            same_color += p["cls"] == t["cls"]
        fn += len(unmatched) + sample["dropped"]
        cut_off += sample["dropped"]
    recall = tp / (tp + fn) if tp + fn else 0.0
    precision = tp / (tp + fp) if tp + fp else 0.0
    return {
        "recall": recall,
        "precision": precision,
        "f1": 2 * recall * precision / (recall + precision) if recall + precision else 0.0,
        "tp": tp, "fp": fp, "fn": fn, "cut_off": cut_off,
        "mean_iou": statistics.fmean(ious) if ious else 0.0,
        "center_err_px": statistics.median(center_errs) if center_errs else 0.0,
        "color_acc": same_color / tp if tp else 0.0,
        "model_ms": statistics.median(ms[1:]) if len(ms) > 1 else 0.0,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--val", action="append", required=True, help="clip-name substring for the val split")
    parser.add_argument(
        "--exclude", action="append", default=[],
        help="clip-name substring left out of both splits, e.g. test-only clips (as build_dataset.py)",
    )
    parser.add_argument("--only", action="append", choices=list(VARIANTS), help="run only these variants")
    parser.add_argument("--epochs", type=int, default=100)
    parser.add_argument("--device", default=None)
    parser.add_argument("--eval-only", action="store_true", help="rescore runs/exp-<variant>/weights/best.pt")
    args = parser.parse_args()

    # Before building: val_samples() scores every --val clip, so none may also be excluded.
    label_data = [json.loads(f.read_text(encoding="utf-8")) for f in sorted(LABELS.glob("*.json"))]
    clips = [d["clip"] for d in label_data]
    error, notes = check_split(clips, args.val, args.exclude)
    if error:
        print(error, file=sys.stderr)
        return 2
    # Each --val must reach a clip with frames, or its part of the scores is silently missing.
    missing = unmatched_val([d["clip"] for d in label_data if d["frames"]], args.val)
    if missing:
        print(f"no labeled frames in a clip matching --val {', '.join(missing)}", file=sys.stderr)
        return 2
    for note in notes:
        print(note)
    excluded = [c for c in clips if split_of(c, args.val, args.exclude) is None]
    if excluded:
        print(f"excluded (in neither split): {', '.join(excluded)}")

    from ultralytics import YOLO

    results = {}
    for variant in args.only or list(VARIANTS):
        cfg = VARIANTS[variant]
        if args.eval_only:
            best = FIXTURES / "runs" / f"exp-{variant}" / "weights" / "best.pt"
            if not best.is_file():
                print(f"== {variant}: no {best}, skipped")
                continue
        else:
            dataset, built = build(variant, args.val, args.exclude)
            s = built["stats"]
            print(f"== {variant}: {s['train']} train / {s['val']} val frames", flush=True)
            model = YOLO(str(WEIGHTS / "yolo26n.pt"))
            model.train(
                data=str(dataset / "data.yaml"), imgsz=cfg["imgsz"], epochs=args.epochs, patience=30,
                batch=16, device=args.device, project=str(FIXTURES / "runs"), name=f"exp-{variant}",
                exist_ok=True, single_cls=cfg["classes"] == "ball", plots=False, verbose=False, seed=0,
            )
            best = Path(model.trainer.best)
        trained = YOLO(str(best))
        r = evaluate(trained, val_samples(variant, args.val), cfg["imgsz"], args.device)
        shifts = [(0, 0)]
        if cfg["crop"]:
            shifts += [(SHIFT_PX, 0), (-SHIFT_PX, 0), (0, SHIFT_PX), (0, -SHIFT_PX)]
        shift_samples = [val_samples(variant, args.val, sh) for sh in shifts]
        shifted = [r] + [evaluate(trained, sm, cfg["imgsz"], args.device) for sm in shift_samples[1:]]
        r["shifts"] = [
            {"requested": sh, "applied": sorted({x["applied"] for x in sm}), **{k: x[k] for k in ("recall", "fn", "fp", "cut_off")}}
            for sh, sm, x in zip(shifts, shift_samples, shifted)
        ]
        r["recall_mean_shifted"] = statistics.fmean(x["recall"] for x in shifted)
        r["recall_worst_shifted"] = min(x["recall"] for x in shifted)
        r["f1_worst_shifted"] = min(x["f1"] for x in shifted)
        if cfg["crop"]:
            # A different crop size scaled to the same input mimics another zoom level: balls
            # appear larger (smaller crop) or smaller (larger crop) than in training.
            for side in ZOOM_CROPS_PX:
                z = evaluate(trained, val_samples(variant, args.val, crop_px=side), cfg["imgsz"], args.device)
                r[f"zoom_{side}"] = {k: z[k] for k in ("recall", "precision", "f1", "fn", "fp", "cut_off")}
        results[variant] = r
        print(f"   {json.dumps(r)}", flush=True)

    print("\nvariant     recall  prec   F1     shifted crop: recall mean/worst  F1 worst  IoU    center px  color  model ms")
    for v, r in results.items():
        color = f"{r['color_acc']:.3f}" if VARIANTS[v]["classes"] == "color" else "  -  "
        shifted = (f"{r['recall_mean_shifted']:.3f} / {r['recall_worst_shifted']:.3f}        {r['f1_worst_shifted']:.3f}"
                   if VARIANTS[v]["crop"] else "  -                     -   ")
        print(f"{v:<10}  {r['recall']:.3f}   {r['precision']:.3f}  {r['f1']:.3f}  {shifted:<38}  {r['mean_iou']:.3f}  "
              f"{r['center_err_px']:6.1f}     {color}  {r['model_ms']:.1f}")
    for v, r in results.items():
        for side in ZOOM_CROPS_PX:
            if f"zoom_{side}" in r:
                z = r[f"zoom_{side}"]
                print(f"{v} with a {side} px crop (training: {CROP_PX}): recall {z['recall']:.3f}  "
                      f"precision {z['precision']:.3f}  F1 {z['f1']:.3f}  ({z['fn']} missed, {z['cut_off']} of them cut off by the crop; {z['fp']} false)")
        for x in r.get("shifts", [])[1:]:
            print(f"{v} with the crop shifted {x['requested']} (applied {x['applied']}): recall {x['recall']:.3f}  ({x['fn']} missed, {x['cut_off']} of them cut off; {x['fp']} false)")
    (FIXTURES / "runs" / "exp-detector-inputs.json").write_text(json.dumps(results, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
