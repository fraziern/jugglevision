"""Tests for evaluate.py's pure helpers.

    python -m pytest training
"""

import argparse

import pytest

from evaluate import is_coco, pair


def test_pair_splits_on_the_first_equals() -> None:
    assert pair("G3=_G3_") == ("G3", "_G3_")
    assert pair("ball=runs/a=b/best.pt") == ("ball", "runs/a=b/best.pt")


@pytest.mark.parametrize("text", ["G3", "=_G3_", "G3=", ""])
def test_pair_rejects_missing_parts(text: str) -> None:
    with pytest.raises(argparse.ArgumentTypeError):
        pair(text)


def test_is_coco() -> None:
    assert is_coco({0: "person", 32: "sports ball"})
    assert not is_coco({0: "red", 1: "green", 2: "blue", 3: "unknown"})
    assert not is_coco({i: str(i) for i in range(80)})  # 80 classes alone isn't COCO
