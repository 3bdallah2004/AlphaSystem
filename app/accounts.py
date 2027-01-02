"""Username and password accounts.

Visitors register themselves when ALPHA_SIGNUP_ENABLED is on. There is no email address to send
a reset link to, so every password comes with a one-time recovery code that can replace it.
An administrator can also manage accounts on the server:

    docker compose exec api python app/accounts.py add <username>       # prints a new password
    docker compose exec api python app/accounts.py reset <username>     # new password, signs out
    docker compose exec api python app/accounts.py remove <username>    # blocks sign-in, keeps cases
    docker compose exec api python app/accounts.py list
"""
import argparse
import base64
import hashlib
import hmac
import re
import secrets
import sys
import threading
import time

import db

USERNAME = re.compile(r"[a-z0-9][a-z0-9._-]{2,31}")
MIN_PASSWORD_LENGTH = 8
_SCRYPT = {"n": 2 ** 14, "r": 8, "p": 1}
# Each hash takes 16 MB, so a burst of sign-in attempts must not run them all at once.
_hashing = threading.BoundedSemaphore(4)

WINDOW_SECONDS = 15 * 60
MAX_FAILURES_PER_ADDRESS = 10
# Higher than the address limit, so one address cannot lock somebody else out on its own.
MAX_FAILURES_PER_USERNAME = 50
MAX_SIGNUPS_PER_ADDRESS = 5
_failures = {}
_failures_lock = threading.Lock()


def normalize(username):
    return (username or "").strip().lower()


def _derive(password, salt):
    with _hashing:
        return hashlib.scrypt(password.encode("utf-8"), salt=salt, dklen=32, **_SCRYPT)


def hash_password(password):
    salt = secrets.token_bytes(16)
    return "$".join(base64.b64encode(part).decode("ascii") for part in (salt, _derive(password, salt)))


def verify_password(password, stored):
    salt, expected = (base64.b64decode(part) for part in stored.split("$"))
    return hmac.compare_digest(_derive(password, salt), expected)


# Checked when the username does not exist, so the reply takes as long as for one that does.
_UNKNOWN_USER_HASH = hash_password(secrets.token_urlsafe(16))


def authenticate(username, password):
    """The account's user row, or None."""
    user = db.get_password_user(normalize(username))
    stored = user["password_hash"] if user else None
    matches = verify_password(password, stored or _UNKNOWN_USER_HASH)
    return user if stored and matches else None


def _hash_recovery_code(code):
    # 100 random bits cannot be guessed, so unlike a password this needs no slow hash.
    return hashlib.sha256(re.sub(r"[^A-Z2-7]", "", code.upper()).encode("ascii")).hexdigest()


def new_recovery_code():
    code = base64.b32encode(secrets.token_bytes(13)).decode("ascii")[:20]
    return "-".join(code[start:start + 5] for start in range(0, 20, 5))


def password_problem(username, password):
    """Why this password is not acceptable ("short" or "username"), or None."""
    if len(password) < MIN_PASSWORD_LENGTH:
        return "short"
    if normalize(password) == normalize(username):
        return "username"
    return None


def register(username, password):
    """(user, recovery code), or None when the username is taken."""
    code = new_recovery_code()
    user = db.create_password_user(normalize(username), hash_password(password), _hash_recovery_code(code))
    return (user, code) if user else None


def change_password(username, password):
    """Set the password, sign out every device and return (user, new recovery code)."""
    code = new_recovery_code()
    db.set_password_user(normalize(username), hash_password(password), _hash_recovery_code(code))
    return db.get_password_user(normalize(username)), code


def recovery_code_matches(username, code):
    user = db.get_password_user(normalize(username))
    if not user or not user["password_hash"] or not user["recovery_hash"]:
        return False
    return hmac.compare_digest(_hash_recovery_code(code), user["recovery_hash"])


def _recent(key, now):
    recent = [moment for moment in _failures.get(key, ()) if now - moment < WINDOW_SECONDS]
    if recent:
        _failures[key] = recent
    else:
        _failures.pop(key, None)
    return recent


def too_many_failures(username, address):
    now = time.monotonic()
    with _failures_lock:
        return (len(_recent(("address", address), now)) >= MAX_FAILURES_PER_ADDRESS
                or len(_recent(("username", normalize(username)), now)) >= MAX_FAILURES_PER_USERNAME)


def _record(*keys):
    now = time.monotonic()
    with _failures_lock:
        for key in list(_failures):
            _recent(key, now)
        for key in keys:
            _failures.setdefault(key, []).append(now)


def record_failure(username, address):
    _record(("address", address), ("username", normalize(username)))


def too_many_signups(address):
    with _failures_lock:
        return len(_recent(("signup", address), time.monotonic())) >= MAX_SIGNUPS_PER_ADDRESS


def record_signup(address):
    _record(("signup", address))


def main(argv=None):
    parser = argparse.ArgumentParser(description="Manage username and password accounts.")
    parser.add_argument("command", choices=["add", "reset", "remove", "list"])
    parser.add_argument("username", nargs="?")
    args = parser.parse_args(argv)
    db.init_db()

    if args.command == "list":
        for user in db.list_password_users():
            print(user["provider_user_id"], "" if user["password_hash"] else "(removed)")
        return 0

    username = normalize(args.username)
    if not USERNAME.fullmatch(username):
        print("Usernames are 3-32 characters: letters, digits, dot, dash or underscore.", file=sys.stderr)
        return 2
    user = db.get_password_user(username)
    active = bool(user and user["password_hash"])
    if args.command == "add" and active:
        print(f"{username} already exists. Use reset to give it a new password.", file=sys.stderr)
        return 1
    if args.command != "add" and not active:
        print(f"There is no account named {username}.", file=sys.stderr)
        return 1
    if args.command == "remove":
        db.set_password_user(username, None)
        print(f"Removed {username}. Its cases are kept; add it again to restore access.")
        return 0
    password = secrets.token_urlsafe(15)
    db.set_password_user(username, hash_password(password))
    print(f"username: {username}\npassword: {password}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
