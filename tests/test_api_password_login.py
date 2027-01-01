import pytest
from fastapi.testclient import TestClient

from api.main import app

import accounts
import config


@pytest.fixture(autouse=True)
def no_failures():
    accounts._failures.clear()
    yield
    accounts._failures.clear()


@pytest.fixture()
def password(database, capsys):
    assert accounts.main(["add", "Investigator"]) == 0
    return capsys.readouterr().out.split("password: ")[1].strip()


def sign_in(client, username, password, address="203.0.113.5"):
    return client.post("/api/auth/password/login?lang=en", json={"username": username, "password": password},
                       headers={"x-forwarded-for": f"{address}, 10.0.0.1"})


def test_sign_in_opens_a_private_workspace(database, password, monkeypatch):
    # The email list is for Google and Facebook; an account made by the administrator is allowed.
    monkeypatch.setattr(config, "ALLOWED_EMAILS", frozenset({"someone@example.com"}))
    with TestClient(app) as client:
        response = sign_in(client, " INVESTIGATOR ", password)
        assert response.status_code == 200
        assert response.json()["provider"] == "password"
        assert response.json()["name"] == "investigator"
        assert "password_hash" not in response.text
        assert "HttpOnly" in response.headers["set-cookie"]
        assert response.headers["cache-control"] == "private, no-store"
        assert client.get("/api/auth/me").status_code == 200
        assert client.get("/api/cases").json()["count"] == 0


@pytest.mark.parametrize("username", ["investigator", "nobody"])
def test_wrong_credentials_get_the_same_answer(password, username):
    with TestClient(app) as client:
        response = sign_in(client, username, "wrong-password")
        assert response.status_code == 401
        assert response.json()["error"] == {"code": "invalid_credentials",
                                            "message": "Incorrect username or password."}
        assert not client.cookies


def test_a_google_user_cannot_be_reached_by_password(database):
    with TestClient(app) as client:
        assert sign_in(client, "test-google-user", "anything").status_code == 401


def test_repeated_failures_block_the_address_but_not_others(password):
    with TestClient(app) as client:
        for _ in range(accounts.MAX_FAILURES_PER_ADDRESS):
            assert sign_in(client, "investigator", "wrong").status_code == 401
        assert sign_in(client, "investigator", password).status_code == 429
        assert sign_in(client, "investigator", password, address="203.0.113.9").status_code == 200


def test_a_forged_forwarded_address_does_not_avoid_the_block(password):
    with TestClient(app) as client:
        for attempt in range(accounts.MAX_FAILURES_PER_ADDRESS):
            sign_in(client, "investigator", "wrong", address=f"198.51.100.{attempt}, 203.0.113.5")
        assert sign_in(client, "investigator", password).status_code == 429


@pytest.mark.parametrize("command", ["reset", "remove"])
def test_reset_and_remove_end_sessions_and_the_old_password(password, command):
    with TestClient(app) as client:
        assert sign_in(client, "investigator", password).status_code == 200
        assert accounts.main([command, "investigator"]) == 0
        assert client.get("/api/auth/me").status_code == 401
        assert sign_in(client, "investigator", password).status_code == 401


def test_password_is_stored_only_as_a_salted_hash(database, password):
    stored = database.get_password_user("investigator")["password_hash"]
    assert password not in stored
    assert accounts.hash_password(password) != stored


def test_add_refuses_an_existing_or_invalid_username(password):
    assert accounts.main(["add", "investigator"]) == 1
    assert accounts.main(["add", "no spaces"]) == 2
