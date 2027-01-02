import csv
import contextvars
import datetime
import io
import os
import re
import sqlite3
import threading
from contextlib import contextmanager

import config
from config import DB_PATH

_workspace_id = contextvars.ContextVar("alpha_workspace_id", default=None)
_initialized_workspaces = set()
_workspace_init_lock = threading.Lock()

# Columns the app may change through update_case().
EDITABLE = {"case_name", "case_number", "case_type", "location", "date", "case_text",
            "report_text", "status", "severity", "error", "latitude", "longitude", "worker"}


@contextmanager
def workspace(workspace_id):
    if workspace_id is not None and not re.fullmatch(r"[a-f0-9]{64}", workspace_id):
        raise ValueError("Invalid workspace ID")
    token = _workspace_id.set(workspace_id)
    try:
        yield
    finally:
        _workspace_id.reset(token)


def current_db_path():
    workspace_id = _workspace_id.get()
    if workspace_id is None:
        return DB_PATH
    return os.path.join(os.path.dirname(DB_PATH), "workspaces", workspace_id, os.path.basename(DB_PATH))


def current_attachments_dir():
    workspace_id = _workspace_id.get()
    if workspace_id is None:
        from config import ATTACHMENTS_DIR

        return ATTACHMENTS_DIR
    return os.path.join(os.path.dirname(current_db_path()), "attachments")


def upsert_oauth_user(provider, provider_user_id, name=None, email=None, picture=None):
    with workspace(None):
        with db() as conn:
            conn.execute(
                """
                INSERT INTO users (provider, provider_user_id, name, email, picture)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(provider, provider_user_id) DO UPDATE SET
                    name=excluded.name,
                    email=excluded.email,
                    picture=excluded.picture
                """,
                (provider, provider_user_id, name, email, picture),
            )
            row = conn.execute(
                "SELECT * FROM users WHERE provider=? AND provider_user_id=?",
                (provider, provider_user_id),
            ).fetchone()
    return dict(row)


def get_password_user(username):
    with workspace(None):
        with db() as conn:
            row = conn.execute("SELECT * FROM users WHERE provider='password' AND provider_user_id=?",
                               (username,)).fetchone()
    return dict(row) if row else None


def list_password_users():
    with workspace(None):
        with db() as conn:
            rows = conn.execute("SELECT * FROM users WHERE provider='password' ORDER BY provider_user_id").fetchall()
    return [dict(row) for row in rows]


def create_password_user(username, password_hash, recovery_hash):
    """The new account, or None when the username is taken. A removed account still holds its
    username: whoever registered it again would otherwise get its cases."""
    with workspace(None):
        with db() as conn:
            created = conn.execute(
                """
                INSERT INTO users (provider, provider_user_id, name, password_hash, recovery_hash)
                VALUES ('password', ?, ?, ?, ?)
                ON CONFLICT(provider, provider_user_id) DO NOTHING
                """,
                (username, username, password_hash, recovery_hash),
            ).rowcount
    return get_password_user(username) if created else None


def set_password_user(username, password_hash, recovery_hash=None):
    """Create the account or change its password, and end its open sessions. None disables it."""
    with workspace(None):
        with db() as conn:
            conn.execute(
                """
                INSERT INTO users (provider, provider_user_id, name, password_hash, recovery_hash)
                VALUES ('password', ?, ?, ?, ?)
                ON CONFLICT(provider, provider_user_id) DO UPDATE SET
                    password_hash=excluded.password_hash,
                    recovery_hash=excluded.recovery_hash
                """,
                (username, username, password_hash, recovery_hash),
            )
            conn.execute(
                """
                DELETE FROM auth_sessions WHERE user_id =
                    (SELECT id FROM users WHERE provider='password' AND provider_user_id=?)
                """,
                (username,),
            )


def create_auth_session(user_id, token_hash, lifetime_seconds):
    expires = datetime.datetime.utcnow() + datetime.timedelta(seconds=lifetime_seconds)
    with workspace(None):
        with db() as conn:
            conn.execute(
                "INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
                (token_hash, user_id, expires.isoformat(" ")),
            )


