from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient

from api.main import app
from api.routes import auth

import config


class ProviderResponse:
    def __init__(self, payload):
        self.payload = payload

    def raise_for_status(self):
        pass

    def json(self):
        return self.payload


def test_auth_providers_require_a_client_id_and_secret(database, monkeypatch):
    monkeypatch.setattr(auth, "GOOGLE_CLIENT_ID", "google-client")
    monkeypatch.setattr(auth, "GOOGLE_CLIENT_SECRET", "")
    monkeypatch.setattr(auth, "FACEBOOK_APP_ID", "facebook-client")
    monkeypatch.setattr(auth, "FACEBOOK_APP_SECRET", "facebook-secret")

    with TestClient(app) as client:
        response = client.get("/api/auth/providers")

    assert response.json() == {"google": False, "facebook": True, "signup": False}


def test_workspace_api_requires_an_authenticated_session(database):
    with TestClient(app) as client:
        response = client.get("/api/cases")

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "login_required"


def test_logout_revokes_the_session(database, auth_cookie):
    with TestClient(app, cookies=auth_cookie) as client:
        authenticated = client.get("/api/auth/me")
        response = client.post("/api/auth/logout")
        revoked = client.get("/api/auth/me")

    assert authenticated.status_code == 200
    assert response.status_code == 200
    assert response.headers["cache-control"] == "private, no-store"
    assert revoked.status_code == 401


def test_auth_profile_updates_display_name_without_changing_provider_name(database, auth_cookie):
    database.upsert_oauth_user(
        "google", "test-google-user", name="Provider name", email="user@example.com",
    )
    with TestClient(app, cookies=auth_cookie) as client:
        before = client.get("/api/auth/me")
        updated = client.patch("/api/auth/me", json={"display_name": "  Field investigator  "})
        after = client.get("/api/auth/me")

    assert before.status_code == 200
    assert before.json()["display_name"] is None
    assert updated.status_code == 200
    assert updated.headers["cache-control"] == "private, no-store"
    assert updated.json()["display_name"] == "Field investigator"
    assert updated.json()["name"] == "Provider name"
    assert after.json()["display_name"] == "Field investigator"


def test_auth_profile_rejects_blank_display_name(database, auth_cookie):
    with TestClient(app, cookies=auth_cookie) as client:
        response = client.patch("/api/auth/me", json={"display_name": "   "})

    assert response.status_code == 422


def test_auth_profile_requires_a_session(database):
    with TestClient(app) as client:
        response = client.patch("/api/auth/me", json={"display_name": "Investigator"})

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "login_required"


