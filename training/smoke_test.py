"""Smoke-test the exported ONNX models with onnxruntime on one image (SPEC step 1.1).

Prints each model's input/output names and shapes and its detections on Ultralytics'
bundled bus.jpg (a public sample image; nothing private is used). Exits non-zero if a
model fails to load/run or finds no person (COCO class 0) in that image.

    <py312>/python.exe training/smoke_test.py
"""

from __future__ import annotations

import sys
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
from ultralytics.utils import ASSETS

MODELS_DIR = Path(__file__).resolve().parent.parent / "public" / "models"
CONF_THRESHOLD = 0.25
PERSON = 0
SPORTS_BALL = 32


def letterbox(image_bgr: np.ndarray, size: int) -> np.ndarray:
    """Resize keeping aspect ratio, pad to size x size with grey 114 (Ultralytics' value)."""
    h, w = image_bgr.shape[:2]
    scale = min(size / w, size / h)
    new_w, new_h = round(w * scale), round(h * scale)
    resized = cv2.resize(image_bgr, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
    canvas = np.full((size, size, 3), 114, dtype=np.uint8)
    top, left = (size - new_h) // 2, (size - new_w) // 2
    canvas[top : top + new_h, left : left + new_w] = resized
    rgb = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB)
    return (rgb.astype(np.float32) / 255.0).transpose(2, 0, 1)[None]  # 1x3xSxS


def decode(output: np.ndarray) -> list[tuple[int, float]]:
    """(class, score) per detection above threshold, for either supported output layout."""
    if output.ndim == 3 and output.shape[1] == 84:
        # Raw head: 1 x (4 box + 80 class scores) x anchors. Needs NMS (done in the app).
        scores = output[0, 4:, :]  # 80 x N
        cls = scores.argmax(axis=0)
        conf = scores.max(axis=0)
        keep = conf >= CONF_THRESHOLD
        return [(int(c), float(s)) for c, s in zip(cls[keep], conf[keep])]
    if output.ndim == 3 and output.shape[2] == 6:
        # End-to-end (NMS-free) head: 1 x K x (x1, y1, x2, y2, score, class).
        rows = output[0]
        rows = rows[rows[:, 4] >= CONF_THRESHOLD]
        return [(int(r[5]), float(r[4])) for r in rows]
    raise ValueError(f"unknown output layout {output.shape}")


def main() -> int:
    image = cv2.imread(str(ASSETS / "bus.jpg"))
    if image is None:
        print("could not read the sample image", file=sys.stderr)
        return 1
    models = sorted(MODELS_DIR.glob("*.onnx"))
    if not models:
        print(f"no .onnx files in {MODELS_DIR}; run training/export.py first", file=sys.stderr)
        return 1

    failed = False
    for path in models:
        session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
        inp = session.get_inputs()[0]
        size = int(inp.shape[2])
        outputs = session.run(None, {inp.name: letterbox(image, size)})
        print(f"{path.name}")
        print(f"  input  {inp.name} {inp.shape} {inp.type}")
        for meta, value in zip(session.get_outputs(), outputs):
            print(f"  output {meta.name} {list(value.shape)} {meta.type}")
        detections = decode(outputs[0])
        persons = sum(1 for c, _ in detections if c == PERSON)
        print(f"  {len(detections)} candidates >= {CONF_THRESHOLD} (before NMS if raw), "
              f"{persons} person")
        if persons == 0:
            print("  FAIL: expected at least one person", file=sys.stderr)
            failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
