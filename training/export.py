"""Export COCO-pretrained YOLO detectors to ONNX for the browser (SPEC step 1.1).

Writes public/models/<model>-<imgsz>.onnx (e.g. yolo11n-320.onnx). The .pt weights are
downloaded by Ultralytics on first use into training/weights/ (gitignored).

    <py312>/python.exe training/export.py                 # all models x sizes
    <py312>/python.exe training/export.py --models yolo26n --sizes 416
"""

from __future__ import annotations

import argparse
import os
import shutil
from pathlib import Path

TRAINING_DIR = Path(__file__).resolve().parent
REPO_DIR = TRAINING_DIR.parent
WEIGHTS_DIR = TRAINING_DIR / "weights"
MODELS_DIR = REPO_DIR / "public" / "models"

DEFAULT_MODELS = ["yolo11n", "yolo26n"]
DEFAULT_SIZES = [320, 416]
# ORT Web (WebGPU and WASM) supports this opset well; YOLO26's NMS-free head exports fine.
DEFAULT_OPSET = 17


def export(model_name: str, imgsz: int, opset: int) -> Path:
    from ultralytics import YOLO  # imported late so --help works without ultralytics

    WEIGHTS_DIR.mkdir(parents=True, exist_ok=True)
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    # Ultralytics downloads missing official weights into the working directory.
    cwd = os.getcwd()
    os.chdir(WEIGHTS_DIR)
    try:
        model = YOLO(f"{model_name}.pt")
        # Static 1x3xSxS input, fp32: simplest for ORT Web; the browser letterboxes to S.
        exported = WEIGHTS_DIR / Path(
            model.export(
                format="onnx",
                imgsz=imgsz,
                opset=opset,
                # onnxslim 0.1.99 segfaults here on Windows; ORT applies the same graph
                # optimisations at session creation, so skipping it costs little.
                simplify=False,
                dynamic=False,
                batch=1,
                # YOLO26 has an NMS-free head: export it end-to-end, giving final boxes
                # [1, 300, 6]. YOLO11 has no such head; its raw [1, 84, N] output needs NMS.
                end2end=model_name.startswith("yolo26"),
                device="cpu",
            )
        )  # may be relative to WEIGHTS_DIR, the cwd during export
    finally:
        os.chdir(cwd)
    target = MODELS_DIR / f"{model_name}-{imgsz}.onnx"
    # Every size exports to the same <model>.onnx, so move it before the next export.
    shutil.move(exported, target)
    return target


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--models", nargs="+", default=DEFAULT_MODELS)
    parser.add_argument("--sizes", nargs="+", type=int, default=DEFAULT_SIZES)
    parser.add_argument("--opset", type=int, default=DEFAULT_OPSET)
    args = parser.parse_args()

    for model_name in args.models:
        for imgsz in args.sizes:
            path = export(model_name, imgsz, args.opset)
            size_mb = path.stat().st_size / 1e6
            print(f"wrote {path.relative_to(REPO_DIR)} ({size_mb:.1f} MB)")


if __name__ == "__main__":
    main()
