"""Deterministic segment suggestions: the areas the lines close, with a likely category.

Run: python -m pytest tests/
"""
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from archaeological_vectorizer import suggest_regions  # noqa: E402

INK = 3


def drawing():
    img = np.full((460, 420), 255, np.uint8)
    cv2.rectangle(img, (40, 20), (60, 220), 0, INK)            # profile section, drawn as an outline
    cv2.rectangle(img, (200, 20), (350, 220), 0, INK)          # prospect
    cv2.circle(img, (275, 120), 20, 0, INK)                    # small decoration inside it
    for x, y in [(230, 60), (300, 180), (320, 90)]:            # stipple
        cv2.circle(img, (x, y), 2, 0, -1)
    cv2.ellipse(img, (120, 350), (70, 45), 0, 0, 360, 0, INK)  # ring handle
    cv2.ellipse(img, (120, 350), (40, 20), 0, 0, 360, 0, INK)
    cv2.rectangle(img, (330, 300), (360, 440), 0, -1)          # section filled in black
    return img


def categories(found):
    return sorted(c['category'] for c in found)


def test_regions_and_their_categories():
    found = suggest_regions(drawing())
    assert categories(found) == ['Handle', 'Profile', 'Profile', 'Prospectus']
    handle = next(c for c in found if c['category'] == 'Handle')
    assert len(handle['holes']) == 1
    assert suggest_regions(drawing()) == found  # deterministic


def test_segmented_areas_are_skipped():
    exclude = np.zeros((460, 420), np.uint8)
    exclude[15:226, 195:356] = 1
    assert 'Prospectus' not in categories(suggest_regions(drawing(), exclude))