@pytest.mark.parametrize(
    ("provider", "client_id_setting", "client_secret_setting", "state_cookie"),
    [
        ("google", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", auth.GOOGLE_STATE_COOKIE),
        ("facebook", "FACEBOOK_APP_ID", "FACEBOOK_APP_SECRET", auth.OAUTH_STATE_COOKIE),
    ],
)
def test_oauth_login_redirects_with_public_callback_and_state_cookie(
    database, monkeypatch, provider, client_id_setting, client_secret_setting, state_cookie
):
    monkeypatch.setattr(auth, client_id_setting, "client-id")
    monkeypatch.setattr(auth, client_secret_setting, "client-secret")
    monkeypatch.setattr(auth, "ALPHA_PUBLIC_URL", "https://alpha.example")

    with TestClient(app) as client:
        response = client.get(f"/api/auth/{provider}/login", follow_redirects=False)

    assert response.status_code == 302
    location = urlparse(response.headers["location"])
    query = parse_qs(location.query)
    assert query["redirect_uri"] == [f"https://alpha.example/api/auth/{provider}/callback"]
    assert len(query["state"][0]) >= 32
    cookie = response.headers["set-cookie"]
    assert state_cookie in cookie
    assert "HttpOnly" in cookie
    assert "Max-Age=600" in cookie


@pytest.mark.parametrize(
    ("provider", "client_id_setting", "client_secret_setting", "state_cookie"),
    [
        ("google", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", auth.GOOGLE_STATE_COOKIE),
        ("facebook", "FACEBOOK_APP_ID", "FACEBOOK_APP_SECRET", auth.OAUTH_STATE_COOKIE),
    ],
)
def test_oauth_callback_rejects_invalid_state(
    database, monkeypatch, provider, client_id_setting, client_secret_setting, state_cookie
):
    monkeypatch.setattr(auth, client_id_setting, "client-id")
    monkeypatch.setattr(auth, client_secret_setting, "client-secret")

    with TestClient(app) as client:
        client.get(f"/api/auth/{provider}/login", follow_redirects=False)
        response = client.get(
            f"/api/auth/{provider}/callback?code=code&state=invalid",
            follow_redirects=False,
        )

    assert response.status_code == 302
    assert response.headers["location"] == "/login?error=invalid_state"
    assert not client.cookies.get(auth.SESSION_COOKIE)
    assert state_cookie in client.cookies


@pytest.mark.parametrize("provider", ["google", "facebook"])
def test_oauth_callback_creates_session_and_uses_browser_language(database, monkeypatch, provider):
    monkeypatch.setattr(auth, "ALPHA_PUBLIC_URL", "https://alpha.example")
    monkeypatch.setattr(auth, "GOOGLE_CLIENT_ID", "google-client")
    monkeypatch.setattr(auth, "GOOGLE_CLIENT_SECRET", "google-secret")
    monkeypatch.setattr(auth, "FACEBOOK_APP_ID", "facebook-client")
    monkeypatch.setattr(auth, "FACEBOOK_APP_SECRET", "facebook-secret")

    if provider == "google":
        monkeypatch.setattr(
            auth.requests,
            "post",
            lambda *args, **kwargs: ProviderResponse({"access_token": "access-token"}),
        )
        monkeypatch.setattr(
            auth.requests,
            "get",
            lambda *args, **kwargs: ProviderResponse({
                "sub": "google-user-42",
                "name": "Test User",
                "email": "test@example.com",
                "email_verified": True,
            }),
        )
    else:
        responses = iter([
            ProviderResponse({"access_token": "access-token"}),
            ProviderResponse({
                "id": "facebook-user-42",
                "name": "Test User",
                "email": "test@example.com",
                "picture": {"data": {"url": "https://images.example/test.png"}},
            }),
        ])
        monkeypatch.setattr(auth.requests, "get", lambda *args, **kwargs: next(responses))

    with TestClient(app) as client:
        login = client.get(f"/api/auth/{provider}/login", follow_redirects=False)
        state = parse_qs(urlparse(login.headers["location"]).query)["state"][0]
        callback = client.get(
            f"/api/auth/{provider}/callback?code=auth-code&state={state}",
            headers={"accept-language": "en-US"},
            follow_redirects=False,
        )
        user = client.get("/api/auth/me")

    assert callback.status_code == 302
    assert callback.headers["location"] == "/cases?lang=en"
    session_cookie = callback.headers["set-cookie"]
    assert auth.SESSION_COOKIE in session_cookie
    assert "HttpOnly" in session_cookie
    assert "SameSite=lax" in session_cookie
    assert "Max-Age=2592000" in session_cookie
    assert user.status_code == 200
    assert user.headers["cache-control"] == "private, no-store"
    assert user.json()["provider"] == provider
    assert user.json()["name"] == "Test User"
    assert user.json()["email"] == "test@example.com"


def _google_sign_in(client, monkeypatch, email):
    monkeypatch.setattr(auth, "GOOGLE_CLIENT_ID", "google-client")
    monkeypatch.setattr(auth, "GOOGLE_CLIENT_SECRET", "google-secret")
    monkeypatch.setattr(auth.requests, "post",
                        lambda *args, **kwargs: ProviderResponse({"access_token": "access-token"}))
    monkeypatch.setattr(auth.requests, "get", lambda *args, **kwargs: ProviderResponse({
        "sub": "google-user-77", "name": "Test User", "email": email, "email_verified": True,
    }))
    login = client.get("/api/auth/google/login", follow_redirects=False)
    state = parse_qs(urlparse(login.headers["location"]).query)["state"][0]
    return client.get(f"/api/auth/google/callback?code=auth-code&state={state}", follow_redirects=False)


@pytest.mark.parametrize("email", ["stranger@example.com", None])
def test_sign_in_rejects_an_email_outside_the_allowlist(database, monkeypatch, email):
    monkeypatch.setattr(config, "ALLOWED_EMAILS", frozenset({"allowed@example.com"}))
    with TestClient(app) as client:
        callback = _google_sign_in(client, monkeypatch, email)
        assert callback.headers["location"] == "/login?error=not_allowed"
        assert not client.cookies.get(auth.SESSION_COOKIE)
        assert client.get("/api/auth/me").status_code == 401


def test_removing_an_email_from_the_allowlist_ends_its_session(database, monkeypatch):
    monkeypatch.setattr(config, "ALLOWED_EMAILS", frozenset({"allowed@example.com"}))
    with TestClient(app) as client:
        callback = _google_sign_in(client, monkeypatch, "Allowed@Example.com")
        assert callback.headers["location"].startswith("/cases")
        assert client.get("/api/cases").status_code == 200

        monkeypatch.setattr(config, "ALLOWED_EMAILS", frozenset({"someone-else@example.com"}))
        assert client.get("/api/auth/me").status_code == 401
        assert client.get("/api/cases").status_code == 401
