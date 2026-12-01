"""Builds a YOLO dataset from the ball labeler's output (SPEC 4.1/4.2).

Reads fixtures-private/labels/<clip>.json plus the accepted frame images saved next to them
(labels/<clip>/<frameKey>.jpg) and writes, under fixtures-private/datasets/ball/:

    images/{train,val}/<clip>_<frameKey>.jpg
    labels/{train,val}/<clip>_<frameKey>.txt   one "<class> cx cy w h" line per ball (normalized)
    data.yaml                                  classes: red, green, blue, unknown (or just ball)
    preview/                                   with --preview: images with the boxes drawn

The split is by clip, never by frame (neighboring frames are near-duplicates): clips whose
name contains a --val substring go to val. Clips matching an --exclude substring go in neither
split: test-only clips (e.g. G1–G3) that must not train the model or pick its checkpoint.
Everything stays in fixtures-private/ (SPEC D12).

The classes are the labeler's ball identities (SPEC 4.3: the model names each ball's color,
so tracking gets identity from the detector); --classes ball writes one class instead.

    python training/build_dataset.py --val A2 --exclude _G1_ --exclude _G2_ --exclude _G3_ --exclude _H1_lights-dim_02 --preview 12
    python training/build_dataset.py --val A2 --classes ball
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import sys
from pathlib import Path

import cv2

REPO = Path(__file__).resolve().parent.parent
FIXTURES = REPO / "fixtures-private"
# Same order as ballIds in src/labeler/labels.ts; train.py records the names with the model.
COLOR_CLASSES = ["red", "green", "blue", "unknown"]
BALL_COLORS_BGR = {
    "red": (77, 77, 255),
    "green": (106, 255, 77),
    "blue": (255, 163, 77),
    "unknown": (255, 255, 255),
}


def frame_key(t_sec: float) -> str:
    """Same as frameKey() in src/labeler/labels.ts (JS Math.round: half rounds up)."""
    return str(math.floor(t_sec * 1e6 + 0.5)).zfill(10)


def split_of(clip: str, val: list[str], exclude: list[str]) -> str | None:
    """'val', 'train', or None for an excluded (test-only) clip. Substrings, case-sensitive."""
    if any(x in clip for x in exclude):
        return None
    return "val" if any(v in clip for v in val) else "train"


def check_split(clips: list[str], val: list[str], exclude: list[str]) -> tuple[str | None, list[str]]:
    """(error, notes) for the --val/--exclude choice, checked before anything is built.

    An empty substring (it matches every clip) or a clip matching both is an error. An
    --exclude matching no clip is a note, since a typo there would quietly train on the
    clips it was meant to keep out.
    """
    if any(s == "" for s in [*val, *exclude]):
        return "an empty --val or --exclude matches every clip", []
    for clip in clips:
        if any(x in clip for x in exclude) and any(v in clip for v in val):
            return f"{clip} matches both --val and --exclude; pick one", []
    notes = [
        f"note: no labeled clip matches --exclude {x}, so it leaves nothing out"
        for x in exclude
        if not any(x in clip for clip in clips)
    ]
    return None, notes


def unmatched_val(clips: list[str], val: list[str]) -> list[str]:
    """The --val substrings that match none of the given clips (pass only clips with frames)."""
    return [v for v in val if not any(v in clip for clip in clips)]


def yolo_line(box: dict, class_id: int, width: int, height: int) -> str | None:
    """One YOLO label line, or None for a box with no area inside the frame."""
    x1, y1, x2, y2 = (float(box[k]) for k in ("x1", "y1", "x2", "y2"))
    x1, x2 = max(0.0, min(x1, x2)), min(float(width), max(x1, x2))
    y1, y2 = max(0.0, min(y1, y2)), min(float(height), max(y1, y2))
    if x2 - x1 < 1 or y2 - y1 < 1:
        return None
    cx, cy = (x1 + x2) / 2 / width, (y1 + y2) / 2 / height
    w, h = (x2 - x1) / width, (y2 - y1) / height
    return f"{class_id} {cx:.6f} {cy:.6f} {w:.6f} {h:.6f}"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--labels-dir", type=Path, default=FIXTURES / "labels")
    parser.add_argument("--out", type=Path, default=FIXTURES / "datasets" / "ball")
    parser.add_argument("--val", action="append", default=[], help="clip-name substring for the val split (repeatable)")
    parser.add_argument(
        "--exclude", action="append", default=[],
        help="clip-name substring to leave out of both splits, e.g. test-only clips (repeatable)",
    )
    parser.add_argument(
        "--classes", choices=["color", "ball"], default="color",
        help="color: one class per ball identity (default); ball: a single class",
    )
    parser.add_argument("--preview", type=int, default=0, help="draw boxes on this many frames into preview/")
    args = parser.parse_args()

    names = COLOR_CLASSES if args.classes == "color" else ["ball"]
    out: Path = args.out.resolve()
    if FIXTURES.resolve() not in out.parents:
        print(f"--out must be inside {FIXTURES} (private data, SPEC D12)", file=sys.stderr)
        return 2
    label_files = sorted(args.labels_dir.glob("*.json"))
    if not label_files:
        print(f"No labels in {args.labels_dir}. Label frames with labeler.html first.", file=sys.stderr)
        return 1

    # Check before deleting the old dataset.
    clips = [json.loads(f.read_text(encoding="utf-8"))["clip"] for f in label_files]
    error, notes = check_split(clips, args.val, args.exclude)
    if error:
        print(error, file=sys.stderr)
        return 2
    for note in notes:
        print(note)

    # Rebuild from scratch so removed labels don't linger.
    for sub in ("images", "labels", "preview"):
        shutil.rmtree(out / sub, ignore_errors=True)
    for split in ("train", "val"):
        (out / "images" / split).mkdir(parents=True)
        (out / "labels" / split).mkdir(parents=True)

    stats = {s: {"clips": 0, "frames": 0, "boxes": 0, "empty": 0} for s in ("train", "val")}
    written: list[tuple[Path, list[dict]]] = []
    clips_written: set[str] = set()  # clips with at least one frame in the dataset
    excluded: list[str] = []
    problems = 0
    for label_file in label_files:
        data = json.loads(label_file.read_text(encoding="utf-8"))
        stem = label_file.stem
        split = split_of(data["clip"], args.val, args.exclude)
        if split is None:
            excluded.append(f"{data['clip']} ({len(data['frames'])} frames)")
            continue
        width, height = int(data["videoWidthPx"]), int(data["videoHeightPx"])
        frames = data["frames"]
        if not frames:
            continue
        stats[split]["clips"] += 1
        for frame in frames:
            key = frame_key(frame["tSec"])
            src = args.labels_dir / stem / f"{key}.jpg"
            if not src.exists():
                print(f"  missing image {src.name} for {stem} at {frame['tSec']:.6f}s: skipped")
                problems += 1
                continue
            image = cv2.imread(str(src))
            if image is None or image.shape[:2] != (height, width):
                print(f"  {src} isn't a {width}x{height} image: skipped")
                problems += 1
                continue
            bad = [b["ball"] for b in frame["boxes"] if b["ball"] not in COLOR_CLASSES]
            if bad:
                print(f"  {stem} at {frame['tSec']:.6f}s: unknown ball id(s) {bad}: frame skipped")
                problems += 1
                continue
            name = f"{stem}_{key}"
            shutil.copyfile(src, out / "images" / split / f"{name}.jpg")
            lines = [
                line
                for b in frame["boxes"]
                if (line := yolo_line(b, names.index(b["ball"]) if len(names) > 1 else 0, width, height))
            ]
            if len(lines) != len(frame["boxes"]):
                print(f"  {name}: dropped {len(frame['boxes']) - len(lines)} box(es) outside the frame")
            (out / "labels" / split / f"{name}.txt").write_text(
                "".join(f"{line}\n" for line in lines), encoding="utf-8"
            )
            stats[split]["frames"] += 1
            clips_written.add(data["clip"])
            stats[split]["boxes"] += len(lines)
            stats[split]["empty"] += 0 if lines else 1
            written.append((out / "images" / split / f"{name}.jpg", frame["boxes"]))

    (out / "data.yaml").write_text(
        f"path: {out.as_posix()}\ntrain: images/train\nval: images/val\nnames:\n"
        + "".join(f"  {i}: {n}\n" for i, n in enumerate(names)),
        encoding="utf-8",
    )

    if args.preview > 0 and written:
        (out / "preview").mkdir()
        step = max(1, len(written) // args.preview)
        for image_path, boxes in written[::step][: args.preview]:
            image = cv2.imread(str(image_path))
            for b in boxes:
                p1 = (round(b["x1"]), round(b["y1"]))
                p2 = (round(b["x2"]), round(b["y2"]))
                cv2.rectangle(image, p1, p2, BALL_COLORS_BGR.get(b["ball"], (255, 255, 255)), 2)
            cv2.imwrite(str(out / "preview" / image_path.name), image)

    for split, s in stats.items():
        print(f"{split}: {s['clips']} clips, {s['frames']} frames, {s['boxes']} boxes, {s['empty']} empty frames")
    if excluded:
        print(f"excluded (in neither split): {', '.join(excluded)}")
    for v in args.val:
        if not any(v in clip for clip in clips_written):
            print(f"note: no labeled frames in a clip matching --val {v} yet, so nothing is held out for it")
    if stats["val"]["frames"] == 0:
        hint = "label frames in a held-out clip" if args.val else "pass --val <clip substring> to hold out a clip"
        print(f"warning: the val split is empty; {hint}. Training needs it to measure the model;"
              " building the dataset is fine without.")
    print(f"classes: {', '.join(names)}")
    print(f"wrote {out / 'data.yaml'}" + (f" ({problems} frames skipped)" if problems else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
