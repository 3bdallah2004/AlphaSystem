import hashlib
import secrets
from urllib.parse import urlencode

import requests
from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, RedirectResponse

import accounts
import config
import db
from api.deps import SESSION_COOKIE, authenticated_user, get_language
from api.routes.common import fail, localized
from api.schemas import AuthProfileUpdate, PasswordChange, PasswordLogin, PasswordRecovery
from config import (
    ALPHA_PUBLIC_URL,
    FACEBOOK_APP_ID,
    FACEBOOK_APP_SECRET,
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    WORKSPACE_COOKIE_SECURE,
    email_allowed,
)

router = APIRouter()
OAUTH_STATE_COOKIE = "alpha_facebook_oauth_state"
GOOGLE_STATE_COOKIE = "alpha_google_oauth_state"
SESSION_LIFETIME_SECONDS = 60 * 60 * 24 * 30


def _public_url(request: Request):
    return ALPHA_PUBLIC_URL or str(request.base_url).rstrip("/")


def _session_cookie_kwargs():
    return {
        "max_age": SESSION_LIFETIME_SECONDS,
        "httponly": True,
        "secure": WORKSPACE_COOKIE_SECURE,
        "samesite": "lax",
        "path": "/",
    }


def _auth_user_content(user):
    return {
        "id": user["id"],
        "provider": user["provider"],
        "name": user["name"],
        "display_name": user.get("display_name"),
        "email": user["email"],
        "picture": user["picture"],
        "role": user["role"],
    }


def _login_required_response():
    return JSONResponse(
        status_code=401,
        content={"error": {"code": "login_required", "message": "Login required."}},
        headers={"Cache-Control": "private, no-store"},
    )


def _create_login_response(request: Request, provider: str, provider_user_id: str,
                           name=None, email=None, picture=None):
    if provider != "google" and not email_allowed(email):
        return RedirectResponse(url="/login?error=not_allowed", status_code=302)
    user = db.upsert_oauth_user(provider, provider_user_id, name=name, email=email, picture=picture)
    language = "en" if "en" in request.headers.get("accept-language", "").lower() else "ar"
    response = RedirectResponse(url=f"/cases?lang={language}", status_code=302)
    _start_session(response, user)
    return response


def _start_session(response, user):
    session_token = secrets.token_urlsafe(48)
    db.create_auth_session(
        user["id"],
        hashlib.sha256(session_token.encode("utf-8")).hexdigest(),
        SESSION_LIFETIME_SECONDS,
    )
    response.set_cookie(SESSION_COOKIE, session_token, **_session_cookie_kwargs())


def _client_address(request: Request):
    # nginx appends the address it sees, which behind Traefik or Caddy is that proxy. The entry
    # before it is the visitor, written by the outer proxy, which discards what the visitor sent.
    forwarded = [part.strip() for part in request.headers.get("x-forwarded-for", "").split(",") if part.strip()]
    if forwarded:
        return forwarded[-2] if len(forwarded) > 1 else forwarded[0]
    return request.client.host if request.client else ""


def _too_many_attempts(lang):
    fail(429, "too_many_attempts", localized(
        lang, "محاولات كثيرة. انتظر 15 دقيقة ثم حاول مجددًا.",
        "Too many attempts. Wait 15 minutes and try again."))


def _require_good_password(username, password, lang):
    problem = accounts.password_problem(username, password)
    if problem == "short":
        fail(422, "weak_password", localized(
            lang, f"يجب أن تتكون كلمة المرور من {accounts.MIN_PASSWORD_LENGTH} أحرف على الأقل.",
            f"The password must be at least {accounts.MIN_PASSWORD_LENGTH} characters."))
    if problem == "username":
        fail(422, "weak_password", localized(
            lang, "يجب أن تختلف كلمة المرور عن اسم المستخدم.",
            "The password must be different from the username."))


def _signed_in_response(user, recovery_code=None, status_code=200):
    content = _auth_user_content(user)
    if recovery_code:
        content = {"user": content, "recovery_code": recovery_code}
    response = JSONResponse(status_code=status_code, content=content,
                            headers={"Cache-Control": "private, no-store"})
    _start_session(response, user)
    return response


@router.post("/auth/password/signup")
def password_signup(request: Request, credentials: PasswordLogin, lang=Depends(get_language)):
    if not config.SIGNUP_ENABLED:
        fail(403, "signup_disabled", localized(
            lang, "إنشاء الحسابات غير متاح حاليًا.", "Creating accounts is turned off."))
    if not accounts.USERNAME.fullmatch(accounts.normalize(credentials.username)):
        fail(422, "invalid_username", localized(
            lang, "اسم المستخدم من 3 إلى 32 حرفًا: أحرف إنجليزية وأرقام ونقطة وشرطة.",
            "Usernames are 3-32 characters: English letters, digits, dot, dash or underscore."))
    _require_good_password(credentials.username, credentials.password, lang)
    address = _client_address(request)
    if accounts.too_many_signups(address):
        _too_many_attempts(lang)
    created = accounts.register(credentials.username, credentials.password)
    if not created:
        fail(409, "username_taken", localized(
            lang, "اسم المستخدم محجوز. اختر اسمًا آخر.", "That username is taken. Choose another one."))
    accounts.record_signup(address)
    return _signed_in_response(*created, status_code=201)


