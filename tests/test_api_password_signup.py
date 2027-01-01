import pytest
from fastapi.testclient import TestClient

from api.main import app

import accounts
import config

PASSWORD = "correct horse battery"


@pytest.fixture(autouse=True)
def signup_on(monkeypatch):
    monkeypatch.setattr(config, "SIGNUP_ENABLED", True)
    accounts._failures.clear()
    yield
    accounts._failures.clear()


@pytest.fixture()
def client(database):
    with TestClient(app) as test_client:
        yield test_client


def post(client, action, address="203.0.113.5", **body):
    return client.post(f"/api/auth/password/{action}?lang=en", json=body,
                       headers={"x-forwarded-for": f"{address}, 10.0.0.1"})


def code_of(response):
    return response.json()["error"]["code"]


def sign_up(client, username="Sara.K", password=PASSWORD, **kwargs):
    return post(client, "signup", username=username, password=password, **kwargs)


def test_signup_signs_in_and_returns_a_recovery_code(client, database):
    response = sign_up(client)
    assert response.status_code == 201
    assert response.json()["user"]["name"] == "sara.k"
    assert response.headers["cache-control"] == "private, no-store"
    assert client.get("/api/cases").json()["count"] == 0
    stored = database.get_password_user("sara.k")
    assert PASSWORD not in stored["password_hash"]
    assert response.json()["recovery_code"] not in stored["recovery_hash"]


def test_accounts_do_not_see_each_others_cases(client):
    sign_up(client)
    assert client.post("/api/cases", json={"case_text": "A private report about a missing laptop."}).status_code == 201
    client.cookies.clear()
    sign_up(client, username="other")
    assert client.get("/api/cases").json()["count"] == 0


def test_signup_can_be_turned_off_without_affecting_accounts(client, monkeypatch):
    sign_up(client)
    client.cookies.clear()
    monkeypatch.setattr(config, "SIGNUP_ENABLED", False)
    assert client.get("/api/auth/providers").json()["signup"] is False
    response = sign_up(client, username="late")
    assert (response.status_code, code_of(response)) == (403, "signup_disabled")
    assert post(client, "login", username="sara.k", password=PASSWORD).status_code == 200


@pytest.mark.parametrize(("username", "password", "code"), [
    ("ab", PASSWORD, "invalid_username"),
    ("has space", PASSWORD, "invalid_username"),
    ("سارة", PASSWORD, "invalid_username"),
    ("sara", "short", "weak_password"),
    ("sara.khalil", "Sara.Khalil", "weak_password"),
])
def test_signup_rejects_bad_details(client, username, password, code):
    response = sign_up(client, username=username, password=password)
    assert (response.status_code, code_of(response)) == (422, code)
    assert not client.cookies


def test_a_taken_or_removed_username_cannot_be_registered(client):
    sign_up(client)
    client.cookies.clear()
    assert code_of(sign_up(client, username="SARA.K", password="another password")) == "username_taken"
    accounts.main(["remove", "sara.k"])
    assert code_of(sign_up(client, password="another password")) == "username_taken"
    assert not client.cookies


def test_signups_from_one_address_are_limited(client):
    for number in range(accounts.MAX_SIGNUPS_PER_ADDRESS):
        assert sign_up(client, username=f"user{number}").status_code == 201
    assert sign_up(client, username="onemore").status_code == 429
    assert sign_up(client, username="onemore", address="203.0.113.9").status_code == 201


def test_recovery_sets_a_new_password_and_works_once(client):
    code = sign_up(client).json()["recovery_code"]
    old_session = dict(client.cookies)
    client.cookies.clear()

    typed = code.lower().replace("-", " ")
    response = post(client, "recover", username="sara.k", recovery_code=typed, new_password="a brand new one")
    assert response.status_code == 200
    assert response.json()["recovery_code"] != code
    assert client.get("/api/auth/me").status_code == 200

    client.cookies.clear()
    assert client.get("/api/auth/me", cookies=old_session).status_code == 401
    client.cookies.clear()
    assert post(client, "login", username="sara.k", password=PASSWORD).status_code == 401
    assert post(client, "login", username="sara.k", password="a brand new one").status_code == 200
    again = post(client, "recover", username="sara.k", recovery_code=code, new_password="yet another one")
    assert (again.status_code, code_of(again)) == (401, "invalid_recovery_code")


def test_recovery_guesses_are_limited_and_removed_accounts_stay_removed(client):
    code = sign_up(client).json()["recovery_code"]
    client.cookies.clear()
    accounts.main(["remove", "sara.k"])
    for username in ["sara.k", "nobody", "test-google-user"] + ["sara.k"] * (accounts.MAX_FAILURES_PER_ADDRESS - 3):
        assert post(client, "recover", username=username, recovery_code=code,
                    new_password="a brand new one").status_code == 401
    assert post(client, "recover", username="sara.k", recovery_code=code,
                new_password="a brand new one").status_code == 429


def test_changing_the_password_keeps_this_session_and_ends_others(client):
    old_code = sign_up(client).json()["recovery_code"]
    other_device = dict(client.cookies)
    client.cookies.clear()
    post(client, "login", username="sara.k", password=PASSWORD)

    wrong = post(client, "change", current_password="not it", new_password="a brand new one")
    assert (wrong.status_code, code_of(wrong)) == (403, "invalid_credentials")
    weak = post(client, "change", current_password=PASSWORD, new_password="sara.k")
    assert code_of(weak) == "weak_password"

    changed = post(client, "change", current_password=PASSWORD, new_password="a brand new one")
    assert changed.status_code == 200
    assert client.get("/api/auth/me").status_code == 200
    client.cookies.clear()
    assert client.get("/api/auth/me", cookies=other_device).status_code == 401
    client.cookies.clear()
    assert post(client, "recover", username="sara.k", recovery_code=old_code,
                new_password="something else").status_code == 401


def test_only_a_signed_in_password_account_can_change_its_password(client, auth_cookie):
    body = {"current_password": "anything", "new_password": "a brand new one"}
    assert post(client, "change", **body).status_code == 401
    client.cookies.update(auth_cookie)
    response = post(client, "change", **body)
    assert (response.status_code, code_of(response)) == (422, "no_password")
