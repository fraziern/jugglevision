# training/

Python tooling for the detector: ONNX export, the ball dataset and fine-tuning (M4). Nothing here ships to the browser except the `.onnx` files it writes to `public/models/`.

## Setup

Python 3.10 or newer (developed and tested on 3.12). Any env works (venv, conda); `python` below means that env's interpreter.

```bash
python -m pip install -r training/requirements.txt
```

On Windows, onnxruntime ≥ 1.2x crashes on `import` (segfault, no message) if the env ships an old MSVC runtime (`msvcp140.dll` < 14.40). Fix in a conda env: `conda install -n <env> "vc14_runtime>=14.40"`; elsewhere, install the current Microsoft Visual C++ Redistributable.

### GPU training (optional)

On **Windows**, `pip install -r training/requirements.txt` gets the CPU-only PyTorch from PyPI (`torch.__version__` ends in `+cpu`). Training works on it, just slowly. With an NVIDIA GPU, replace torch and torchvision with a CUDA build from PyTorch's own index:

1. `python -m pip show torch torchvision` gives the installed versions; keep them.
2. `nvidia-smi` shows the highest CUDA version the driver supports. Pick a CUDA tag at or below it that PyTorch publishes for that torch version (e.g. `cu132` is CUDA 13.2; not every tag exists for every version: `pip install --dry-run` with the pins below tells you).
3. Install with the tag in all three places (here `cu132`):

```bash
python -m pip install --force-reinstall --no-deps "torch==<torch-version>+cu132" "torchvision==<torchvision-version>+cu132" --index-url https://download.pytorch.org/whl/cu132
python -c "import torch; print(torch.__version__, torch.cuda.is_available())"
```

`--no-deps` is safe on Windows, where the CUDA wheels bundle their CUDA libraries. On x86-64 Linux, PyPI's torch already includes CUDA; if you install from PyTorch's index there, leave out `--no-deps` (those wheels depend on `nvidia-*` packages).

`train.py` then uses the GPU automatically (Ultralytics' banner shows `CUDA:0`); the ONNX export still runs on the CPU. **License:** PyTorch itself is BSD-3, but every CUDA build of it comes with NVIDIA's CUDA libraries (cuBLAS, cuDNN, ...), proprietary but redistributable under NVIDIA's license terms (the CUDA EULA and cuDNN's license agreement). That includes PyPI's default torch on x86-64 Linux, which pulls them in as `nvidia-*` packages; for a proprietary-free install there, use PyTorch's CPU index (`--index-url https://download.pytorch.org/whl/cpu`). PyPI's torch for Windows (CPU-only) and macOS (CPU, or Apple GPU via MPS) has no CUDA and is free of them. Either way they're a local training tool only: nothing from them ships to the browser or into the repo, and the trained weights aren't affected. Don't add a CUDA index URL to `requirements.txt`: the right CUDA tag depends on each machine's driver (step 2), the index has no macOS builds, and on Windows it would add a multi-GB download for machines without an NVIDIA GPU.

## Export (SPEC step 1.1)

```bash
python training/export.py        # yolo11n + yolo26n at 320 and 416
python training/smoke_test.py    # onnxruntime run on a sample image
```

`export.py` downloads the official COCO-pretrained `.pt` weights into `training/weights/` (gitignored) and writes `public/models/<model>-<imgsz>.onnx`. Settings: opset 17, static batch 1, fp32, no onnxslim (it segfaulted on Windows; ORT optimizes the graph at load anyway).

The `.onnx` files are **not committed** (~10 MB each, and reproducible from this script). Run `export.py` after cloning.

## Model I/O

All models take `images`: `float32 [1, 3, S, S]`, RGB, values 0–1, letterboxed to S×S with gray (114/255) padding. S is 320 or 416.

| File               | Output `output0` | Layout                                                                                 | Needs NMS          |
| ------------------ | ---------------- | -------------------------------------------------------------------------------------- | ------------------ |
| `yolo11n-320.onnx` | `[1, 84, 2100]`  | per anchor (column): `cx, cy, w, h` (input px), then 80 class scores (already sigmoid) | yes                |
| `yolo11n-416.onnx` | `[1, 84, 3549]`  | as above                                                                               | yes                |
| `yolo26n-320.onnx` | `[1, 300, 6]`    | per row: `x1, y1, x2, y2` (input px), `score`, `class`; unused rows have score ≈ 0     | no (NMS-free head) |
| `yolo26n-416.onnx` | `[1, 300, 6]`    | as above                                                                               | no                 |