@router.post("/auth/password/recover")
def password_recover(request: Request, recovery: PasswordRecovery, lang=Depends(get_language)):
    address = _client_address(request)
    if accounts.too_many_failures(recovery.username, address):
        _too_many_attempts(lang)
    _require_good_password(recovery.username, recovery.new_password, lang)
    if not accounts.recovery_code_matches(recovery.username, recovery.recovery_code):
        accounts.record_failure(recovery.username, address)
        fail(401, "invalid_recovery_code", localized(
            lang, "اسم المستخدم أو رمز الاسترداد غير صحيح.", "Incorrect username or recovery code."))
    return _signed_in_response(*accounts.change_password(recovery.username, recovery.new_password))


@router.post("/auth/password/change")
def password_change(request: Request, change: PasswordChange, lang=Depends(get_language)):
    user = authenticated_user(request)
    if not user:
        return _login_required_response()
    if user["provider"] != "password":
        fail(422, "no_password", localized(
            lang, "هذا الحساب لا يستخدم كلمة مرور.", "This account does not use a password."))
    username, address = user["provider_user_id"], _client_address(request)
    if accounts.too_many_failures(username, address):
        _too_many_attempts(lang)
    _require_good_password(username, change.new_password, lang)
    if not accounts.authenticate(username, change.current_password):
        accounts.record_failure(username, address)
        fail(403, "invalid_credentials", localized(
            lang, "كلمة المرور الحالية غير صحيحة.", "The current password is incorrect."))
    return _signed_in_response(*accounts.change_password(username, change.new_password))


@router.post("/auth/password/login")
def password_login(request: Request, credentials: PasswordLogin, lang=Depends(get_language)):
    address = _client_address(request)
    if accounts.too_many_failures(credentials.username, address):
        _too_many_attempts(lang)
    user = accounts.authenticate(credentials.username, credentials.password)
    if not user:
        accounts.record_failure(credentials.username, address)
        fail(401, "invalid_credentials", localized(
            lang, "اسم المستخدم أو كلمة المرور غير صحيحة.", "Incorrect username or password."))
    return _signed_in_response(user)


@router.get("/auth/me")
def auth_me(request: Request):
    user = authenticated_user(request)
    if not user:
        return _login_required_response()
    return JSONResponse(
        content=_auth_user_content(user),
        headers={"Cache-Control": "private, no-store"},
    )


@router.patch("/auth/me")
def update_auth_me(request: Request, profile: AuthProfileUpdate):
    user = authenticated_user(request)
    if not user:
        return _login_required_response()
    updated = db.update_auth_user_display_name(user["id"], profile.display_name)
    if not updated:
        return _login_required_response()
    return JSONResponse(
        content=_auth_user_content(updated),
        headers={"Cache-Control": "private, no-store"},
    )


@router.get("/auth/providers")
def auth_providers():
    return JSONResponse(
        content={
            "google": bool(GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET),
            "facebook": bool(FACEBOOK_APP_ID and FACEBOOK_APP_SECRET),
            "signup": config.SIGNUP_ENABLED,
        },
        headers={"Cache-Control": "no-store"},
    )


@router.get("/auth/facebook/login")
def facebook_login(request: Request):
    if not FACEBOOK_APP_ID or not FACEBOOK_APP_SECRET:
        return RedirectResponse(url="/login?error=facebook_not_configured", status_code=302)
    state = secrets.token_urlsafe(32)
    callback = f"{_public_url(request)}/api/auth/facebook/callback"
    query = urlencode({
        "client_id": FACEBOOK_APP_ID,
        "redirect_uri": callback,
        "state": state,
        "scope": "public_profile,email",
        "response_type": "code",
    })
    response = RedirectResponse(
        url=f"https://www.facebook.com/v23.0/dialog/oauth?{query}",
        status_code=302,
    )
    response.set_cookie(
        OAUTH_STATE_COOKIE,
        state,
        max_age=600,
        httponly=True,
        secure=WORKSPACE_COOKIE_SECURE,
        samesite="lax",
        path="/api/auth/facebook",
    )
    return response


