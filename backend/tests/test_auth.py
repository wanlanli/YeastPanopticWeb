def test_me_anonymous(client):
    r = client.get("/api/auth/me")
    assert r.status_code == 200
    assert r.json() == {"user": None}


def test_register_login_logout_roundtrip(client):
    r = client.post("/api/auth/register", json={"email": "a@example.com", "password": "password123"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["email"] == "a@example.com"
    assert "password" not in body and "password_hash" not in body

    me = client.get("/api/auth/me").json()
    assert me["user"]["email"] == "a@example.com"

    r = client.post("/api/auth/logout")
    assert r.status_code == 200
    assert client.get("/api/auth/me").json() == {"user": None}

    r = client.post("/api/auth/login", json={"email": "a@example.com", "password": "password123"})
    assert r.status_code == 200, r.text
    assert client.get("/api/auth/me").json()["user"]["email"] == "a@example.com"


def test_register_duplicate_email_rejected(client):
    client.post("/api/auth/register", json={"email": "dup@example.com", "password": "password123"})
    r = client.post("/api/auth/register", json={"email": "dup@example.com", "password": "password123"})
    assert r.status_code == 400


def test_register_short_password_rejected(client):
    r = client.post("/api/auth/register", json={"email": "short@example.com", "password": "short"})
    assert r.status_code == 400


def test_login_wrong_password_rejected(client):
    client.post("/api/auth/register", json={"email": "b@example.com", "password": "password123"})
    client.post("/api/auth/logout")
    r = client.post("/api/auth/login", json={"email": "b@example.com", "password": "wrongpassword"})
    assert r.status_code == 401


def test_login_unknown_email_rejected(client):
    r = client.post("/api/auth/login", json={"email": "nobody@example.com", "password": "password123"})
    assert r.status_code == 401
