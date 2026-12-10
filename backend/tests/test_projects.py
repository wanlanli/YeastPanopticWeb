from tests.helpers import create_project


def test_create_and_get_project(client):
    created = create_project(client, "My Project")
    assert created["name"] == "My Project"

    r = client.get(f"/api/projects/{created['id']}")
    assert r.status_code == 200
    assert r.json()["id"] == created["id"]


def test_list_projects_includes_sample_and_own_only(client):
    create_project(client, "Mine")
    projects = client.get("/api/projects").json()
    names = {p["name"] for p in projects}
    assert "Mine" in names
    # the seeded sample project (see app.seed) is world-readable
    assert any(p["is_sample"] for p in projects)


def test_anonymous_sandbox_project_invisible_to_other_session(client, _session_client):
    created = create_project(client, "Private To Me")

    _session_client.cookies.clear()  # simulate a second, unrelated anonymous visitor
    other_list = _session_client.get("/api/projects").json()
    assert created["id"] not in [p["id"] for p in other_list]

    r = _session_client.get(f"/api/projects/{created['id']}")
    assert r.status_code == 404  # not 403 -- existence of someone else's project isn't revealed


def test_get_nonexistent_project_404(client):
    r = client.get("/api/projects/999999")
    assert r.status_code == 404


def test_delete_project(client):
    created = create_project(client, "To Delete")
    r = client.delete(f"/api/projects/{created['id']}")
    assert r.status_code == 200
    assert client.get(f"/api/projects/{created['id']}").status_code == 404


def test_sample_project_cannot_be_deleted(client):
    projects = client.get("/api/projects").json()
    sample = next(p for p in projects if p["is_sample"])
    r = client.delete(f"/api/projects/{sample['id']}")
    assert r.status_code == 403
    assert client.get(f"/api/projects/{sample['id']}").status_code == 200


def test_deleting_project_cascades_to_its_series(client):
    from tests.helpers import upload_png_series

    project = create_project(client, "Cascade")
    series = upload_png_series(client, project["id"])

    client.delete(f"/api/projects/{project['id']}")
    assert client.get(f"/api/series/{series['id']}").status_code == 404