def get_auth_user(token_hash):
    with workspace(None):
        with db() as conn:
            row = conn.execute(
                """
                SELECT u.* FROM auth_sessions s
                JOIN users u ON u.id=s.user_id
                WHERE s.token_hash=? AND s.expires_at > ?
                """,
                (token_hash, datetime.datetime.utcnow().isoformat(" ")),
            ).fetchone()
    # Checked on every request, so removing an email also ends that person's open sessions.
    # Password accounts are created by the administrator, so the email list does not apply.
    if row and (row["provider"] in ("password", "google") or config.email_allowed(row["email"])):
        return dict(row)
    return None


def update_auth_user_display_name(user_id, display_name):
    with workspace(None):
        with db() as conn:
            conn.execute("UPDATE users SET display_name=? WHERE id=?", (display_name, user_id))
            row = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
    return dict(row) if row else None


def delete_auth_session(token_hash):
    with workspace(None):
        with db() as conn:
            conn.execute("DELETE FROM auth_sessions WHERE token_hash=?", (token_hash,))


def initialize_workspace(error, worker):
    path = current_db_path()
    with _workspace_init_lock:
        if path in _initialized_workspaces:
            return
        existed = os.path.isfile(path)
        init_db()
        if existed:
            fail_interrupted(error, worker)
            fail_interrupted_actions(error)
        _initialized_workspaces.add(path)


def run_in_background(target, *args, **kwargs):
    context = contextvars.copy_context()
    thread = threading.Thread(target=context.run, args=(target, *args), kwargs=kwargs, daemon=True)
    thread.start()
    return thread