Anchor counts: S²/8² + S²/16² + S²/32² (2100 at 320, 3549 at 416). Box coordinates are in letterboxed input pixels; undo the letterbox (subtract padding, divide by scale) to get video pixels. COCO class 32 is `sports ball`; class 0 is `person`.

Smoke-test results on Ultralytics' `bus.jpg` (score ≥ 0.25): every model finds the people in the image. YOLO11 gives 42–45 raw candidates before NMS (32–35 of them `person`); YOLO26 gives 5–6 final detections (4–5 `person`). Boxes are checked to lie inside the input.

## Dataset (SPEC step 4.1)

Ball labels come from the dev-only labeler: run `npm run dev` and open `/labeler.html`. Accepted frames are saved in `fixtures-private/labels/` (one JSON per clip plus the frame JPEGs). Build the YOLO dataset from them:

```bash
<python> training/build_dataset.py --val A2 --exclude _G1_ --exclude _G2_ --exclude _G3_ --exclude _H1_lights-dim_02 --preview 12
```

This writes `fixtures-private/datasets/ball/` (`images/`, `labels/`, `data.yaml`; classes below). Clips whose name contains a `--val` substring form the validation split, so neighboring frames never land on both sides. Clips matching an `--exclude` substring go in neither split: the test-only clips (G1–G3; G4 is for training) must not train the model, and putting them in `--val` would still let them pick its checkpoint. Substrings match anywhere in the clip file name, case-sensitive: `_G` would catch every G shot, G4 included, hence one `--exclude` per test clip; a clip matching both `--val` and `--exclude` is an error. `experiments/detector_inputs.py` takes the same `--exclude` and shares the rule (`split_of`/`check_split`, tested by `python -m pytest training`); an `--exclude` that matches no clip prints a note, so a typo doesn't quietly train on test clips. `--preview N` saves N images with the boxes drawn, to check they sit on the balls. All of it stays in `fixtures-private/` (gitignored, SPEC D12).

## Fine-tune (SPEC step 4.3)

```bash
<python> training/build_dataset.py --val A2 --exclude _G1_ --exclude _G2_ --exclude _G3_ --exclude _H1_lights-dim_02
<python> training/train.py                 # YOLO26n, 100 epochs at 416 (stops early after 30 without improvement)
```

`build_dataset.py` writes one class per ball identity, in the labeler's order: 0 red, 1 green, 2 blue, 3 unknown (unlit balls, or any other color); `--classes ball` writes a single `ball` class instead (SPEC 4.3 chose the colors). `train.py` fine-tunes the COCO-pretrained YOLO26n on whichever classes the dataset has, prints the val split's precision, recall and mAP, and exports the best weights to `fixtures-private/models/ball-416.onnx` (same input and `[1, 300, 6]` output as `yolo26n-416.onnx`; the last column is the class id) plus `ball-416.json` with the class names, which the labeler reads to color its suggestions. The run itself (`best.pt`, plots, `results.csv`) is in `fixtures-private/runs/<name>/`. Both stay in `fixtures-private/` because the weights are trained on private footage; publishing them is step 4.4.

