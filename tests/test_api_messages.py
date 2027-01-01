from fastapi.testclient import TestClient

import chat
import db
from api.main import app


def test_list_messages_includes_attachments(database, auth_cookie):
    message_id = database.add_message(chat.GLOBAL_CHAT, "user", "سؤال")
    database.add_attachment(chat.GLOBAL_CHAT, "context.txt", "0/context.txt", "text/plain", 1, "text",
                            message_id=message_id)
    with TestClient(app, cookies=auth_cookie) as client:
        response = client.get("/api/chat/messages")
    assert response.status_code == 200
    assert response.json()[0]["attachments"][0]["file_name"] == "context.txt"


def test_send_message_starts_reply_and_accepts_upload(database, case, auth_cookie, monkeypatch):
    saved = {}

    def fake_ask(text, lang, files, focus_case_id=None, request_id=None, investigator_name=None):
        saved.update(text=text, lang=lang, files=files, focus_case_id=focus_case_id,
                     investigator_name=investigator_name)
        return 12, 13, len(files), []

    monkeypatch.setattr(chat, "ask", fake_ask)
    with TestClient(app, cookies=auth_cookie) as client:
        response = client.post(
            "/api/chat/messages?lang=en",
            data={"text": "follow up", "case_id": str(case)},
            files=[("files", ("note.txt", b"new evidence", "text/plain"))],
        )
    assert response.status_code == 202
    assert response.json()["reply_id"] == 13
    assert saved["lang"] == "en"
    assert saved["focus_case_id"] == case
    assert saved["files"][0].name == "note.txt"
    assert saved["files"][0].getvalue() == b"new evidence"
    assert saved["investigator_name"] is None


def test_send_message_without_an_open_case(database, auth_cookie, monkeypatch):
    saved = {}
    monkeypatch.setattr(chat, "ask", lambda text, lang, files, focus_case_id=None, request_id=None,
                               investigator_name=None:
                        saved.update(focus_case_id=focus_case_id, investigator_name=investigator_name)
                        or (1, 2, 0, []))
    with TestClient(app, cookies=auth_cookie) as client:
        response = client.post("/api/chat/messages", data={"text": "how many thefts?"})
    assert response.status_code == 202
    assert saved["focus_case_id"] is None


def test_send_message_uses_custom_name_then_provider_name(database, auth_cookie, monkeypatch):
    user = database.upsert_oauth_user("google", "test-google-user", name="Provider name")
    saved_names = []
    monkeypatch.setattr(
        chat,
        "ask",
        lambda *args, investigator_name=None, **kwargs:
            (saved_names.append(investigator_name) or (1, 2, 0, [])),
    )
    with TestClient(app, cookies=auth_cookie) as client:
        first = client.post("/api/chat/messages", data={"text": "first"})
        database.update_auth_user_display_name(user["id"], "Chosen name")
        second = client.post("/api/chat/messages", data={"text": "second"})

    assert first.status_code == second.status_code == 202
    assert saved_names == ["Provider name", "Chosen name"]


def test_send_message_rejects_an_unknown_case(database, auth_cookie, monkeypatch):
    monkeypatch.setattr(chat, "ask", lambda *a, **kw: (_ for _ in ()).throw(AssertionError("called")))
    with TestClient(app, cookies=auth_cookie) as client:
        response = client.post("/api/chat/messages", data={"text": "q", "case_id": "999"})
    assert response.status_code == 404


def test_send_message_rejects_an_empty_message(database, auth_cookie):
    with TestClient(app, cookies=auth_cookie) as client:
        response = client.post("/api/chat/messages", data={"text": "  "})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "empty_message"


def test_retry_only_accepts_failed_assistant_replies(database, auth_cookie, monkeypatch):
    failed_reply = db.add_message(chat.GLOBAL_CHAT, "assistant", "failed", status="failed")
    user_message = db.add_message(chat.GLOBAL_CHAT, "user", "question")
    retried = []
    monkeypatch.setattr(chat, "retry", lambda msg_id, lang: retried.append(msg_id))
    with TestClient(app, cookies=auth_cookie) as client:
        response = client.post(f"/api/messages/{failed_reply}/retry")
        invalid = client.post(f"/api/messages/{user_message}/retry")
    assert response.status_code == 202
    assert invalid.status_code == 422
    assert retried == [failed_reply]


def test_clear_messages_uses_core_chat_logic(database, auth_cookie, monkeypatch):
    calls = []
    monkeypatch.setattr(chat, "clear", lambda: calls.append(True))
    with TestClient(app, cookies=auth_cookie) as client:
        response = client.delete("/api/chat/messages")
    assert response.status_code == 204
    assert calls == [True]


def test_chat_history_is_private_to_each_workspace(database, auth_cookie, auth_cookie_factory, monkeypatch):
    import db

    def save_message(text, _lang, *_args, **_kwargs):
        question_id = db.add_message(chat.GLOBAL_CHAT, "user", text)
        reply_id = db.add_message(chat.GLOBAL_CHAT, "assistant", "private reply", reply_to=question_id)
        return question_id, reply_id, 0, []

    monkeypatch.setattr(chat, "ask", save_message)
    with TestClient(app, cookies=auth_cookie) as owner, TestClient(app, cookies=auth_cookie_factory()) as visitor:
        sent = owner.post("/api/chat/messages", data={"text": "private question"})

        assert sent.status_code == 202
        assert len(owner.get("/api/chat/messages").json()) == 2
        assert visitor.get("/api/chat/messages").json() == []