@router.get("/auth/facebook/callback")
def facebook_callback(request: Request, code: str = "", state: str = "", error: str = "", error_description: str = ""):
    if error:
        return RedirectResponse(url="/login?error=facebook_denied", status_code=302)
    saved_state = request.cookies.get(OAUTH_STATE_COOKIE, "")
    if not code or not state or not saved_state or not secrets.compare_digest(state, saved_state):
        return RedirectResponse(url="/login?error=invalid_state", status_code=302)

    callback = f"{_public_url(request)}/api/auth/facebook/callback"
    try:
        token_response = requests.get(
            "https://graph.facebook.com/v23.0/oauth/access_token",
            params={
                "client_id": FACEBOOK_APP_ID,
                "client_secret": FACEBOOK_APP_SECRET,
                "redirect_uri": callback,
                "code": code,
            },
            timeout=15,
        )
        token_response.raise_for_status()
        access_token = token_response.json().get("access_token")
        if not access_token:
            raise ValueError("Facebook did not return an access token")

        profile_response = requests.get(
            "https://graph.facebook.com/v23.0/me",
            params={
                "fields": "id,name,email,picture.type(large)",
                "access_token": access_token,
            },
            timeout=15,
        )
        profile_response.raise_for_status()
        profile = profile_response.json()
    except (requests.RequestException, ValueError):
        return RedirectResponse(url="/login?error=facebook_auth_failed", status_code=302)

    facebook_id = str(profile.get("id") or "")
    if not facebook_id:
        return RedirectResponse(url="/login?error=facebook_profile_failed", status_code=302)
    picture_data = profile.get("picture") or {}
    picture = ((picture_data.get("data") or {}).get("url"))
    response = _create_login_response(
        request,
        "facebook",
        facebook_id,
        name=profile.get("name"),
        email=profile.get("email"),
        picture=picture,
    )
    response.delete_cookie(OAUTH_STATE_COOKIE, path="/api/auth/facebook")
    return response


@router.get("/auth/google/login")
def google_login(request: Request):
    if not GOOGLE_CLIENT_ID or not GOOGLE_CLIENT_SECRET:
        return RedirectResponse(url="/login?error=google_not_configured", status_code=302)
    state = secrets.token_urlsafe(32)
    callback = f"{_public_url(request)}/api/auth/google/callback"
    query = urlencode({
        "client_id": GOOGLE_CLIENT_ID,
        "redirect_uri": callback,
        "state": state,
        "scope": "openid email profile",
        "response_type": "code",
        "access_type": "online",
        "prompt": "select_account",
    })
    response = RedirectResponse(
        url=f"https://accounts.google.com/o/oauth2/v2/auth?{query}",
        status_code=302,
    )
    response.set_cookie(
        GOOGLE_STATE_COOKIE,
        state,
        max_age=600,
        httponly=True,
        secure=WORKSPACE_COOKIE_SECURE,
        samesite="lax",
        path="/api/auth/google",
    )
    return response


@router.get("/auth/google/callback")
def google_callback(request: Request, code: str = "", state: str = "", error: str = ""):
    if error:
        return RedirectResponse(url="/login?error=google_denied", status_code=302)
    saved_state = request.cookies.get(GOOGLE_STATE_COOKIE, "")
    if not code or not state or not saved_state or not secrets.compare_digest(state, saved_state):
        return RedirectResponse(url="/login?error=invalid_state", status_code=302)

    callback = f"{_public_url(request)}/api/auth/google/callback"
    try:
        token_response = requests.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": GOOGLE_CLIENT_ID,
                "client_secret": GOOGLE_CLIENT_SECRET,
                "redirect_uri": callback,
                "grant_type": "authorization_code",
            },
            timeout=15,
        )
        token_response.raise_for_status()
        access_token = token_response.json().get("access_token")
        if not access_token:
            raise ValueError("Google did not return an access token")

        profile_response = requests.get(
            "https://openidconnect.googleapis.com/v1/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=15,
        )
        profile_response.raise_for_status()
        profile = profile_response.json()
    except (requests.RequestException, ValueError):
        return RedirectResponse(url="/login?error=google_auth_failed", status_code=302)

    google_id = str(profile.get("sub") or "")
    if not google_id:
        return RedirectResponse(url="/login?error=google_profile_failed", status_code=302)
    if profile.get("email_verified") is not True or not profile.get("email"):
        return RedirectResponse(url="/login?error=google_email_not_verified", status_code=302)

    response = _create_login_response(
        request,
        "google",
        google_id,
        name=profile.get("name"),
        email=profile.get("email"),
        picture=profile.get("picture"),
    )
    response.delete_cookie(GOOGLE_STATE_COOKIE, path="/api/auth/google")
    return response


@router.post("/auth/logout")
def logout(request: Request):
    token = request.cookies.get(SESSION_COOKIE, "")
    if token:
        db.delete_auth_session(hashlib.sha256(token.encode("utf-8")).hexdigest())
    response = JSONResponse({"ok": True}, headers={"Cache-Control": "private, no-store"})
    response.delete_cookie(SESSION_COOKIE, path="/")
    return response
