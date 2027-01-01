from fastapi.testclient import TestClient

import analysis
from api.main import app


def test_create_get_and_patch_case(database, auth_cookie, monkeypatch):
    monkeypatch.setattr(analysis, "locate_missing", lambda *_args: False)
    with TestClient(app, cookies=auth_cookie) as client:
        created = client.post("/api/cases", json={"case_text": "بلاغ تجريبي يتجاوز الحد الأدنى للطول."})
        assert created.status_code == 201
        case = created.json()
        assert case["case_number"].startswith("ALP-")

        detail = client.get(f"/api/cases/{case['id']}")
        assert detail.status_code == 200
        assert detail.json()["report"] is None
        assert detail.json()["report_raw"] == ""

        updated = client.patch(f"/api/cases/{case['id']}", json={
            "case_name": "عنوان القضية", "case_type": "سرقة",
        })
        assert updated.status_code == 200
        assert updated.json()["case"]["case_name"] == "عنوان القضية"
        assert updated.json()["duplicate_case_number"] is False


def test_case_creation_rejects_short_and_whitespace_only_text(database, auth_cookie):
    with TestClient(app, cookies=auth_cookie) as client:
        for text in ("قصير", " " * 25):
            response = client.post("/api/cases", json={"case_text": text})
            assert response.status_code == 422
            assert response.json()["error"]["code"] == "invalid_request"


def test_patch_rejects_fields_outside_public_allowlist(database, case, auth_cookie):
    with TestClient(app, cookies=auth_cookie) as client:
        response = client.patch(f"/api/cases/{case}", json={"worker": "api"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_request"


def test_list_cases_includes_stats_attachments_and_starts_location_lookup(database, case, auth_cookie, monkeypatch):
    database.add_attachment(case, "note.txt", f"{case}/note.txt", "text/plain", 12, "text")
    database.update_case(case, location="رام الله")
    calls = []
    monkeypatch.setattr(analysis, "locate_missing", lambda ids, lang: calls.append((ids, lang)))
    with TestClient(app, cookies=auth_cookie) as client:
        response = client.get("/api/cases?q=تجريبية&lang=en")
    assert response.status_code == 200
    body = response.json()
    assert body["count"] == 1
    assert body["cases"][0]["attachment_count"] == 1
    assert body["cases"][0]["location"] == "رام الله"
    assert body["stats"]["total"] == 1
    assert body["stats"]["by_severity"] == [["unknown", 1]]
    assert body["stats"]["by_type_severity"] == [["عام", "unknown", 1]]
    assert calls == [([case], "en")]


def test_suggest_case_details_does_not_wait_for_geocoding(database, case, auth_cookie, monkeypatch):
    suggestion = {"case_name": "Suggested title", "location": "Ramallah"}
    monkeypatch.setattr(analysis, "suggest_details", lambda *_args: suggestion)
    monkeypatch.setattr(
        "api.routes.cases.geocode.find",
        lambda *_args: (_ for _ in ()).throw(AssertionError("suggest must not geocode synchronously")),
    )
    with TestClient(app, cookies=auth_cookie) as client:
        response = client.post(f"/api/cases/{case}/suggest")
    assert response.status_code == 200
    assert response.json() == suggestion


def test_case_detail_and_patch_return_localized_not_found(database, auth_cookie):
    with TestClient(app, cookies=auth_cookie) as client:
        response = client.get("/api/cases/999?lang=en")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "case_not_found"
    assert "not found" in response.json()["error"]["message"]


def test_authenticated_workspaces_cannot_read_each_others_cases(database, auth_cookie, auth_cookie_factory, monkeypatch):
    import analysis

    monkeypatch.setattr(analysis, "locate_missing", lambda *_args: False)
    with TestClient(app, cookies=auth_cookie) as owner, TestClient(app, cookies=auth_cookie_factory()) as another_user:
        created = owner.post("/api/cases", json={"case_text": "بلاغ خاص بمساحة المستخدم الأولى."})
        assert created.status_code == 201
        case_id = created.json()["id"]

        listing = owner.get("/api/cases")
        assert listing.json()["count"] == 1
        assert another_user.get("/api/cases").json()["count"] == 0
        assert another_user.get(f"/api/cases/{case_id}").status_code == 404


def test_legacy_shared_cases_are_not_exposed_without_authentication(database):
    import db

    with db.workspace(None):
        db.init_db()
        legacy_case = db.create_draft("بلاغ محفوظ قبل تفعيل مساحات المجرّبين.")

    with TestClient(app) as visitor:
        assert visitor.get("/api/cases").status_code == 401
        assert visitor.get(f"/api/cases/{legacy_case}").status_code == 401

    with db.workspace(None):
        assert db.get_case(legacy_case) is not None


def test_authenticated_responses_are_private_and_not_cached(database, auth_cookie):
    with TestClient(app, cookies=auth_cookie) as client:
        response = client.get("/api/cases")

    assert response.status_code == 200
    assert response.headers["cache-control"] == "private, no-store"
    assert "set-cookie" not in response.headers
