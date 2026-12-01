"""Scores ball models on held-out and test-only clips (SPEC 4.3).

Each model finds balls in every labeled frame of each clip, scored as in
experiments/detector_inputs.py: score >= 0.25, IoU >= 0.5, one box per ball whatever its
class. Prints recall, precision, center error and color accuracy per clip and model, and
writes them to fixtures-private/runs/eval-<name>.json. Pretrained COCO models are limited
to "sports ball", the class the app uses before fine-tuning.

    python training/evaluate.py --clip A2=_A2_ --clip G3=_G3_ \\
        --model pretrained=training/weights/yolo26n.pt \\
        --model ball=fixtures-private/runs/ball-color-h1-g4/weights/best.pt
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

os.environ["YOLO_OFFLINE"] = "1"  # before ultralytics is imported: no analytics, no downloads

TRAINING = Path(__file__).resolve().parent
sys.path.append(str(TRAINING / "experiments"))
import detector_inputs as di  # noqa: E402  (same scoring as the detector-input experiment)

COCO_SPORTS_BALL = 32


class SportsBallOnly:
    """A COCO-pretrained model limited to 'sports ball'."""

    def __init__(self, model) -> None:
        self.model = model

    def predict(self, *args, **kwargs):
        return self.model.predict(*args, classes=[COCO_SPORTS_BALL], **kwargs)


def is_coco(names: dict[int, str]) -> bool:
    """A COCO-pretrained model (class 32 is 'sports ball'), not one of our ball models."""
    return names.get(COCO_SPORTS_BALL) == "sports ball"


def pair(text: str) -> tuple[str, str]:
    name, sep, value = text.partition("=")
    if not sep or not name or not value:
        raise argparse.ArgumentTypeError(f"expected name=value, got {text!r}")
    return name, value


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--clip", type=pair, action="append", required=True, help="name=clip-name substring")
    parser.add_argument("--model", type=pair, action="append", required=True, help="name=path to a .pt")
    parser.add_argument(
        "--imgsz", type=int, default=416, help="input size for every --model; score models trained at other sizes in separate runs"
    )
    parser.add_argument("--device", default=None)
    parser.add_argument("--name", default="latest", help="output: fixtures-private/runs/eval-<name>.json")
    args = parser.parse_args()

    from ultralytics import YOLO

    models = {}
    for name, path in args.model:
        model = YOLO(str(Path(path).resolve()))
        # Our ball models name colors; a COCO model is held to 'sports ball'.
        models[name] = SportsBallOnly(model) if is_coco(model.names) else model

    results: dict[str, dict] = {}
    for clip_name, sub in args.clip:
        samples = di.val_samples("color-416", [sub])
        if not samples:
            print(f"no labeled frames in a clip matching {sub!r}", file=sys.stderr)
            return 2
        balls = sum(len(s["truth"]) for s in samples)
        for model_name, model in models.items():
            r = di.evaluate(model, samples, args.imgsz, args.device)
            if isinstance(model, SportsBallOnly):
                r["color_acc"] = None  # its class ids aren't colors
            results[f"{clip_name} | {model_name}"] = {"frames": len(samples), "balls": balls, **r}
            color = "–" if r["color_acc"] is None else f"{r['color_acc']:.3f}"
            print(
                f"{clip_name:14} {len(samples):3} frames {balls:3} balls | {model_name:24} "
                f"recall {r['recall']:.3f}  precision {r['precision']:.3f}  "
                f"(tp {r['tp']}, fp {r['fp']}, fn {r['fn']})  center {r['center_err_px']:.1f} px  "
                f"color {color}",
                flush=True,
            )
    out = di.FIXTURES / "runs" / f"eval-{args.name}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(results, indent=1), encoding="utf-8")
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
