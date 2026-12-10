"""Rasterizing stored polygon annotations back into label-mask images/stacks
(the inverse of segmentation: polygons -> a mask a downstream tool can read),
and the reverse of that reverse: reading an existing label-mask image/stack
(one this app exported earlier, or one made elsewhere) back into per-object
polygons, for app.api.annotations.import_mask."""

from __future__ import annotations

import io
import re
from pathlib import Path

import numpy as np
import tifffile
from PIL import Image
from skimage.draw import polygon as sk_polygon
from skimage.measure import label as _connected_components

from app.services.segmentation.mask_utils import mask_to_polygon
from app.services.segmentation.yeast_categories import YEAST_CATEGORIES

# Valid *object* classes under this app's `1000*class+instance` convention
# -- excludes class 0 ("background"), which a real object is never labeled
# with: pixel value 0 already means "no object" (see objects_from_mask), so
# a small raw value (e.g. a plain sequential instance id with no class
# encoding at all, 1, 2, 3, ...) must NOT be read as "class 0, instance N".
_MIN_KNOWN_CLASS_ID = 1
_MAX_KNOWN_CLASS_ID = max(c["id"] for c in YEAST_CATEGORIES)
# Fallback class for an uploaded mask value that doesn't look like this
# app's own `1000*class+instance` convention -- the same generic class
# placeholder auto-segmentation (ThresholdBlobModel) labels everything with.
_DEFAULT_IMPORT_CLASS_ID = 1  # "cell"

# A trailing "_mask"/"_masks"/"-mask"/"-masks"/"mask"/"masks" on a mask
# file's stem, case-insensitive -- matches the naming this app's own mask
# export uses (`{stem}_mask.tif`, see app.api.series._source_stem).
_MASK_SUFFIX_RE = re.compile(r"[-_]?masks?$", re.IGNORECASE)


def _polygon_label(label: str, fallback_index: int) -> int:
    try:
        return int(label)
    except (TypeError, ValueError):
        return fallback_index


def unique_raster_ids(labels: list[str]) -> list[int]:
    """One distinct mask value per polygon, for analysis that must see every
    polygon as its own object. A polygon keeps its own label as long as no
    earlier polygon on the frame already took it; a duplicate (e.g. two
    model polygons both saved as "1011") gets the lowest free instance in
    the same class, so the `1000*class + instance` encoding -- and with it
    the class -- is preserved. Without this, rasterizing duplicates merges
    them into one disconnected object, which CellMate can't measure."""
    taken: set[int] = set()
    ids = []
    for i, label in enumerate(labels, start=1):
        value = _polygon_label(label, i)
        if value in taken:
            base = (value // 1000) * 1000
            value = next(base + k for k in range(1, 1000) if base + k not in taken)
        taken.add(value)
        ids.append(value)
    return ids


def rasterize_polygons(
    polygons: list[tuple[str, list[list[float]]]], height: int, width: int
) -> np.ndarray:
    """polygons: list of (label, points) where points are [x, y] pairs.
    Later polygons in the list win on overlap."""
    mask = np.zeros((height, width), dtype=np.uint16)
    for i, (label, points) in enumerate(polygons, start=1):
        if len(points) < 3:
            continue
        pts = np.array(points)
        rows = pts[:, 1]
        cols = pts[:, 0]
        rr, cc = sk_polygon(rows, cols, shape=(height, width))
        mask[rr, cc] = _polygon_label(label, i)
    return mask


def mask_to_tiff_bytes(mask: np.ndarray) -> bytes:
    buf = io.BytesIO()
    tifffile.imwrite(buf, mask)
    return buf.getvalue()


def mask_stack_to_tiff_bytes(frames: list[np.ndarray]) -> bytes:
    buf = io.BytesIO()
    tifffile.imwrite(buf, np.stack(frames))
    return buf.getvalue()


def strip_mask_suffix(stem: str) -> str:
    """Best-effort reversal of this app's own mask-export naming (see
    `_MASK_SUFFIX_RE`) back to the original frame's stem, so a mask file
    exported from a frame -- then re-uploaded to edit -- matches the frame
    it came from. Returns `stem` unchanged if it has no such suffix."""
    return _MASK_SUFFIX_RE.sub("", stem)


def match_mask_files_to_frames(frame_stems: list[str], mask_filenames: list[str]) -> dict[int, int]:
    """Match each uploaded mask filename to the frame (by index into
    `frame_stems`) it was exported from, case-insensitively, via
    `strip_mask_suffix`. Returns {frame_index: index into mask_filenames};
    a mask filename with no match (an unrelated file, or one whose name
    this app can't interpret) is simply absent -- the caller reports it
    back to the user as skipped rather than failing the whole upload."""
    lookup = {stem.lower(): i for i, stem in enumerate(frame_stems)}
    matched: dict[int, int] = {}
    for mask_index, filename in enumerate(mask_filenames):
        stripped = strip_mask_suffix(Path(filename).stem).lower()
        frame_index = lookup.get(stripped)
        if frame_index is not None and frame_index not in matched:
            matched[frame_index] = mask_index
    return matched


def read_mask_image(data: bytes, filename: str) -> np.ndarray:
    """Decode an uploaded 2D label-mask image (tiff/png/jpeg) into an
    integer array. Collapses an accidental extra color-channel axis (e.g. a
    mask saved as RGB with its label value repeated in every channel) down
    to 2D by taking the first channel -- only the label values matter here,
    not the pixel format."""
    suffix = Path(filename).suffix.lower()
    if suffix in (".tif", ".tiff"):
        arr = tifffile.imread(io.BytesIO(data))
    else:
        arr = np.array(Image.open(io.BytesIO(data)))
    if arr.ndim == 3:
        arr = arr[..., 0]
    return arr


def read_mask_stack(data: bytes, filename: str) -> list[np.ndarray]:
    """Decode an uploaded mask TIFF (see `mask_stack_to_tiff_bytes`) into
    one 2D array per page/frame -- a single page comes back as a
    one-element list."""
    arr = tifffile.imread(io.BytesIO(data))
    if arr.ndim == 2:
        return [arr]
    if arr.ndim == 3:
        return [arr[i] for i in range(arr.shape[0])]
    raise ValueError(f"Unsupported mask stack shape {arr.shape}")


def objects_from_mask(mask: np.ndarray) -> list[dict]:
    """Vectorize every individual object in an uploaded 2D label mask into
    a polygon, for re-importing as this app's own per-object polygon
    annotations. One label value does not always mean one object -- it can
    cover several disconnected regions (an arbitrary/foreign mask, or
    touching objects that happen to share a value) -- so each connected
    component of a given value becomes its own polygon. A value that
    follows this app's own `1000*class+instance` convention (see
    `rasterize_polygons`) keeps its class; anything else (an arbitrary
    instance id, a binary 0/1 mask, ...) falls back to the generic "cell"
    class, the same way an unclassified auto-segmentation detection does."""
    objects: list[dict] = []
    for value in np.unique(mask):
        value = int(value)
        if value == 0:
            continue
        class_id = value // 1000
        if not (_MIN_KNOWN_CLASS_ID <= class_id <= _MAX_KNOWN_CLASS_ID):
            class_id = _DEFAULT_IMPORT_CLASS_ID

        region = mask == value
        cc = _connected_components(region, connectivity=2)
        for component in range(1, int(cc.max()) + 1):
            polygon = mask_to_polygon(cc == component)
            if polygon is None:
                continue
            objects.append({"class_id": class_id, "points": polygon})
    return objects
