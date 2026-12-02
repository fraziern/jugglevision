"""Saves small RGBA crops around detections, to test the ROI blob finder (SPEC 2.5) on real pixels.

    python training/dump_roi_crops.py --clip _G3_ [--every 4] [--size 96]

Reads fixtures-private/runs/dets-<clip-name>.json (training/dump_detections.py) and writes
fixtures-private/runs/crops-<clip-name>.json (one entry per crop: frame, the box center, the
crop's top-left corner, its size, the box's classId and hueDeg) and crops-<clip-name>.bin (the
RGBA bytes of all crops, one after the other). Used by tools/checkBlob.ts. Not shipped.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

FIXTURES = Path(__file__).resolve().parent.parent / "fixtures-private"


def main() -> int:
    import cv2
    import numpy as np

    ap = argparse.ArgumentParser()
    ap.add_argument("--clip", required=True)
    ap.add_argument("--every", type=int, default=4)
    ap.add_argument("--size", type=int, default=96)
    args = ap.parse_args()
    clips = sorted(FIXTURES.glob(f"*{args.clip}*.mp4"))
    if len(clips) != 1:
        print(f"expected one clip matching {args.clip!r}, found {[c.name for c in clips]}", file=sys.stderr)
        return 2
    clip = clips[0]
    dets = json.loads((FIXTURES / "runs" / f"dets-{clip.stem}.json").read_text(encoding="utf-8"))
    cap = cv2.VideoCapture(str(clip))
    half = args.size // 2
    meta = []
    out = (FIXTURES / "runs" / f"crops-{clip.stem}.bin").open("wb")
    i = -1
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        i += 1
        if i % args.every or i >= len(dets["frames"]):
            continue
        h, w = frame.shape[:2]
        for d in dets["frames"][i]:
            if len(d) < 10:
                continue  # no color: nothing to look for
            cx, cy = (d[0] + d[2]) / 2, (d[1] + d[3]) / 2
            x0 = int(min(max(0, round(cx) - half), w - args.size))
            y0 = int(min(max(0, round(cy) - half), h - args.size))
            crop = frame[y0 : y0 + args.size, x0 : x0 + args.size]
            rgba = np.dstack([crop[:, :, 2], crop[:, :, 1], crop[:, :, 0], np.full(crop.shape[:2], 255, np.uint8)])
            out.write(rgba.tobytes())
            meta.append({"frame": i, "cx": cx, "cy": cy, "x0": x0, "y0": y0, "size": args.size, "classId": d[5], "hueDeg": d[6], "boxW": d[2] - d[0]})
    out.close()
    (FIXTURES / "runs" / f"crops-{clip.stem}.json").write_text(json.dumps(meta), encoding="utf-8")
    print(f"{clip.name}: {len(meta)} crops of {args.size}x{args.size}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
