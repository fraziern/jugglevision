"""Dumps a ball model's detections on every frame of a clip, for replaying the tracker offline.

    python training/dump_detections.py --clip _G3_ --model fixtures-private/runs/ball-color-h1-g4/weights/best.pt

Writes fixtures-private/runs/dets-<clip-name>.json: {fps, widthPx, heightPx, frames: [[[x1, y1, x2, y2, score, classId, hueDeg, saturation, value, pixels], ...], ...]}
(boxes in video pixels, one list per frame; the last four are the box's LED color as in
src/track/color.ts, or absent when too few pixels qualify). Used by tools/replayTracks.ts.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

os.environ["YOLO_OFFLINE"] = "1"

FIXTURES = Path(__file__).resolve().parent.parent / "fixtures-private"


def box_color(frame, box, min_s=0.35, min_v=0.45, min_pixels=6):
    """Same rule as sampleBoxColor in src/track/color.ts, on the full-resolution frame."""
    import cv2
    import numpy as np

    h, w = frame.shape[:2]
    x1, y1 = max(0, int(box[0])), max(0, int(box[1]))
    x2, y2 = min(w, int(np.ceil(box[2]))), min(h, int(np.ceil(box[3])))
    if x2 <= x1 or y2 <= y1:
        return []
    hsv = cv2.cvtColor(frame[y1:y2, x1:x2], cv2.COLOR_BGR2HSV_FULL).reshape(-1, 3).astype(float)
    hue, sat, val = hsv[:, 0] * 360 / 256, hsv[:, 1] / 255, hsv[:, 2] / 255
    keep = (sat >= min_s) & (val >= min_v)
    if keep.sum() < min_pixels:
        return []
    wgt = (sat * val)[keep]
    rad = np.radians(hue[keep])
    mean = np.degrees(np.arctan2((wgt * np.sin(rad)).sum(), (wgt * np.cos(rad)).sum())) % 360
    return [round(float(mean), 1), round(float(sat[keep].mean()), 3), round(float(val[keep].mean()), 3), int(keep.sum())]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--clip", required=True, help="substring of the clip file name")
    parser.add_argument("--model", required=True, help="path to a .pt")
    parser.add_argument("--imgsz", type=int, default=416)
    parser.add_argument("--conf", type=float, default=0.25)
    parser.add_argument("--device", default=None)
    args = parser.parse_args()

    import cv2
    from ultralytics import YOLO

    clips = sorted(FIXTURES.glob(f"*{args.clip}*.mp4"))
    if len(clips) != 1:
        print(f"expected one clip matching {args.clip!r}, found {[c.name for c in clips]}", file=sys.stderr)
        return 2
    clip = clips[0]
    model = YOLO(str(Path(args.model).resolve()))
    cap = cv2.VideoCapture(str(clip))
    fps = cap.get(cv2.CAP_PROP_FPS)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    frames = []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        result = model.predict(frame, imgsz=args.imgsz, conf=args.conf, device=args.device, verbose=False)[0]
        frames.append(
            [
                [round(v, 1) for v in box] + [round(score, 3), int(cls)] + box_color(frame, box)
                for box, score, cls in zip(
                    result.boxes.xyxy.tolist(), result.boxes.conf.tolist(), result.boxes.cls.tolist()
                )
            ]
        )
    out = FIXTURES / "runs" / f"dets-{clip.stem}.json"
    out.write_text(json.dumps({"fps": fps, "widthPx": width, "heightPx": height, "frames": frames}), encoding="utf-8")
    print(f"{clip.name}: {len(frames)} frames at {fps:.2f} fps, {sum(len(f) for f in frames)} detections -> {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
