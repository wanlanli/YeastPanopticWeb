"""Covers app.api.annotations.import_mask -- uploading an existing
label-mask image/stack and importing its objects as polygons (the inverse
of the mask export endpoints in test_series.py)."""

import numpy as np

from tests.helpers import create_project, tiff_bytes, upload_png_series, upload_tiff_stack_series


def test_import_mask_matches_by_filename_and_skips_unrelated(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], frames=2, size=16)  # frame0.png, frame1.png

    mask0 = np.zeros((16, 16), dtype=np.uint16)
    mask0[1:4, 1:4] = 1011  # encoded class 1 instance 11
    mask0[10:13, 10:12] = 1011  # disconnected -- becomes its own object, not merged

    mask1 = np.zeros((16, 16), dtype=np.uint16)
    mask1[2:5, 2:5] = 1  # plain sequential id, no class encoding -- falls back to class 1 "cell"

    files = [
        ("files", ("frame0_mask.tif", tiff_bytes(mask0), "image/tiff")),
        ("files", ("frame1_masks.tif", tiff_bytes(mask1), "image/tiff")),
        ("files", ("unrelated_mask.tif", tiff_bytes(np.zeros((16, 16), dtype=np.uint16)), "image/tiff")),
    ]
    r = client.post(f"/api/series/{series['id']}/import-mask", files=files)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["imported_frames"] == [0, 1]
    assert body["objects_created"] == 3  # mask0's 2 disconnected blobs + mask1's 1 object
    assert [s["filename"] for s in body["skipped"]] == ["unrelated_mask.tif"]

    frame0_polys = client.get(f"/api/series/{series['id']}/frame/0/polygons").json()
    frame1_polys = client.get(f"/api/series/{series['id']}/frame/1/polygons").json()
    assert len(frame0_polys) == 2  # the two disconnected blobs sharing value 1011
    assert len(frame1_polys) == 1
    assert all(p["label"].startswith("1") for p in frame0_polys + frame1_polys)  # class 1 = cell


def test_reimporting_same_mask_replaces_not_duplicates(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], frames=1, size=16)
    mask = np.zeros((16, 16), dtype=np.uint16)
    mask[1:4, 1:4] = 1011
    mask[10:13, 10:12] = 1011
    mask_file = [("files", ("frame0_mask.tif", tiff_bytes(mask), "image/tiff"))]

    first = client.post(f"/api/series/{series['id']}/import-mask", files=mask_file).json()
    assert first["objects_created"] == 2

    second = client.post(f"/api/series/{series['id']}/import-mask", files=mask_file).json()
    assert second["objects_created"] == 2
    polys = client.get(f"/api/series/{series['id']}/frame/0/polygons").json()
    assert len(polys) == 2  # not 4 -- the frame's prior polygons were replaced


def test_import_mask_size_mismatch_is_skipped_not_fatal(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], frames=1, size=16)
    wrong_size_mask = np.zeros((8, 8), dtype=np.uint16)
    wrong_size_mask[1:3, 1:3] = 1

    r = client.post(
        f"/api/series/{series['id']}/import-mask",
        files=[("files", ("frame0_mask.tif", tiff_bytes(wrong_size_mask), "image/tiff"))],
    )
    assert r.status_code == 200
    body = r.json()
    assert body["imported_frames"] == []
    assert body["objects_created"] == 0
    assert "doesn't match" in body["skipped"][0]["reason"]


def test_import_mask_corrupt_file_is_skipped_not_fatal(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], frames=1, size=16)
    r = client.post(
        f"/api/series/{series['id']}/import-mask",
        files=[("files", ("frame0_mask.tif", b"not a real tiff file", "image/tiff"))],
    )
    assert r.status_code == 200
    body = r.json()
    assert body["objects_created"] == 0
    assert "could not read image" in body["skipped"][0]["reason"]


def test_import_mask_stack_for_multipage_series(client):
    project = create_project(client)
    arr = (np.random.default_rng(0).random((3, 12, 12)) * 255).astype(np.uint8)
    series = upload_tiff_stack_series(client, project["id"], arr, photometric="minisblack")

    mask_stack = np.zeros((3, 12, 12), dtype=np.uint16)
    mask_stack[0, 1:4, 1:4] = 2005  # class 2, instance 5
    mask_stack[1, 2:5, 2:5] = 1
    mask_stack[2, 3:6, 3:6] = 9001  # class 9 ("unknown"), instance 1

    r = client.post(
        f"/api/series/{series['id']}/import-mask",
        files=[("files", ("mask_stack.tif", tiff_bytes(mask_stack, photometric="minisblack"), "image/tiff"))],
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["imported_frames"] == [0, 1, 2]
    assert body["objects_created"] == 3

    frame0 = client.get(f"/api/series/{series['id']}/frame/0/polygons").json()
    frame2 = client.get(f"/api/series/{series['id']}/frame/2/polygons").json()
    assert frame0[0]["label"].startswith("2")
    assert frame2[0]["label"].startswith("9")


def test_import_mask_wrong_file_count_for_single_file_series(client):
    project = create_project(client)
    arr = (np.random.default_rng(0).random((2, 10, 10)) * 255).astype(np.uint8)
    series = upload_tiff_stack_series(client, project["id"], arr, photometric="minisblack")

    mask = np.zeros((2, 10, 10), dtype=np.uint16)
    r = client.post(
        f"/api/series/{series['id']}/import-mask",
        files=[
            ("files", ("a.tif", tiff_bytes(mask, photometric="minisblack"), "image/tiff")),
            ("files", ("b.tif", tiff_bytes(mask, photometric="minisblack"), "image/tiff")),
        ],
    )
    assert r.status_code == 400
