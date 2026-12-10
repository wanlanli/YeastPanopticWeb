from tests.helpers import create_manual_polygon, create_project, upload_png_series


def test_create_list_update_delete_polygon(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], size=20)

    created = create_manual_polygon(client, series["id"], 0, class_id=1)
    assert created["label"] == "1001"
    assert created["source"] == "manual"

    listed = client.get(f"/api/series/{series['id']}/frame/0/polygons").json()
    assert [p["id"] for p in listed] == [created["id"]]

    r = client.put(f"/api/series/polygons/{created['id']}", json={"points": [[2, 2], [8, 2], [8, 8], [2, 8]]})
    assert r.status_code == 200
    assert r.json()["points"] == [[2, 2], [8, 2], [8, 8], [2, 8]]

    r = client.delete(f"/api/series/polygons/{created['id']}")
    assert r.status_code == 200
    assert client.get(f"/api/series/{series['id']}/frame/0/polygons").json() == []


def test_class_id_assigns_collision_free_label_across_frames(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], frames=2, size=20)

    a = create_manual_polygon(client, series["id"], 0, class_id=1)
    b = create_manual_polygon(client, series["id"], 1, class_id=1)
    assert a["label"] == "1001"
    assert b["label"] == "1002"  # scanned across the whole series, not just its own frame


def test_update_polygon_class_id_relabels_collision_free(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], size=20)

    p1 = create_manual_polygon(client, series["id"], 0, class_id=1)  # 1001
    create_manual_polygon(client, series["id"], 0, class_id=2)  # 2001

    r = client.put(f"/api/series/polygons/{p1['id']}", json={"class_id": 2})
    assert r.status_code == 200
    assert r.json()["label"] == "2002"  # 2001 already taken


def test_delete_frame_and_series_polygons(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], frames=2, size=20)
    create_manual_polygon(client, series["id"], 0, class_id=1)
    create_manual_polygon(client, series["id"], 1, class_id=1)

    r = client.delete(f"/api/series/{series['id']}/frame/0/polygons")
    assert r.status_code == 200
    assert r.json()["deleted"] == 1
    assert client.get(f"/api/series/{series['id']}/frame/1/polygons").json() != []

    r = client.delete(f"/api/series/{series['id']}/polygons")
    assert r.json()["deleted"] == 1
    assert client.get(f"/api/series/{series['id']}/frame/1/polygons").json() == []


def test_predict_point_placeholder_model(client):
    """No SAM_SERVICE_URL configured (see conftest) -- falls back to the
    classical-CV placeholder, which still returns a usable polygon list."""
    project = create_project(client)
    series = upload_png_series(client, project["id"], size=40)

    r = client.post(
        f"/api/series/{series['id']}/frame/0/predict-point",
        json={"points": [{"x": 20, "y": 20, "label": 1}]},
    )
    assert r.status_code == 200
    assert "polygons" in r.json()


def test_predict_frame_and_accept(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], size=60)

    r = client.post(f"/api/series/{series['id']}/frame/0/predict-frame")
    assert r.status_code == 200
    result = r.json()
    assert "predictions" in result

    r = client.post(
        f"/api/series/{series['id']}/frame/0/predict-frame/accept",
        json={
            "result_id": result["result_id"],
            "predictions": result["predictions"],
            "score_threshold": 0.5,
            "instance_threshold": 0.5,
            "area_threshold": 30,
        },
    )
    assert r.status_code == 200
    created = r.json()
    assert len(created) == len(result["predictions"])
    for p in created:
        assert p["source"] == "model"


def test_refine_frame_falls_back_without_cache(client):
    project = create_project(client)
    series = upload_png_series(client, project["id"], size=40)
    r = client.get(f"/api/series/{series['id']}/frame/0/refine-frame/no-such-id")
    # the placeholder model has no cache to refine from -- falls back to a
    # fresh predict-frame rather than erroring
    assert r.status_code == 200
    assert "predictions" in r.json()
