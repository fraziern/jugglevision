"""Dumps a ball model's detections on every frame of a clip, for replaying the tracker offline.

    python training/dump_detections.py --clip _G3_ --model fixtures-private/runs/ball-color-h1-g4/weights/best.pt

Writes fixtures-private/runs/dets-<clip-name>.json: {fps, widthPx, heightPx, frames: [[[x1, y1, x2, y2, score, classId], ...], ...]}
(boxes in video pixels, one list per frame). Used by tools/replayTracks.ts.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

os.environ["YOLO_OFFLINE"] = "1"

FIXTURES = Path(__file__).resolve().parent.parent / "fixtures-private"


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
                [round(v, 1) for v in box] + [round(score, 3), int(cls)]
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
