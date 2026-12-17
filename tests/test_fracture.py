"""A fracture is the white area its break line closes inside the prospect.

Run: python -m pytest tests/
"""
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from archaeological_vectorizer import fill_paper_region, fracture_regions  # noqa: E402

INK = 3


def drawing():
    # a prospect (square outline) with a break line cutting off its lower right corner, with a 2 px gap in it
    img = np.full((300, 300), 255, np.uint8)
    cv2.rectangle(img, (50, 50), (250, 250), 0, INK)
    cv2.line(img, (150, 250), (198, 202), 0, INK)
    cv2.line(img, (201, 199), (250, 150), 0, INK)
    mask = np.zeros_like(img)
    cv2.rectangle(mask, (50, 50), (250, 250), 255, -1)
    return img, mask


def test_click_in_the_fracture_gives_its_area():
    img, mask = drawing()
    ring = fill_paper_region(img, (230, 230), mask)
    assert ring is not None
    poly = np.array(ring, np.float32)
    area = cv2.contourArea(poly)
    assert 0.6 * 5000 < area < 1.2 * 5000  # the corner triangle, 100 x 100 / 2
    assert cv2.pointPolygonTest(poly, (100, 100), False) < 0  # the body is not in it


def test_click_on_ink_or_on_the_open_body_gives_nothing():
    img, mask = drawing()
    assert fill_paper_region(img, (50, 150), mask) is None  # on the outline
    assert fill_paper_region(img, (100, 100), mask) is None  # the body is most of the prospect


def test_fractures_are_found_by_themselves():
    # the corner fracture is white; the body is stippled and divided by a band (two lines across), also stippled
    img, mask = drawing()
    cv2.line(img, (50, 100), (250, 100), 0, INK)
    cv2.line(img, (50, 120), (250, 120), 0, INK)
    rng = np.random.default_rng(0)
    for x, y in rng.integers(55, 246, (900, 2)):
        if x + y < 390:  # not in the corner beyond the break line
            img[y:y + 2, x:x + 2] = 0
    rings = fracture_regions(img, mask)
    assert len(rings) == 1
    poly = np.array(rings[0], np.float32)
    assert cv2.pointPolygonTest(poly, (230, 230), False) > 0
    assert 0.6 * 5000 < cv2.contourArea(poly) < 1.2 * 5000


def test_fracture_takes_the_border_of_the_prospect_where_it_runs_along_it():
    img, mask = drawing()
    outline = [[50, 50], [250, 50], [250, 250], [50, 250]]
    for ring in (fill_paper_region(img, (230, 230), mask, outline=outline), fracture_regions(img, mask, outline=outline)[0]):
        pts = [tuple(p) for p in ring]
        assert (250.0, 250.0) in pts  # the corner of the prospect itself
        on_border = [p for p in pts if p[0] == 250.0 or p[1] == 250.0]
        assert len(on_border) >= 0.5 * len(pts)
        assert all(50 <= x <= 250 and 50 <= y <= 250 for x, y in pts)