@contextmanager
def db():
    # Analyses finish on background threads, so every call opens its own connection.
    path = current_db_path()
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    conn = sqlite3.connect(path, timeout=15)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db():
    with db() as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                provider TEXT NOT NULL,
                provider_user_id TEXT NOT NULL,
                name TEXT,
                display_name TEXT,
                email TEXT,
                picture TEXT,
                role TEXT NOT NULL DEFAULT 'user',
                timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(provider, provider_user_id)
            )
        """)
        user_columns = {row["name"] for row in conn.execute("PRAGMA table_info(users)")}
        if "display_name" not in user_columns:
            conn.execute("ALTER TABLE users ADD COLUMN display_name TEXT")
        for column in ("password_hash", "recovery_hash"):
            if column not in user_columns:
                conn.execute(f"ALTER TABLE users ADD COLUMN {column} TEXT")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS auth_sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
                expires_at DATETIME NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS auth_sessions_user ON auth_sessions(user_id)")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS investigations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                case_name TEXT,
                case_number TEXT,
                case_type TEXT,
                location TEXT,
                date TEXT,
                case_text TEXT,
                report_text TEXT,
                timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
                worker TEXT
            )
        """)
        existing = {r["name"] for r in conn.execute("PRAGMA table_info(investigations)")}
        for column, kind in (("case_name", "TEXT"), ("status", "TEXT"), ("severity", "TEXT"), ("error", "TEXT"),
                             ("latitude", "REAL"), ("longitude", "REAL"), ("worker", "TEXT")):
            if column not in existing:
                conn.execute(f"ALTER TABLE investigations ADD COLUMN {column} {kind}")
        # Cases saved before statuses existed were always analyzed.
        conn.execute("""UPDATE investigations
                        SET status = CASE WHEN COALESCE(report_text, '') = '' THEN 'draft' ELSE 'analyzed' END
                        WHERE status IS NULL""")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS attachments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                case_id INTEGER NOT NULL,
                file_name TEXT,
                stored_name TEXT NOT NULL UNIQUE,
                mime_type TEXT,
                size INTEGER DEFAULT 0,
                kind TEXT,
                timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS attachments_case ON attachments(case_id)")
        # Descriptions of images and video frames are cached: a vision model can take a minute
        # per image, and re-analysis should not pay that cost twice.
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(attachments)")}
        # transcript caches the speech in an audio file or a video's sound track the same way:
        # NULL is "not transcribed yet", "" is "there is nothing to transcribe".
        for column, kind in (("description", "TEXT"), ("description_model", "TEXT"), ("message_id", "INTEGER"),
                             ("transcript", "TEXT")):
            if column not in cols:
                conn.execute(f"ALTER TABLE attachments ADD COLUMN {column} {kind}")
        # The investigator's conversation with Alpha (chat.GLOBAL_CHAT as case_id; conversations
        # saved before it became global keep their case's id). reply_to points a reply at the
        # question it answers, whose files it must read; focus_case_id is the case that was open
        # when the question was asked.
        conn.execute("""
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                case_id INTEGER NOT NULL,
                role TEXT NOT NULL,
                content TEXT,
                status TEXT,
                error TEXT,
                reply_to INTEGER,
                timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
                worker TEXT,
                author_name TEXT
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS messages_case ON messages(case_id)")
        mcols = {r["name"] for r in conn.execute("PRAGMA table_info(messages)")}
        if "reply_to" not in mcols:
            conn.execute("ALTER TABLE messages ADD COLUMN reply_to INTEGER")
        if "worker" not in mcols:
            conn.execute("ALTER TABLE messages ADD COLUMN worker TEXT")
        if "author_name" not in mcols:
            conn.execute("ALTER TABLE messages ADD COLUMN author_name TEXT")
        if "focus_case_id" not in mcols:
            conn.execute("ALTER TABLE messages ADD COLUMN focus_case_id INTEGER")
        # A change to the register that a reply proposes (JSON, see chat_actions.py); NULL when
        # the reply proposes nothing.
        if "action" not in mcols:
            conn.execute("ALTER TABLE messages ADD COLUMN action TEXT")
        for column in ("request_id", "request_fingerprint"):
            if column not in mcols:
                conn.execute(f"ALTER TABLE messages ADD COLUMN {column} TEXT")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS messages_request "
                     "ON messages(case_id, request_id) WHERE request_id IS NOT NULL")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS report_versions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                case_id INTEGER NOT NULL,
                report_text TEXT NOT NULL,
                timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS report_versions_case ON report_versions(case_id)")


def add_message(case_id, role, content="", status="ok", error=None, reply_to=None, worker=None,
                focus_case_id=None, author_name=None):
    with db() as conn:
        cur = conn.execute(
            "INSERT INTO messages (case_id, role, content, status, error, reply_to, worker, focus_case_id, author_name) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (case_id, role, content, status, error, reply_to, worker, focus_case_id, author_name),
        )
        return cur.lastrowid


def update_message(msg_id, **fields):
    unknown = set(fields) - {"content", "status", "error", "worker", "action"}
    if unknown:
        raise ValueError(f"Not editable: {unknown}")
    if not fields:
        return
    assignments = ", ".join(f"{k}=?" for k in fields)
    with db() as conn:
        conn.execute(f"UPDATE messages SET {assignments} WHERE id=?", (*fields.values(), msg_id))


def get_message(msg_id):
    with db() as conn:
        row = conn.execute("SELECT * FROM messages WHERE id=?", (msg_id,)).fetchone()
    return dict(row) if row else None


# The status inside a message's action JSON, or NULL when there is no readable action.
_ACTION_STATUS = "CASE WHEN json_valid(action) THEN json_extract(action, '$.status') END"


def claim_action(msg_id, from_status, to_status):
    """Move a message's action from one status to another. False when it was not in from_status.

    The check and the change are one statement, so two clicks on "confirm" apply a change once.
    """
    with db() as conn:
        cur = conn.execute(
            f"UPDATE messages SET action=json_set(action, '$.status', ?) WHERE id=? AND {_ACTION_STATUS}=?",
            (to_status, msg_id, from_status),
        )
        return cur.rowcount == 1


def fail_interrupted_actions(error):
    """Actions that were being applied when the app stopped end as failed, not stuck."""
    with db() as conn:
        conn.execute(
            f"UPDATE messages SET action=json_set(action, '$.status', 'failed', '$.error', ?) "
            f"WHERE {_ACTION_STATUS}='applying'",
            (error,),
        )


def list_messages(case_id):
    with db() as conn:
        rows = conn.execute("SELECT * FROM messages WHERE case_id=? ORDER BY id", (case_id,)).fetchall()
    return [dict(r) for r in rows]


def chat_history_rows(case_id, before_id=None):
    """Newest usable candidates first; the caller stops once its context budget is full."""
    sql = "SELECT * FROM messages WHERE case_id=? AND status='ok'"
    params = [case_id]
    if before_id is not None:
        sql += " AND id<?"
        params.append(before_id)
    sql += " AND (TRIM(COALESCE(content, '')) != '' OR action IS NOT NULL) ORDER BY id DESC"
    with db() as conn:
        for row in conn.execute(sql, params):
            yield dict(row)


def chat_case_rows():
    """Read the overview in one cursor instead of reopening the database for every case."""
    with db() as conn:
        for row in conn.execute("SELECT * FROM investigations ORDER BY id DESC"):
            yield dict(row)


def chat_attachment_rows(case_id):
    with db() as conn:
        return [dict(row) for row in conn.execute(
            "SELECT a.* FROM attachments a JOIN messages m ON m.id=a.message_id "
            "WHERE m.case_id=? ORDER BY a.id", (case_id,))]


def create_chat_turn(case_id, content, worker, focus_case_id, request_id=None, fingerprint=None,
                     author_name=None):
    """Atomically record a turn; transport retries with the same id reuse the original turn."""
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        if request_id:
            existing = conn.execute(
                "SELECT id, request_fingerprint FROM messages WHERE case_id=? AND request_id=?",
                (case_id, request_id)).fetchone()
            if existing:
                if existing["request_fingerprint"] != fingerprint:
                    raise ValueError("request_id already belongs to another message")
                reply = conn.execute("SELECT id FROM messages WHERE reply_to=? AND role='assistant' ORDER BY id LIMIT 1",
                                     (existing["id"],)).fetchone()
                return existing["id"], reply["id"], False
        user_id = conn.execute(
            "INSERT INTO messages (case_id,role,content,status,worker,focus_case_id,author_name,request_id,request_fingerprint) "
            "VALUES (?,'user',?,'ok',?,?,?,?,?)",
            (case_id, content, worker, focus_case_id, author_name, request_id, fingerprint)).lastrowid
        reply_id = conn.execute(
            "INSERT INTO messages (case_id,role,content,status,reply_to,worker) VALUES (?,'assistant','','pending',?,?)",
            (case_id, user_id, worker)).lastrowid
    return user_id, reply_id, True


def claim_reply_retry(reply_id, worker):
    with db() as conn:
        return conn.execute(
            "UPDATE messages SET status='pending', error=NULL, content='', action=NULL, worker=? "
            "WHERE id=? AND role='assistant' AND status='failed'", (worker, reply_id)).rowcount == 1


def delete_messages(case_id):
    with db() as conn:
        conn.execute("DELETE FROM messages WHERE case_id=?", (case_id,))


def add_attachment(case_id, file_name, stored_name, mime_type, size, kind, message_id=None):
    with db() as conn:
        cur = conn.execute(
            "INSERT INTO attachments (case_id, file_name, stored_name, mime_type, size, kind, message_id) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (case_id, file_name, stored_name, mime_type, size, kind, message_id),
        )
        return cur.lastrowid


def list_attachments(case_id):
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM attachments WHERE case_id=? ORDER BY id", (case_id,)
        ).fetchall()
    return [dict(r) for r in rows]


def list_case_files(case_id):
    """Files that belong to the case itself, not to a chat message."""
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM attachments WHERE case_id=? AND message_id IS NULL ORDER BY id", (case_id,)
        ).fetchall()
    return [dict(r) for r in rows]


def list_message_attachments(message_id):
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM attachments WHERE message_id=? ORDER BY id", (message_id,)
        ).fetchall()
    return [dict(r) for r in rows]


def get_attachment(att_id):
    with db() as conn:
        row = conn.execute("SELECT * FROM attachments WHERE id=?", (att_id,)).fetchone()
    return dict(row) if row else None


def delete_attachment(att_id):
    with db() as conn:
        conn.execute("DELETE FROM attachments WHERE id=?", (att_id,))


def set_attachment_description(att_id, description, model):
    with db() as conn:
        conn.execute("UPDATE attachments SET description=?, description_model=? WHERE id=?",
                     (description, model, att_id))


def set_attachment_transcript(att_id, transcript):
    with db() as conn:
        conn.execute("UPDATE attachments SET transcript=? WHERE id=?", (transcript, att_id))


def attachment_counts():
    """{case_id: (count, total_bytes)} for the case list."""
    with db() as conn:
        rows = conn.execute(
            "SELECT case_id, COUNT(*) AS n, COALESCE(SUM(size), 0) AS total FROM attachments GROUP BY case_id"
        ).fetchall()
    return {r["case_id"]: (r["n"], r["total"]) for r in rows}


def fail_interrupted(error, worker=None):
    """Mark interrupted work failed, optionally limiting recovery to one service."""
    with db() as conn:
        case_sql = "UPDATE investigations SET status='failed', error=? WHERE status='analyzing'"
        message_sql = "UPDATE messages SET status='failed', error=? WHERE status='pending'"
        case_params = [error]
        message_params = [error]
        if worker is not None:
            case_sql += " AND worker=?"
            message_sql += " AND worker=?"
            case_params.append(worker)
            message_params.append(worker)
        conn.execute(case_sql, case_params)
        conn.execute(message_sql, message_params)


def next_case_number():
    year = datetime.date.today().year
    with db() as conn:
        rows = conn.execute("SELECT case_number FROM investigations WHERE case_number LIKE ?",
                            (f"ALP-{year}-%",)).fetchall()
    numbers = [int(m.group(1)) for r in rows if (m := re.fullmatch(rf"ALP-{year}-(\d+)", r["case_number"] or ""))]
    return f"ALP-{year}-{(max(numbers) + 1) if numbers else 1:03d}"


def create_draft(case_text):
    with db() as conn:
        cur = conn.execute(
            "INSERT INTO investigations (case_text, case_type, status) VALUES (?, 'عام', 'draft')", (case_text,)
        )
        return cur.lastrowid


def update_case(inv_id, **fields):
    unknown = set(fields) - EDITABLE
    if unknown:
        raise ValueError(f"Not editable: {unknown}")
    if not fields:
        return
    assignments = ", ".join(f"{k}=?" for k in fields)
    with db() as conn:
        conn.execute(f"UPDATE investigations SET {assignments} WHERE id=?", (*fields.values(), inv_id))


def delete_case(inv_id):
    with db() as conn:
        conn.execute("DELETE FROM report_versions WHERE case_id=?", (inv_id,))
        conn.execute("DELETE FROM messages WHERE case_id=?", (inv_id,))
        conn.execute("DELETE FROM attachments WHERE case_id=?", (inv_id,))
        conn.execute("DELETE FROM investigations WHERE id=?", (inv_id,))


def save_analysis_report(case_id, report_text, severity=None):
    """Save a new analysis and preserve the report it replaces."""
    with db() as conn:
        case = conn.execute(
            "SELECT report_text FROM investigations WHERE id=?", (case_id,)
        ).fetchone()
        if not case:
            return False
        previous = case["report_text"]
        if previous and previous != report_text:
            conn.execute(
                "INSERT INTO report_versions (case_id, report_text) VALUES (?, ?)",
                (case_id, previous),
            )
        conn.execute(
            "UPDATE investigations SET report_text=?, status='analyzed', severity=?, error=NULL WHERE id=?",
            (report_text, severity, case_id),
        )
    return True


def list_report_versions(case_id):
    with db() as conn:
        rows = conn.execute(
            "SELECT id, report_text, timestamp FROM report_versions WHERE case_id=? ORDER BY id",
            (case_id,),
        ).fetchall()
    return [dict(row) for row in rows]


def get_case(inv_id):
    with db() as conn:
        row = conn.execute("SELECT * FROM investigations WHERE id=?", (inv_id,)).fetchone()
    return dict(row) if row else None


def list_cases(search="", case_type=None, status=None, severity=None, limit=None):
    sql = ("SELECT id, case_name, case_number, case_type, status, severity, location, latitude, longitude, timestamp "
           "FROM investigations")
    where, params = [], []
    if search:
        like = f"%{search}%"
        where.append("(case_name LIKE ? OR case_number LIKE ? OR case_text LIKE ? OR report_text LIKE ?)")
        params += [like] * 4
    for column, value in (("case_type", case_type), ("status", status), ("severity", severity)):
        if value:
            where.append(f"{column} = ?")
            params.append(value)
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += " ORDER BY id DESC"
    if limit:
        sql += " LIMIT ?"
        params.append(limit)
    with db() as conn:
        return [dict(r) for r in conn.execute(sql, params).fetchall()]


def analyzing_ids():
    with db() as conn:
        return {r["id"] for r in conn.execute("SELECT id FROM investigations WHERE status='analyzing'")}


def stats():
    with db() as conn:
        by_status = {r["status"]: r["c"] for r in conn.execute(
            "SELECT status, COUNT(*) AS c FROM investigations GROUP BY status")}
        by_type = [(r["case_type"] or "عام", r["c"]) for r in conn.execute(
            "SELECT case_type, COUNT(*) AS c FROM investigations GROUP BY case_type ORDER BY c DESC")]
        by_severity = [(r["severity"], r["c"]) for r in conn.execute(
            "SELECT COALESCE(severity, 'unknown') AS severity, COUNT(*) AS c FROM investigations "
            "GROUP BY COALESCE(severity, 'unknown') "
            "ORDER BY CASE COALESCE(severity, 'unknown') "
            "WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END")]
        by_type_severity = [(r["case_type"], r["severity"], r["c"]) for r in conn.execute(
            "SELECT COALESCE(NULLIF(case_type, ''), 'عام') AS case_type, "
            "COALESCE(severity, 'unknown') AS severity, COUNT(*) AS c "
            "FROM investigations "
            "GROUP BY COALESCE(NULLIF(case_type, ''), 'عام'), COALESCE(severity, 'unknown') "
            "ORDER BY case_type, CASE COALESCE(severity, 'unknown') "
            "WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END")]
    return {
        "total": sum(by_status.values()),
        "by_status": by_status,
        "by_type": by_type,
        "by_severity": by_severity,
        "by_type_severity": by_type_severity,
    }


def find_case_by_number(case_number):
    """The case with this number, ignoring case and surrounding spaces."""
    number = str(case_number or "").strip()
    if not number:
        return None
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM investigations WHERE UPPER(TRIM(case_number)) = UPPER(?) ORDER BY id LIMIT 1",
            (number,),
        ).fetchone()
    return dict(row) if row else None


def case_number_exists(case_number, exclude_id=None):
    if not case_number:
        return False
    with db() as conn:
        row = conn.execute(
            "SELECT 1 FROM investigations WHERE case_number = ? AND id IS NOT ? LIMIT 1",
            (case_number, exclude_id),
        ).fetchone()
    return row is not None


# A cell starting with one of these runs as a formula in Excel / LibreOffice / Sheets.
FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def csv_safe(value):
    """Text that a spreadsheet shows as text, never runs as a formula. Numbers stay numbers."""
    if isinstance(value, str) and value.startswith(FORMULA_PREFIXES):
        return "'" + value
    return value


def export_cases_csv(headers):
    with db() as conn:
        rows = conn.execute(
            "SELECT id, case_number, case_name, case_type, status, severity, location, latitude, longitude, date, "
            "case_text, report_text, timestamp FROM investigations ORDER BY id DESC"
        ).fetchall()
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(headers)
    for r in rows:
        writer.writerow([csv_safe(value) for value in r])
    return buf.getvalue().encode("utf-8-sig")
