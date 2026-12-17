"""Openings and wall side of parts drawn against the wall (Handle, Application).

Run: python -m pytest tests/
"""
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from archaeological_vectorizer import extract_prospect_outline, merge_outline_with_profile  # noqa: E402

INK = 3


def canvas():
    return np.full((300, 300), 255, np.uint8)


def test_ring_handle_keeps_its_opening():
    # side view of a loop handle: a thick strap (outer and inner contour) with the opening inside it
    img = canvas()
    cv2.ellipse(img, (150, 150), (70, 90), 0, 0, 360, 0, INK)
    cv2.ellipse(img, (150, 150), (40, 60), 0, 0, 360, 0, INK)
    holes = []
    outline, _ = extract_prospect_outline(img, holes=holes)
    assert outline is not None
    assert len(holes) == 1


def test_boss_drawn_as_a_ring_has_no_opening():
    # a lens-shaped boss against the wall: the paper inside is the boss itself, closed by a single stroke
    img = canvas()
    cv2.line(img, (200, 20), (200, 280), 0, INK)
    cv2.ellipse(img, (200, 150), (25, 50), 0, 90, 270, 0, INK)
    holes = []
    extract_prospect_outline(img, holes=holes)
    assert holes == []


def test_part_takes_the_profile_as_its_wall_side():
    # (y, x) rings: a half-disc whose flat side lies 3 px from a straight profile
    t = np.linspace(-np.pi / 2, np.pi / 2, 60)
    arc = np.stack([150 + 70 * np.sin(t), 197 - 40 * np.cos(t)], axis=1)
    chord = np.stack([np.linspace(220, 80, 40), np.full(40, 197.0)], axis=1)[1:-1]
    outline = np.vstack([arc, chord])
    profile = np.stack([np.arange(0, 300, 1.0), np.full(300, 200.0)], axis=1)
    merged = merge_outline_with_profile(outline, profile, tol=8.0, min_run=10)
    assert merged is not None
    on_wall = merged[np.abs(merged[:, 1] - 197) < 6]
    assert len(on_wall) and np.allclose(on_wall[:, 1], 200.0)
