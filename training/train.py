"""Fine-tunes YOLO26n on the labeled ball dataset and exports it to ONNX (SPEC 4.3).

Trains the dataset's classes (build_dataset.py: red/green/blue/unknown by default, or a
single "ball") from the COCO-pretrained weights, prints the held-out (val) metrics, and
exports the best weights in the browser's format. Everything is written inside
fixtures-private/ because the weights are trained on private footage (SPEC D12):

    fixtures-private/runs/<name>/          Ultralytics run: weights/best.pt, plots, results.csv
    fixtures-private/models/ball-<S>.onnx  latest model, input S x S, output [1, 300, 6]
    fixtures-private/models/ball-<S>.json  its class names by id, for the labeler

Ultralytics runs offline (YOLO_OFFLINE=1): no usage analytics and no weight downloads, so the
base weights must already be in training/weights/ (export.py fetches them).

    python training/build_dataset.py --val A2 --exclude _G1_ --exclude _G2_ --exclude _G3_ --exclude _H1_lights-dim_02
    python training/train.py                     # 100 epochs at 416
    python training/train.py --epochs 30 --name quick
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

# Before ultralytics is imported: it reads this once, at import.
os.environ["YOLO_OFFLINE"] = "1"

TRAINING_DIR = Path(__file__).resolve().parent
REPO = TRAINING_DIR.parent
FIXTURES = REPO / "fixtures-private"
DATASET = FIXTURES / "datasets" / "ball"
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png"}


def count_images(folder: Path) -> int:
    if not folder.is_dir():
        return 0
    return sum(1 for f in folder.iterdir() if f.suffix.lower() in IMAGE_SUFFIXES)


def data_yaml_for(dataset: Path, runs: Path) -> Path:
    """The dataset's data.yaml, or, if val is empty, a copy that validates on train.

    Ultralytics can't train without a val split. Metrics on training frames overstate the
    model, so this is only for a first trial before the held-out clip is labeled.
    """
    if count_images(dataset / "images" / "val") > 0:
        return dataset / "data.yaml"
    print(
        "warning: the val split is empty, so the metrics below are on training frames and"
        " overstate the model. Label frames in the held-out clip and rebuild with --val."
    )
    runs.mkdir(parents=True, exist_ok=True)
    fallback = runs / "data-train-as-val.yaml"
    # Same classes as the dataset; only val changes.
    lines = [
        "val: images/train" if line.startswith("val:") else line
        for line in (dataset / "data.yaml").read_text(encoding="utf-8").splitlines()
    ]
    fallback.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return fallback


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--dataset", type=Path, default=DATASET)
    parser.add_argument("--base", default="yolo26n", help="base weights in training/weights/")
    parser.add_argument("--imgsz", type=int, default=416, help="train and export size (the browser's input)")
    parser.add_argument("--epochs", type=int, default=100)
    parser.add_argument("--patience", type=int, default=30, help="stop after this many epochs without improvement")
    parser.add_argument("--batch", type=int, default=16)
    parser.add_argument("--device", default=None, help="e.g. cpu or 0 (default: GPU if available)")
    parser.add_argument("--name", default="ball", help="run name (Ultralytics adds a number if it exists)")
    parser.add_argument("--opset", type=int, default=17)
    args = parser.parse_args()

    dataset = args.dataset.resolve()
    runs = FIXTURES / "runs"
    if not dataset.is_relative_to(FIXTURES.resolve()):
        print(f"error: --dataset must be inside {FIXTURES} (private data stays there)", file=sys.stderr)
        return 2
    if not (dataset / "data.yaml").is_file():
        print(f"error: no {dataset / 'data.yaml'}; run build_dataset.py first", file=sys.stderr)
        return 2
    n_train = count_images(dataset / "images" / "train")
    if n_train == 0:
        print("error: the train split is empty; label frames and run build_dataset.py", file=sys.stderr)
        return 2
    base = TRAINING_DIR / "weights" / f"{args.base}.pt"
    if not base.is_file():
        print(f"error: {base} is missing; run `python training/export.py --models {args.base}`", file=sys.stderr)
        return 2

    from ultralytics import YOLO  # late import: --help and the checks above work without it

    from export import export_onnx

    data = data_yaml_for(dataset, runs)
    print(f"training {args.base} on {n_train} frames, {count_images(dataset / 'images' / 'val')} val frames")
    model = YOLO(str(base))
    model.train(
        data=str(data),
        imgsz=args.imgsz,
        epochs=args.epochs,
        patience=args.patience,
        batch=args.batch,
        device=args.device,
        project=str(runs),
        name=args.name,
        plots=True,
    )
    best = Path(model.trainer.best)
    run_dir = best.parent.parent
    print(f"run: {run_dir}")

    # The trainer's final eval already validated best.pt; reuse it rather than validate again
    # (a separate val() would also write its own run outside fixtures-private/).
    box = model.trainer.validator.metrics.box
    print(
        f"val (best.pt): precision {box.mp:.3f}  recall {box.mr:.3f}  mAP50 {box.map50:.3f}  mAP50-95 {box.map:.3f}"
    )

    trained = YOLO(str(best))

    target = export_onnx(
        trained, args.imgsz, args.opset, end2end=args.base.startswith("yolo26"), target=FIXTURES / "models" / f"ball-{args.imgsz}.onnx"
    )
    # The labeler reads the class names from here (ONNX Runtime Web doesn't expose the
    # model's metadata). Written after the export, so it never describes an older model.
    names = [trained.names[i] for i in sorted(trained.names)]
    target.with_suffix(".json").write_text(json.dumps({"names": names}) + "\n", encoding="utf-8")
    print(f"classes: {', '.join(names)}")
    print(f"wrote {target.relative_to(REPO)} ({target.stat().st_size / 1e6:.1f} MB) from {best.relative_to(REPO)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
