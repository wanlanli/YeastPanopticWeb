import numpy as np

from tests.conftest import requires_cellmate
from tests.helpers import create_manual_polygon, create_project, upload_png_series, upload_tiff_stack_series


def _upload_csv_dataset(client, project_id: int, csv_text: str, kind: str = "features", series_id=None):
    data = {"project_id": project_id, "name": "manual", "kind": kind}
    if series_id is not None:
        data["series_id"] = series_id
    r = client.post(
        "/api/quantification/upload",
        data=data,
        files={"file": ("data.csv", csv_text.encode(), "text/csv")},
    )
    assert r.status_code == 200, r.text
    return r.json()


def test_list_datasets_empty(client):
    project = create_project(client)
    assert client.get(f"/api/quantification?project_id={project['id']}").json() == []


def test_upload_dataset_invalid_kind_and_suffix_rejected(client):
    project = create_project(client)
    r = client.post(
        "/api/quantification/upload",
        data={"project_id": project["id"], "name": "x", "kind": "bogus"},
        files={"file": ("data.csv", b"a,b\n1,2\n", "text/csv")},
    )
    assert r.status_code == 400

    r = client.post(
        "/api/quantification/upload",
        data={"project_id": project["id"], "name": "x", "kind": "features"},
        files={"file": ("data.txt", b"a,b\n1,2\n", "text/plain")},
    )
    assert r.status_code == 400


def test_upload_dataset_unparseable_content_rejected(client):
    project = create_project(client)
    r = client.post(
        "/api/quantification/upload",
        data={"project_id": project["id"], "name": "x", "kind": "features"},
        files={"file": ("data.json", b"not valid json {{{", "application/json")},
    )
    assert r.status_code == 400


def test_upload_dataset_and_download_and_features(client):
    project = create_project(client)
    dataset = _upload_csv_dataset(client, project["id"], "a,b\n1,2\n3,4\n")
    assert dataset["kind"] == "features"

    r = client.get(f"/api/quantification/{dataset['id']}/download")
    assert r.status_code == 200
    assert b"1,2" in r.content

    r = client.get(f"/api/quantification/{dataset['id']}/features")
    assert r.status_code == 200
    body = r.json()
    assert body["columns"] == ["a", "b"]
    assert body["total"] == 2


def test_dataset_from_other_session_is_404(client, _session_client):
    project = create_project(client)
    dataset = _upload_csv_dataset(client, project["id"], "a,b\n1,2\n")

    _session_client.cookies.clear()
    r = _session_client.get(f"/api/quantification/{dataset['id']}/download")
    assert r.status_code == 404


def test_tracking_tree_flat_csv(client):
    project = create_project(client)
    dataset = _upload_csv_dataset(
        client, project["id"], "id,parent_id\n1,\n2,1\n", kind="tracking"
    )
    r = client.get(f"/api/quantification/{dataset['id']}/tracking")
    assert r.status_code == 200
    nodes = r.json()["nodes"]
    assert {n["id"] for n in nodes} == {1, 2}


def test_tracking_tree_missing_columns_rejected(client):
    project = create_project(client)
    dataset = _upload_csv_dataset(client, project["id"], "x,y\n1,2\n", kind="tracking")
    r = client.get(f"/api/quantification/{dataset['id']}/tracking")
    assert r.status_code == 400


def test_tsne_from_precomputed_columns(client):
    project = create_project(client)
    dataset = _upload_csv_dataset(
        client, project["id"], "id,tsne_x,tsne_y\n1,0.1,0.2\n2,0.3,0.4\n"
    )
    r = client.get(f"/api/quantification/{dataset['id']}/tsne")
    assert r.status_code == 200
    body = r.json()
    assert body["x"] == [0.1, 0.3]
    assert body["ids"] == [1, 2]


def test_tsne_needs_two_numeric_columns(client):
    project = create_project(client)
    dataset = _upload_csv_dataset(client, project["id"], "id,label\n1,a\n2,b\n")
    r = client.get(f"/api/quantification/{dataset['id']}/tsne")
    assert r.status_code == 400


def test_measure_rejects_bad_region_and_channel_and_features(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], size=16)
    create_manual_polygon(client, series["id"], 0, class_id=1)

    r = client.post(
        "/api/quantification/measure",
        json={"series_id": series["id"], "channel_index": 0, "region": "not-a-region"},
    )
    assert r.status_code == 400

    r = client.post(
        "/api/quantification/measure",
        json={"series_id": series["id"], "channel_index": 0, "region": "cytoplasm"},
    )
    assert r.status_code == 400  # single-channel series has no non-DIC channel

    r = client.post(
        "/api/quantification/measure",
        json={
            "series_id": series["id"],
            "channel_index": 0,
            "region": "cytoplasm",
            "geometry_features": ["not_a_real_feature"],
        },
    )
    assert r.status_code == 400


def test_compute_rejects_series_with_no_polygons(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], size=16)
    r = client.post("/api/quantification/compute", json={"series_id": series["id"]})
    assert r.status_code == 400


@requires_cellmate
def test_compute_quantification_success(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], frames=2, size=24)
    create_manual_polygon(client, series["id"], 0, class_id=1, points=[[2, 2], [10, 2], [10, 10], [2, 10]])
    create_manual_polygon(client, series["id"], 1, class_id=1, points=[[3, 3], [11, 3], [11, 11], [3, 11]])

    r = client.post("/api/quantification/compute", json={"series_id": series["id"]})
    assert r.status_code == 200, r.text
    datasets = r.json()
    kinds = {d["kind"] for d in datasets}
    assert "features" in kinds

    features_dataset = next(d for d in datasets if d["kind"] == "features")
    page = client.get(f"/api/quantification/{features_dataset['id']}/features").json()
    assert page["total"] >= 1
    assert "area" in page["columns"]


@requires_cellmate
def test_measure_success_with_fluorescent_channel(client):
    project = create_project(client)
    arr = (np.random.default_rng(0).random((2, 24, 24)) * 255).astype(np.uint8)
    series = upload_tiff_stack_series(
        client, project["id"], arr, imagej=True, metadata={"axes": "CYX"}
    )
    assert series["channel_count"] == 2
    create_manual_polygon(client, series["id"], 0, class_id=1, points=[[2, 2], [10, 2], [10, 10], [2, 10]])

    r = client.post(
        "/api/quantification/measure",
        json={"series_id": series["id"], "channel_index": 1, "region": "cytoplasm"},
    )
    assert r.status_code == 200, r.text
    assert len(r.json()) == 1


@requires_cellmate
def test_frame_measure_endpoint(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], size=24)
    create_manual_polygon(client, series["id"], 0, class_id=1, points=[[2, 2], [10, 2], [10, 10], [2, 10]])

    r = client.get(f"/api/series/{series['id']}/frame/0/measure")
    assert r.status_code == 200
    body = r.json()
    assert "area" in body["columns"]
    assert len(body["rows"]) == 1
