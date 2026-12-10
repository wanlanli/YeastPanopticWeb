"""Small, reusable building blocks for the API tests -- keeps individual
test functions focused on what they're actually asserting instead of
image/project/series boilerplate."""

from __future__ import annotations

import io

import numpy as np
import tifffile
from PIL import Image


def png_bytes(width: int = 16, height: int = 16, seed: int = 0) -> bytes:
    rng = np.random.default_rng(seed)
    arr = (rng.random((height, width)) * 255).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(arr).save(buf, format="PNG")
    return buf.getvalue()


def tiff_bytes(arr: np.ndarray, **kwargs) -> bytes:
    buf = io.BytesIO()
    tifffile.imwrite(buf, arr, **kwargs)
    return buf.getvalue()


def create_project(client, name: str = "Test Project") -> dict:
    r = client.post("/api/projects", json={"name": name})
    assert r.status_code == 200, r.text
    return r.json()


def upload_png_series(client, project_id: int, name: str = "s", frames: int = 2, size: int = 16) -> dict:
    """A "folder/upload" series made of `frames` separate PNG files, so
    tests get stable, index-aligned frame filenames (f"frame{i}.png")."""
    files = [
        ("files", (f"frame{i}.png", png_bytes(size, size, seed=i), "image/png")) for i in range(frames)
    ]
    r = client.post(
        "/api/series/upload",
        data={"project_id": project_id, "name": name},
        files=files,
    )
    assert r.status_code == 200, r.text
    return r.json()


def upload_tiff_stack_series(client, project_id: int, arr: np.ndarray, name: str = "stack", **tiff_kwargs) -> dict:
    """A "multipage_tiff" series from one stacked array (frame axis first)."""
    data = tiff_bytes(arr, **tiff_kwargs)
    r = client.post(
        "/api/series/upload",
        data={"project_id": project_id, "name": name},
        files=[("files", ("stack.tif", data, "image/tiff"))],
    )
    assert r.status_code == 200, r.text
    return r.json()


def create_manual_polygon(
    client, series_id: int, frame_index: int, class_id: int = 1, points: list[list[float]] | None = None
) -> dict:
    points = points or [[1, 1], [5, 1], [5, 5], [1, 5]]
    r = client.post(
        f"/api/series/{series_id}/frame/{frame_index}/polygons",
        json={"points": points, "source": "manual", "class_id": class_id},
    )
    assert r.status_code == 200, r.text
    return r.json()
