"""Tests for the dataset split rule shared by build_dataset.py and experiments/detector_inputs.py.

    python -m pytest training
"""

from build_dataset import check_split, split_of, unmatched_val

CLIPS = [
    "20261130_A1_lights-on_01.mp4",
    "20261130_A2_lights-on_01.mp4",
    "20261201_G2_lights-on_01.mp4",
    "20261201_G3_lights-on_01.mp4",
]


def test_split_of_val_train_and_excluded() -> None:
    assert split_of(CLIPS[1], ["A2"], ["_G"]) == "val"
    assert split_of(CLIPS[0], ["A2"], ["_G"]) == "train"
    assert split_of(CLIPS[2], ["A2"], ["_G"]) is None
    assert split_of(CLIPS[3], ["A2"], ["_G"]) is None


def test_split_of_repeated_exclude() -> None:
    assert split_of(CLIPS[2], [], ["G3", "G2"]) is None
    assert split_of(CLIPS[3], [], ["G3", "G2"]) is None
    assert split_of(CLIPS[0], [], ["G3", "G2"]) == "train"


def test_split_of_is_case_sensitive() -> None:
    assert split_of(CLIPS[2], [], ["_g"]) == "train"


def test_check_split_overlap_is_an_error() -> None:
    error, notes = check_split(CLIPS, ["G2"], ["_G"])
    assert error is not None and CLIPS[2] in error
    assert notes == []


def test_check_split_notes_exclude_matching_nothing() -> None:
    error, notes = check_split(CLIPS, ["A2"], ["_G", "_g"])
    assert error is None
    assert len(notes) == 1 and "--exclude _g" in notes[0]


def test_check_split_fine() -> None:
    assert check_split(CLIPS, ["A2"], ["_G"]) == (None, [])


def test_check_split_empty_substring_is_an_error() -> None:
    assert check_split(CLIPS, ["A2"], [""])[0] is not None
    assert check_split(CLIPS, [""], ["_G"])[0] is not None


def test_check_split_no_val() -> None:
    assert check_split(CLIPS, [], ["_G"]) == (None, [])


def test_check_split_overlap_later_in_the_list() -> None:
    error, _ = check_split(CLIPS, ["G3"], ["_G"])
    assert error is not None and CLIPS[3] in error


def test_check_split_notes_every_unmatched_exclude() -> None:
    _, notes = check_split(CLIPS, [], ["_x", "_G", "_y"])
    assert len(notes) == 2 and "_x" in notes[0] and "_y" in notes[1]


def test_check_split_error_has_no_notes() -> None:
    error, notes = check_split(CLIPS, ["G2"], ["_G", "_x"])  # _x alone would be a note
    assert error is not None and notes == []


def test_unmatched_val_lists_each_typo() -> None:
    assert unmatched_val(CLIPS, ["A2", "typo", "G3"]) == ["typo"]
    assert unmatched_val([], ["A2"]) == ["A2"]
    assert unmatched_val(CLIPS, []) == []
