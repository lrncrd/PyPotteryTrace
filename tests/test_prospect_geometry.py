import shutil
import subprocess
from pathlib import Path

import pytest


@pytest.mark.skipif(not shutil.which('node'), reason='node is not installed')
def test_prospect_geometry_js():
    js = Path(__file__).with_name('prospect_geometry.test.js')
    out = subprocess.run(['node', str(js)], capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
