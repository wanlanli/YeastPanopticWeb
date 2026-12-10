import numpy as np

from tests.helpers import (
    create_manual_polygon,
    create_project,
    png_bytes,
    upload_png_series,
    upload_tiff_stack_series,
)


def test_upload_png_series(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], frames=3, size=20)
    assert series["source_type"] == "upload"
    assert series["frame_count"] == 3
    assert series["width"] == 20 and series["height"] == 20


def test_upload_skips_unsupported_files(client):
    project = create_project(client)
    files = [
        ("files", ("frame0.png", png_bytes(8, 8), "image/png")),
        ("files", ("notes.txt", b"hello", "text/plain")),
    ]
    r = client.post(
        "/api/series/upload", data={"project_id": project["id"], "name": "s"}, files=files
    )
    assert r.status_code == 200, r.text
    assert r.json()["frame_count"] == 1


def test_upload_with_no_supported_files_rejected(client):
    project = create_project(client)
    r = client.post(
        "/api/series/upload",
        data={"project_id": project["id"], "name": "s"},
        files=[("files", ("notes.txt", b"hello", "text/plain"))],
    )
    assert r.status_code == 400


def test_upload_single_tiff_is_multipage_series(client):
    project = create_project(client)
    arr = (np.random.default_rng(0).random((3, 12, 12)) * 255).astype(np.uint8)
    series = upload_tiff_stack_series(client, project["id"], arr, photometric="minisblack")
    assert series["source_type"] == "multipage_tiff"
    assert series["frame_count"] == 3
    assert series["width"] == 12 and series["height"] == 12


def test_register_path_nonexistent_rejected(client):
    project = create_project(client)
    r = client.post(
        "/api/series/register-path",
        json={"project_id": project["id"], "name": "s", "path": "/no/such/path"},
    )
    assert r.status_code == 400


def test_register_path_folder(client, tmp_path):
    project = create_project(client)
    folder = tmp_path / "frames"
    folder.mkdir()
    from PIL import Image

    Image.fromarray((np.random.rand(10, 10) * 255).astype(np.uint8)).save(folder / "a.png")
    Image.fromarray((np.random.rand(10, 10) * 255).astype(np.uint8)).save(folder / "b.png")

    r = client.post(
        "/api/series/register-path",
        json={"project_id": project["id"], "name": "s", "path": str(folder)},
    )
    assert r.status_code == 200, r.text
    assert r.json()["frame_count"] == 2
    assert r.json()["source_type"] == "folder"


def test_list_get_delete_series(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"])

    listed = client.get(f"/api/series?project_id={project['id']}").json()
    assert series["id"] in [s["id"] for s in listed]

    assert client.get(f"/api/series/{series['id']}").status_code == 200

    r = client.delete(f"/api/series/{series['id']}")
    assert r.status_code == 200
    assert client.get(f"/api/series/{series['id']}").status_code == 404


def test_series_from_other_session_is_404(client, _session_client):
    project = create_project(client)
    series = upload_png_series(client, project["id"])

    _session_client.cookies.clear()
    assert _session_client.get(f"/api/series/{series['id']}").status_code == 404


def test_set_series_channel(client):
    project = create_project(client)
    arr = (np.random.default_rng(0).random((2, 10, 10)) * 255).astype(np.uint8)
    series = upload_tiff_stack_series(client, project["id"], arr, imagej=True, metadata={"axes": "CYX"})
    assert series["channel_count"] == 2

    r = client.patch(f"/api/series/{series['id']}/channel", json={"dic_channel_index": 1})
    assert r.status_code == 200
    assert r.json()["dic_channel_index"] == 1

    r = client.patch(f"/api/series/{series['id']}/channel", json={"dic_channel_index": 9})
    assert r.status_code == 400


def test_frame_names_for_upload_vs_multipage(client):
    project = create_project(client)
    upload_series = upload_png_series(client, project["id"], frames=2)
    names = client.get(f"/api/series/{upload_series['id']}/frame-names").json()["names"]
    assert names == ["frame0.png", "frame1.png"]

    arr = (np.random.default_rng(0).random((2, 10, 10)) * 255).astype(np.uint8)
    stack_series = upload_tiff_stack_series(client, project["id"], arr, photometric="minisblack")
    names = client.get(f"/api/series/{stack_series['id']}/frame-names").json()["names"]
    assert names is None


def test_get_frame_png_and_out_of_range(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], frames=2)

    r = client.get(f"/api/series/{series['id']}/frame/0")
    assert r.status_code == 200
    assert r.headers["content-type"] == "image/png"

    r = client.get(f"/api/series/{series['id']}/frame/99")
    assert r.status_code == 404


def test_frame_mask_export_empty_and_with_polygon(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], frames=1, size=16)

    r = client.get(f"/api/series/{series['id']}/frame/0/mask")
    assert r.status_code == 200
    assert r.headers["content-type"] == "image/tiff"

    create_manual_polygon(client, series["id"], 0, class_id=1)
    r = client.get(f"/api/series/{series['id']}/frame/0/mask")
    assert r.status_code == 200
    assert len(r.content) > 0


def test_series_mask_export_zip_for_upload_series(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], frames=2, size=16)
    create_manual_polygon(client, series["id"], 0, class_id=1)

    r = client.get(f"/api/series/{series['id']}/mask")
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/zip"


def test_series_mask_export_tiff_for_multipage_series(client):
    project = create_project(client)
    arr = (np.random.default_rng(0).random((2, 12, 12)) * 255).astype(np.uint8)
    series = upload_tiff_stack_series(client, project["id"], arr, photometric="minisblack")
    create_manual_polygon(client, series["id"], 0, class_id=1)

    r = client.get(f"/api/series/{series['id']}/mask")
    assert r.status_code == 200
    assert r.headers["content-type"] == "image/tiff"


def test_series_mask_tracked_requires_tracking_computed(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], frames=1)
    r = client.get(f"/api/series/{series['id']}/mask?tracked=true")
    assert r.status_code == 400


def test_series_tracking_map_empty_before_compute(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], frames=1)
    r = client.get(f"/api/series/{series['id']}/tracking")
    assert r.status_code == 200
    body = r.json()
    assert body["dataset_id"] is None
    assert body["frame_track_map"] == {}