Ultralytics runs with `YOLO_OFFLINE=1`, so it sends no usage analytics and downloads no weights (Ultralytics still fetches its plot font, Arial.ttf, once into its settings folder if it's missing; no frames are sent); run `export.py` once first so `training/weights/yolo26n.pt` exists. If the val split is empty, it validates on the training frames and warns that the metrics overstate the model: fine for a first trial, not for 4.3's result. On a CPU (Ryzen 9 5900HS) an epoch takes about 0.13 s per training frame at 416 (109 frames: ~14 s per epoch, 24 min for 100 epochs); on a laptop RTX 3070, also at 416 with 109 frames, an epoch takes ~3 s after ~15 s of startup (about 5 min for 100 epochs).

`evaluate.py` runs every `--model` at its one `--imgsz` (default 416), so score a model trained at another size in its own run, e.g. `--imgsz 320 --model ball-320=fixtures-private/runs/ball-color-h1-g4-320/weights/best.pt`.

Options: `--epochs`, `--patience`, `--imgsz` (train and export size), `--batch`, `--device` (`cpu`, `0`), `--name` (run folder), `--base` (another `.pt` in `training/weights/`).

### Evaluate (SPEC step 4.3)

```bash
<python> training/evaluate.py --name 4.3   --clip A2=_A2_ --clip G1-farther=_G1_lights-on_01 --clip G1-closer=_G1_lights-on_02 --clip G2=_G2_ --clip G3=_G3_   --model pretrained=training/weights/yolo26n.pt   --model a-e=fixtures-private/runs/ball-color/weights/best.pt   --model h1=fixtures-private/runs/ball-color-h1/weights/best.pt   --model h1-g4=fixtures-private/runs/ball-color-h1-g4/weights/best.pt
```

Scores each model on every labeled frame of each clip (score ≥ 0.25, IoU ≥ 0.5, one box per ball whatever its class; the same scoring as `experiments/detector_inputs.py`) and writes `fixtures-private/runs/eval-<name>.json`; the table below is `eval-4.3.json` from this command (runs `ball-color`, `ball-color-h1`, `ball-color-h1-g4`). A COCO-pretrained model is held to its `sports ball` class.

**Results (2026-12-01).** Recall / precision, at 416. A2 is the val clip; G1–G3 are test-only (never trained on or used to pick a checkpoint), filmed on the Insta360 Link in another room, while training was the phone in the A–E room plus H1 and G4 below.

| Clip (balls)                     | Pretrained YOLO26n | Color model, A–E only | + H1 (empty, bookshelf wall) | **+ H1 + G4 (balls, bookshelf wall)** |
| -------------------------------- | ------------------ | --------------------- | ---------------------------- | ------------------------------------- |
| A2 (108)                         | 0.000 / –          | 0.907 / 0.990         | 0.907 / 0.990                | **0.907 / 0.990**                     |
| G1 farther, onewheel wall (106)  | 0.000 / –          | 1.000 / 1.000         | 1.000 / 1.000                | **1.000 / 1.000**                     |
| G1 closer, onewheel wall (72)    | 0.069 / 1.000      | 0.819 / 0.797         | 0.778 / 0.824                | **0.972 / 0.933**                     |
| G2 tilted up, onewheel wall (99) | 0.000 / –          | 1.000 / 0.971         | 1.000 / 1.000                | **1.000 / 1.000**                     |
| G3 bookshelf wall (93)           | 0.000 / –          | 0.925 / 0.915         | 0.269 / 0.862                | **1.000 / 0.939**                     |

The last model (`runs/ball-color-h1-g4`) is the one to ship (4.4); it names the color right for 100% of the balls it finds on every clip, and its median center error is 1.6–3.3 px. **Lesson:** empty frames must come from a place that also has ball frames in training. H1 alone (all empty, all at the bookshelf wall) taught the model that wall means no balls, and G3 at the same wall fell to 27% recall; adding G4 (balls, same wall, with backlights left unboxed) fixed it. A second empty clip at the onewheel wall (`H1_lights-dim_02`) is labeled but kept out of training (`--exclude _H1_lights-dim_02` in the commands above) until that wall has ball frames in training too.

**F1 (clothing false positive, 2026-12-01).** The model drew a fourth box on a light patch of a shirt. `20261201_F1_lights-on_01.mp4` (cascade in that shirt at the bookshelf wall; 52 labeled frames with the patch left unboxed) was added to training with the same build command (`runs/ball-color-f1`, `runs/ball-color-f1-320`; the earlier models are in `fixtures-private/models/backup/pre-f1-20261201/`). Recall / precision, h1-g4 → f1, at each model's own size (`evaluate.py --name f1-416` and `f1-320`):

| Clip          | 416                               | 320                               |
| ------------- | --------------------------------- | --------------------------------- |
| A2 (val)      | 0.907 / 0.990 → 0.898 / 0.980     | 0.917 / 0.990 → 0.917 / 0.990     |
| G1 farther    | 1.000 / 1.000 → same              | 1.000 / 0.991 → same              |
| G1 closer     | 0.972 / 0.933 → 0.986 / 0.947     | 0.944 / 0.958 → 0.972 / 0.986     |
| G2            | 1.000 / 1.000 → same              | 1.000 / 1.000 → same              |
| G3 (held out) | 1.000 / 0.939 → **1.000 / 1.000** | 1.000 / 0.969 → **1.000 / 1.000** |

G3's false boxes drop from 6 to 0 (416) and from 3 to 0 (320) with no recall lost there; the only loss is one ball on A2 at 416. The F1 models (`ball-color-f1`, `ball-color-f1-320`) are the ones to ship. Their color accuracy is 0.990–1.000.

## Licenses

Ultralytics code and the YOLO11/YOLO26 weights are AGPL-3.0 (per Ultralytics' license for its released weights), which matches this project. The weights are trained on COCO: its annotations are CC BY 4.0, and its images are Flickr photos under their own terms. We don't redistribute any COCO images. torch is BSD-3, onnx and opencv-python are Apache-2.0, and onnxruntime is MIT.
