"""Shared test setup. Runs the whole suite against an isolated, throwaway
SQLite database and an isolated uploads/quant storage directory -- never
the real backend/storage/* -- so running tests never touches (or is
affected by) a real dev database or its uploaded files.

Two things are deliberately env-driven and happen *before* `app.*` is ever
imported, since `app.db`'s engine and `app.config`'s paths are built once
at import time:

- DATABASE_URL is pointed at a fresh temp file for the whole test session.
- CELLMATE_PATH is picked up from the repo-root .env (the same file
  scripts/run_all.sh sources) if it isn't already set, so quantification
  tests that need the real CellMate library run for real wherever CellMate
  is actually set up, and skip themselves (see `cellmate_available` below)
  everywhere else.

SAM_SERVICE_URL / PANOPTIC_SERVICE_URL are deliberately left unset (any
inherited from a real shell env are stripped below) so segmentation calls
always hit the fast, dependency-free classical-CV placeholder models --
never a real network service -- keeping the suite hermetic and fast.
"""

from __future__ import annotations

import os
import re
import tempfile
from pathlib import Path

import pytest

_TMP_DIR = tempfile.TemporaryDirectory(prefix="ypw_backend_tests_")
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP_DIR.name}/test.db"
os.environ.pop("SAM_SERVICE_URL", None)
os.environ.pop("PANOPTIC_SERVICE_URL", None)

if "CELLMATE_PATH" not in os.environ:
    _env_file = Path(__file__).resolve().parent.parent.parent / ".env"
    if _env_file.is_file():
        m = re.search(r"^CELLMATE_PATH=(.*)$", _env_file.read_text(), re.MULTILINE)
        if m:
            os.environ["CELLMATE_PATH"] = m.group(1).strip()

from fastapi.testclient import TestClient  # noqa: E402

import app.api.quantification as quantification_api  # noqa: E402
import app.api.series as series_api  # noqa: E402
import app.services.series_delete as series_delete  # noqa: E402
from app.main import app  # noqa: E402
from app.services import quantification_compute  # noqa: E402


@pytest.fixture(scope="session")
def _session_client():
    """One ASGI lifespan (startup/shutdown) for the whole run -- cheap and
    idempotent (see app.main.on_startup, app.seed.seed_sample_project), so
    there's no need to pay for it per test."""
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def client(_session_client, tmp_path, monkeypatch):
    """The shared TestClient, but reset to a brand-new anonymous visitor
    session (clearing cookies forces a new one on the next request -- see
    app.auth.get_visitor_session) and with uploaded series/quantification
    files redirected to a per-test temp directory.

    A fresh session per test means each test's projects/series are
    invisible to every other test (see app.services.access's
    sandbox-session scoping), the same isolation two different real
    anonymous visitors would get -- without needing to wipe the shared
    database between tests."""
    _session_client.cookies.clear()
    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir()
    quant_dir = tmp_path / "quant"
    quant_dir.mkdir()
    monkeypatch.setattr(series_api, "UPLOAD_DIR", upload_dir)
    monkeypatch.setattr(series_delete, "UPLOAD_DIR", upload_dir)
    monkeypatch.setattr(quantification_api, "QUANT_DIR", quant_dir)
    return _session_client


def cellmate_available() -> bool:
    """Whether the real CellMate library (geometry/tracking/intensity) is
    importable in this environment -- see
    quantification_compute._ensure_cellmate_on_path. Tests that need it
    skip themselves when it's not, so the suite stays runnable anywhere,
    while still exercising the real thing wherever CellMate is set up
    (e.g. this project's own dev machine)."""
    try:
        quantification_compute._ensure_cellmate_on_path()
        from cellmate.image_measure import ImageMeasure  # noqa: F401
    except Exception:
        return False
    return True


requires_cellmate = pytest.mark.skipif(
    not cellmate_available(), reason="CELLMATE_PATH not set/working in this environment"
)
