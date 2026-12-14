import json
import logging
import hashlib
import hmac
import re
import secrets
from datetime import datetime, timedelta, timezone
from functools import wraps

from django.conf import settings
from django.core.exceptions import RequestDataTooBig
from django.core.cache import cache
from django.contrib.auth.hashers import check_password, make_password
from django.http import JsonResponse
from django.shortcuts import render
from django.views.decorators.http import require_GET, require_http_methods
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError

from .db import get_db, new_id
from .emailing import send_password_reset_email
from .passwords import MAX_PASSWORD_LENGTH, password_policy_error

logger = logging.getLogger(__name__)
PROCTOR_VIOLATION_LIMIT = 3
PROCTOR_ALERT_MESSAGES = {
    "face_missing": "Face was not visible during the examination",
    "multiple_faces": "Multiple faces were detected during the examination",
    "tab_hidden": "The examination tab moved to the background",
    "fullscreen_exit": "Fullscreen mode was exited during the examination",
    "clipboard_attempt": "A copy, cut, paste, or print shortcut was used during the examination",
    "context_menu": "The context menu was opened during the examination",
    "camera_stopped": "The camera feed ended during the examination",
}
SECURITY_EVENT_LABELS = {
    "sign_in": "Signed in",
    "password_changed": "Password changed",
    "password_reset": "Password reset",
    "session_revoked": "Ended a sign-in session",
    "sessions_revoked": "Ended other sign-in sessions",
    "account_sessions_revoked": "Administrator ended account sessions",
    "account_created": "Account created",
    "account_deleted": "Account removed",
    "account_suspended": "Account access suspended",
    "account_reactivated": "Account access restored",
    "account_password_changed": "Staff changed account password",
    "account_security_changed": "Staff updated account security",
    "proctoring_cleared": "Cleared proctoring alerts",
    "proctoring_reenabled": "Re-enabled a proctored examination",
}
DEFAULT_WORKSPACE_SETTINGS = {
    "allow_student_registration": True,
    "default_exam_duration": 45,
    "default_question_points": 1,
    "proctor_violation_limit": PROCTOR_VIOLATION_LIMIT,
}


def get_workspace_settings(database):
    stored = database.workspace_settings.find_one({"_id": "workspace"}) or {}
    values = dict(DEFAULT_WORKSPACE_SETTINGS)
    if isinstance(stored.get("allow_student_registration"), bool):
        values["allow_student_registration"] = stored["allow_student_registration"]
    for key, minimum, maximum in (
        ("default_exam_duration", 10, 240),
        ("default_question_points", 1, 100),
        ("proctor_violation_limit", 1, 10),
    ):
        value = whole_number(stored.get(key))
        if value is not None and minimum <= value <= maximum:
            values[key] = value
    return values


def api(view):
    @wraps(view)
    def wrapped(request, *args, **kwargs):
        try:
            return view(request, *args, **kwargs)
        except RequestDataTooBig:
            return JsonResponse({"error": "Request body is too large."}, status=413)
        except PyMongoError:
            logger.exception("MongoDB error in API view %s", view.__name__)
            message = (
                "MongoDB is unavailable. Check MONGODB_URI in your Vercel environment variables and Atlas network access."
                if getattr(settings, "ON_VERCEL", False)
                else "MongoDB is unavailable. Check your connection and MONGODB_URI (or MONGO_URI) in your .env file."
            )
            return JsonResponse({"error": message}, status=503)
        except Exception:
            logger.exception("Unhandled error in API view %s", view.__name__)
            message = (
                "The server encountered an error. Check the Vercel deployment logs for details."
                if getattr(settings, "ON_VERCEL", False)
                else "The server encountered an error. Check the AIBOES server window for details."
            )
            return JsonResponse({"error": message}, status=500)
    return wrapped


def body_json(request):
    try:
        payload = json.loads(request.body or b"{}")
        return payload if isinstance(payload, dict) else None
    except (json.JSONDecodeError, UnicodeDecodeError):
        return None


def whole_number(value):
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str):
        value = value.strip()
        if re.fullmatch(r"[+-]?[0-9]+", value):
            try:
                return int(value)
            except ValueError:
                return None
    return None


def public_user(user):
    if not user:
        return None
    return {key: user.get(key) for key in ("id", "name", "email", "role", "student_id")} | {"status": user.get("status", "active")}


def current_user(request, database):
    user_id = request.session.get("user_id")
    session_id = request.session.get("session_id")
    if not user_id or not session_id:
        return None
    user = database.users.find_one({"id": user_id})
    if not user or user.get("status", "active") != "active":
        return None
    try:
        session_version = int(request.session.get("auth_version", 0))
        user_version = int(user.get("auth_version", 0))
    except (TypeError, ValueError):
        return None
    if session_version != user_version:
        return None
    now = datetime.now(timezone.utc)
    session_filter = {
        "id": session_id,
        "user_id": user_id,
        "auth_version": user_version,
        "expires_at": {"$gt": now},
    }
    active_session = database.auth_sessions.find_one(session_filter, {"_id": 0, "last_seen_at": 1})
    if not active_session:
        return None
    last_seen_at = as_utc_datetime(active_session.get("last_seen_at"))
    if not last_seen_at or (now - last_seen_at).total_seconds() >= 60:
        database.auth_sessions.update_one(session_filter, {"$set": {"last_seen_at": now}})
    return user


def increment_login_counter(key, timeout):
    if cache.add(key, 1, timeout=timeout):
        return 1
    try:
        return cache.incr(key)
    except ValueError:
        cache.set(key, 1, timeout=timeout)
        return 1


def client_ip(request):
    if getattr(settings, "ON_VERCEL", False):
        forwarded_for = request.META.get("HTTP_X_VERCEL_FORWARDED_FOR", "").strip()
        if forwarded_for:
            first_ip = forwarded_for.split(",")[0].strip()
            if first_ip:
                return first_ip
        real_ip = request.META.get("HTTP_X_REAL_IP", "").strip()
        if real_ip:
            return real_ip
    return request.META.get("REMOTE_ADDR", "unknown")


def client_rate_limit_key(scope, request, identity=None):
    ip = client_ip(request)
    subject = ip if identity is None else f"{ip}\0{identity.strip().lower()}"
    digest = hmac.new(settings.SECRET_KEY.encode("utf-8"), subject.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"rerf:{scope}:client:{digest}"


def establish_session(request, database, user, remember_me=False):
    previous_session_id = request.session.get("session_id")
    previous_user_id = request.session.get("user_id")
    session_id = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    auth_version = int(user.get("auth_version", 0))
    database.auth_sessions.insert_one({
        "id": session_id,
        "user_id": user["id"],
        "auth_version": auth_version,
        "created_at": now,
        "last_seen_at": now,
        "expires_at": now + timedelta(seconds=settings.SESSION_COOKIE_AGE),
    })
    record_security_event(database, user["id"], "sign_in", user["id"])
    if previous_session_id and previous_user_id:
        database.auth_sessions.delete_one({"id": previous_session_id, "user_id": previous_user_id})
    request.session.flush()
    request.session["user_id"] = user["id"]
    request.session["auth_version"] = auth_version
    request.session["session_id"] = session_id
    request.session.set_expiry(settings.SESSION_COOKIE_AGE if remember_me else 0)


def record_security_event(database, actor_id, kind, subject_id=None, session_count=None, subject_name=None):
    event = {
        "id": new_id("sec"),
        "actor_id": actor_id,
        "subject_id": subject_id or actor_id,
        "kind": kind,
        "created_at": datetime.now(timezone.utc),
    }
    if session_count is not None:
        event["session_count"] = int(session_count)
    if subject_name:
        event["subject_name"] = str(subject_name)[:120]
    try:
        database.security_events.insert_one(event)
    except PyMongoError:
        logger.exception("Security event could not be recorded")


def require_user(request, database, role=None):
    user = current_user(request, database)
    if not user:
        return None, JsonResponse({"error": "Please sign in to continue."}, status=401)
    permitted = [role] if isinstance(role, str) else role
    if permitted and user.get("role") not in permitted:
        return None, JsonResponse({"error": "You do not have access to this action."}, status=403)
    return user, None


def require_staff(request, database):
    return require_user(request, database, ["admin", "faculty"])


def iso(value):
    if isinstance(value, datetime) and value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat() if hasattr(value, "isoformat") else value


def as_utc_datetime(value):
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    if not isinstance(value, datetime):
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def exam_start(exam):
    return as_utc_datetime(exam.get("start_at"))


def exam_expiry(exam):
    return as_utc_datetime(exam.get("expires_at"))


def exam_is_expired(exam, now=None):
    expires_at = exam_expiry(exam)
    now = now or datetime.now(timezone.utc)
    return expires_at is not None and expires_at <= now


def session_scheduled_start(session):
    if not session:
        return None
    return as_utc_datetime(session.get("scheduled_started_at") or session.get("started_at"))


def session_started_before_expiry(session, exam):
    expires_at = exam_expiry(exam)
    started_at = session_scheduled_start(session)
    if expires_at is None or started_at is None:
        return False
    return started_at <= expires_at


def session_started_after_start(session, exam):
    start_at = exam_start(exam)
    started_at = session_scheduled_start(session)
    if started_at is None:
        return False
    if start_at is None:
        return True
    return started_at >= start_at


def exam_has_started(exam, now=None):
    start_at = exam_start(exam)
    if start_at is None:
        return True
    return start_at <= (now or datetime.now(timezone.utc))


def valid_existing_attempt(session, exam):
    if not session_started_after_start(session, exam):
        return False
    return not exam_is_expired(exam) or session_started_before_expiry(session, exam)


def exam_public(exam, user=None, database=None):
    submissions = None
    can_resume = False
    if user and user.get("role") == "student" and database is not None:
        submissions = database.submissions.find_one({"student_id": user["id"], "exam_id": exam["id"]}, sort=[("submitted_at", -1)])
        if exam_is_expired(exam):
            attempt = database.exam_sessions.find_one({"student_id": user["id"], "exam_id": exam["id"]})
            can_resume = valid_existing_attempt(attempt, exam)
    status = exam.get("status", "upcoming")
    if status != "completed" and exam_is_expired(exam):
        status = "expired"
    return {
        "id": exam["id"], "title": exam["title"], "subject": exam.get("subject", "General"),
        "duration": exam.get("duration", 30), "start_at": iso(exam.get("start_at")), "expires_at": iso(exam_expiry(exam)),
        "status": status, "can_resume": can_resume, "question_count": len(exam.get("questions", [])),
        "shuffle_questions": bool(exam.get("shuffle_questions", False)), "shuffle_options": bool(exam.get("shuffle_options", False)),
        "total_points": sum(question.get("points", 1) for question in exam.get("questions", [])),
        "created_at": iso(exam.get("created_at")), "completed": bool(submissions),
        "score": submissions.get("score") if submissions else None,
    }


def result_public(submission, database, include_history=False):
    exam = database.exams.find_one({"id": submission.get("exam_id")}) or {}
    student = database.users.find_one({"id": submission.get("student_id")}) or {}
    total = submission.get("total", 0)
    score = submission.get("score", 0)
    result = {
        "id": submission.get("id"), "student": student.get("name", "Student"),
        "student_id": student.get("student_id", "—"), "exam": exam.get("title", "Examination"),
        "subject": exam.get("subject", "General"), "score": score, "total": total,
        "percentage": round(score * 100 / total) if total else 0,
        "submitted_at": iso(submission.get("submitted_at")), "time_taken": submission.get("time_taken", 0),
        "alerts": submission.get("alerts", 0), "manual": bool(submission.get("manual", False)),
    }
    if include_history:
        result["score_history"] = [{"score": item.get("score"), "previous_score": item.get("previous_score"), "reason": item.get("reason", "Manual result entry"), "at": iso(item.get("at"))} for item in submission.get("score_history", [])]
    return result


def normalize_exam_payload(payload):
    title = str(payload.get("title", "")).strip()
    subject = str(payload.get("subject", "")).strip()
    try:
        duration = whole_number(payload.get("duration", 0))
        if duration is None:
            raise ValueError("duration must be a whole number")
        start_at = datetime.fromisoformat(str(payload.get("start_at", "")).replace("Z", "+00:00"))
        if start_at.tzinfo is None:
            start_at = start_at.replace(tzinfo=timezone.utc)
        raw_expiry = str(payload.get("expires_at", "") or "").strip()
        expires_at = datetime.fromisoformat(raw_expiry.replace("Z", "+00:00")) if raw_expiry else None
        if expires_at and expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None, JsonResponse({"error": "Check the duration, start date, and optional expiry date."}, status=400)
    questions = payload.get("questions", [])
    shuffle_questions = payload.get("shuffle_questions", False)
    shuffle_options = payload.get("shuffle_options", False)
    if not isinstance(shuffle_questions, bool) or not isinstance(shuffle_options, bool):
        return None, JsonResponse({"error": "Choose valid question and answer shuffling settings."}, status=400)
    if not 3 <= len(title) <= 120 or not 1 <= len(subject) <= 80 or not 1 <= duration <= 360 or not isinstance(questions, list) or not 1 <= len(questions) <= 200:
        return None, JsonResponse({"error": "Use a title up to 120 characters, a subject up to 80 characters, a duration from 1 to 360 minutes, and 1 to 200 questions."}, status=400)
    if expires_at and expires_at <= start_at:
        return None, JsonResponse({"error": "The expiry date and time must be later than the start date and time."}, status=400)
    normalized = []
    for question in questions:
        if not isinstance(question, dict):
            return None, JsonResponse({"error": "Each question needs prompt text and answer options."}, status=400)
        prompt = str(question.get("prompt", "")).strip()
        raw_options = question.get("options")
        if not prompt or len(prompt) > 2000 or not isinstance(raw_options, list) or not 2 <= len(raw_options) <= 8:
            return None, JsonResponse({"error": "Each question needs prompt text and 2 to 8 answer options."}, status=400)
        options = [str(option).strip() for option in raw_options]
        if any(not option or len(option) > 500 for option in options):
            return None, JsonResponse({"error": "Fill in every answer option with no more than 500 characters."}, status=400)
        answer = whole_number(question.get("answer"))
        points = whole_number(question.get("points", 1))
        if answer is None or points is None:
            return None, JsonResponse({"error": "Choose a correct option and enter a valid point value."}, status=400)
        if not 0 <= answer < len(options) or not 1 <= points <= 1000:
            return None, JsonResponse({"error": "Choose a correct option and set points from 1 to 1000."}, status=400)
        normalized.append({"prompt": prompt, "options": options, "answer": answer, "points": points})
    return {"title": title, "subject": subject, "duration": duration, "start_at": start_at, "expires_at": expires_at, "questions": normalized, "shuffle_questions": shuffle_questions, "shuffle_options": shuffle_options}, None


def attempt_question_layout(exam_session, exam):
    questions = exam.get("questions", [])
    count = len(questions)
    order = exam_session.get("question_order")
    if not isinstance(order, list) or len(order) != count or any(type(value) is not int for value in order) or set(order) != set(range(count)):
        order = list(range(count))
    stored_option_orders = exam_session.get("option_orders")
    option_orders = []
    for display_index, question_index in enumerate(order):
        option_count = len(questions[question_index].get("options", []))
        option_order = stored_option_orders[display_index] if isinstance(stored_option_orders, list) and display_index < len(stored_option_orders) else None
        if not isinstance(option_order, list) or len(option_order) != option_count or any(type(value) is not int for value in option_order) or set(option_order) != set(range(option_count)):
            option_order = list(range(option_count))
        option_orders.append(option_order)
    return order, option_orders


def ensure_attempt_question_layout(database, exam_session, exam):
    if "question_order" not in exam_session or "option_orders" not in exam_session:
        question_order = list(range(len(exam.get("questions", []))))
        if exam.get("shuffle_questions"):
            secrets.SystemRandom().shuffle(question_order)
        option_orders = []
        for question_index in question_order:
            option_order = list(range(len(exam["questions"][question_index].get("options", []))))
            if exam.get("shuffle_options"):
                secrets.SystemRandom().shuffle(option_order)
            option_orders.append(option_order)
        database.exam_sessions.update_one(
            {"exam_id": exam["id"], "student_id": exam_session["student_id"], "question_order": {"$exists": False}},
            {"$set": {"question_order": question_order, "option_orders": option_orders}},
        )
        exam_session = database.exam_sessions.find_one({"exam_id": exam["id"], "student_id": exam_session["student_id"]}) or exam_session
    return exam_session


@require_GET
def index(request):
    return render(request, "index.html", {
        "support_whatsapp_url": settings.SUPPORT_WHATSAPP_URL,
        "support_facebook_url": settings.SUPPORT_FACEBOOK_URL,
        "support_instagram_url": settings.SUPPORT_INSTAGRAM_URL,
    })


@api
@require_GET
def session(request):
    database = get_db()
    user = current_user(request, database)
    if request.session.get("user_id") and not user:
        request.session.flush()
    return JsonResponse({"user": public_user(user), "allow_student_registration": get_workspace_settings(database)["allow_student_registration"]})


PASSWORD_RESET_MESSAGE = "If an active account exists for that email, a one-time code will arrive shortly."
INVALID_RESET_MESSAGE = "This one-time code is invalid or has expired. Request a new code and try again."
PASSWORD_RESET_MAX_ATTEMPTS = 5
PASSWORD_RESET_EMAIL_REQUEST_LIMIT = 20 if settings.DEBUG else 3
PASSWORD_RESET_IP_REQUEST_LIMIT = 100 if settings.DEBUG else 10


def password_reset_otp_hash(challenge_id, otp):
    payload = f"{challenge_id}:{otp}".encode("utf-8")
    return hmac.new(settings.SECRET_KEY.encode("utf-8"), payload, hashlib.sha256).hexdigest()


@api
@require_http_methods(["POST"])
def password_reset_request(request):
    payload = body_json(request)
    if payload is None:
        return JsonResponse({"error": "Enter a valid email address."}, status=400)
    email = str(payload.get("email", "")).strip().lower()
    if not email or len(email) > 254 or "@" not in email:
        return JsonResponse({"message": PASSWORD_RESET_MESSAGE, "challenge_id": secrets.token_urlsafe(32)})

    window = 60 * 60
    email_limit_key = client_rate_limit_key("password-reset-email", request, email)
    ip_limit_key = client_rate_limit_key("password-reset-ip", request)
    if (
        cache.get(email_limit_key, 0) >= PASSWORD_RESET_EMAIL_REQUEST_LIMIT
        or cache.get(ip_limit_key, 0) >= PASSWORD_RESET_IP_REQUEST_LIMIT
    ):
        return JsonResponse({"error": "Too many reset requests. Please try again later."}, status=429, headers={"Retry-After": str(window)})
    increment_login_counter(email_limit_key, window)
    increment_login_counter(ip_limit_key, window)

    database = get_db()
    user = database.users.find_one({"email": email}, {"id": 1, "email": 1, "name": 1, "status": 1})
    if not user or user.get("status", "active") != "active":
        return JsonResponse({"message": PASSWORD_RESET_MESSAGE, "challenge_id": secrets.token_urlsafe(32)})

    challenge_id = secrets.token_urlsafe(32)
    challenge_hash = hashlib.sha256(challenge_id.encode("utf-8")).hexdigest()
    otp = f"{secrets.randbelow(1_000_000):06d}"
    token_hash = password_reset_otp_hash(challenge_id, otp)
    now = datetime.now(timezone.utc)
    database.password_resets.delete_many({"user_id": user["id"]})
    database.password_resets.insert_one({
        "token_hash": token_hash,
        "challenge_hash": challenge_hash,
        "user_id": user["id"],
        "attempts": 0,
        "created_at": now,
        "expires_at": now + timedelta(seconds=settings.PASSWORD_RESET_TIMEOUT),
    })
    try:
        send_password_reset_email(
            recipient=user["email"],
            recipient_name=user.get("name") or "there",
            otp=otp,
            expires_in_minutes=max(1, settings.PASSWORD_RESET_TIMEOUT // 60),
            from_email=settings.DEFAULT_FROM_EMAIL,
        )
    except Exception:
        logger.exception("Password reset email could not be sent")
        database.password_resets.delete_one({"token_hash": token_hash})
        if settings.DEBUG:
            return JsonResponse(
                {"error": "We couldn't send the reset code. Check the local EmailJS settings and server output."},
                status=503,
            )
    return JsonResponse({"message": PASSWORD_RESET_MESSAGE, "challenge_id": challenge_id})


@api
@require_http_methods(["POST"])
def password_reset_confirm(request):
    payload = body_json(request)
    if payload is None:
        return JsonResponse({"error": "Enter a new password and try again."}, status=400)
    token = str(payload.get("token", "")).strip()
    challenge_id = str(payload.get("challenge_id", "")).strip()
    otp = str(payload.get("otp", "")).strip()
    password = str(payload.get("password", ""))
    confirmation = str(payload.get("confirm_password", ""))
    if token and len(token) <= 128:
        query = {"token_hash": hashlib.sha256(token.encode("utf-8")).hexdigest(), "expires_at": {"$gt": datetime.now(timezone.utc)}, "used_at": {"$exists": False}}
    elif challenge_id and len(challenge_id) <= 128 and re.fullmatch(r"[0-9]{6}", otp):
        challenge_hash = hashlib.sha256(challenge_id.encode("utf-8")).hexdigest()
        query = {
            "challenge_hash": challenge_hash,
            "expires_at": {"$gt": datetime.now(timezone.utc)},
            "used_at": {"$exists": False},
            "attempts": {"$lt": PASSWORD_RESET_MAX_ATTEMPTS},
        }
    else:
        return JsonResponse({"error": INVALID_RESET_MESSAGE}, status=400)
    if password != confirmation:
        return JsonResponse({"error": "The passwords do not match."}, status=400)
    database = get_db()
    now = datetime.now(timezone.utc)
    reset = database.password_resets.find_one(query)
    if not token:
        expected_hash = password_reset_otp_hash(challenge_id, otp)
        if not reset or not hmac.compare_digest(reset.get("token_hash", ""), expected_hash):
            if reset:
                database.password_resets.update_one(query, {"$inc": {"attempts": 1}})
            return JsonResponse({"error": INVALID_RESET_MESSAGE}, status=400)
    user = database.users.find_one({"id": reset.get("user_id")}) if reset else None
    if not reset or not user or user.get("status", "active") != "active":
        return JsonResponse({"error": INVALID_RESET_MESSAGE}, status=400)
    minimum_password_length = 12 if user.get("role") == "admin" else 8
    policy_error = password_policy_error(password, minimum_password_length)
    if policy_error:
        return JsonResponse({"error": policy_error}, status=400)

    consume_query = {**query, "token_hash": reset["token_hash"]}
    if not token:
        consume_query["attempts"] = {"$lt": PASSWORD_RESET_MAX_ATTEMPTS}
    consumed = database.password_resets.find_one_and_update(
        consume_query,
        {"$set": {"used_at": now}},
        return_document=ReturnDocument.BEFORE,
    )
    if not consumed:
        return JsonResponse({"error": INVALID_RESET_MESSAGE}, status=400)
    updated = database.users.update_one(
        {"id": user["id"], "$or": [{"status": "active"}, {"status": {"$exists": False}}]},
        {"$set": {"password": make_password(password)}, "$inc": {"auth_version": 1}},
    )
    if not updated.matched_count:
        return JsonResponse({"error": INVALID_RESET_MESSAGE}, status=400)
    database.auth_sessions.delete_many({"user_id": user["id"]})
    database.password_resets.delete_many({"user_id": user["id"]})
    record_security_event(database, user["id"], "password_reset", user["id"])
    return JsonResponse({"message": "Your password has been updated. Sign in with your new password."})


@api
@require_http_methods(["POST"])
def login(request):
    payload = body_json(request)
    if not payload:
        return JsonResponse({"error": "Enter a valid email and password."}, status=400)
    email = str(payload.get("email", "")).strip().lower()
    password = str(payload.get("password", ""))
    if len(email) > 254 or len(password) > MAX_PASSWORD_LENGTH:
        return JsonResponse({"error": "Enter a valid email and password."}, status=400)
    ip_limit_key = client_rate_limit_key("login", request, email)
    window = 15 * 60
    if cache.get(ip_limit_key, 0) >= 20:
        return JsonResponse({"error": "Too many sign-in attempts. Wait 15 minutes and try again."}, status=429, headers={"Retry-After": str(window)})
    database = get_db()
    user = database.users.find_one({"email": email})
    if not user or not check_password(password, user.get("password", "")):
        ip_attempts = increment_login_counter(ip_limit_key, window)
        if ip_attempts >= 20:
            return JsonResponse({"error": "Too many sign-in attempts. Wait 15 minutes and try again."}, status=429, headers={"Retry-After": str(window)})
        return JsonResponse({"error": "That email and password do not match."}, status=401)
    if user.get("status", "active") != "active":
        return JsonResponse({"error": "This account is suspended. Contact an administrator."}, status=403)
    establish_session(request, database, user, bool(payload.get("remember_me")))
    return JsonResponse({"user": public_user(user)})


@api
@require_http_methods(["POST"])
def register(request):
    rate_limit_key = client_rate_limit_key("register", request)
    window = 60 * 60
    if cache.get(rate_limit_key, 0) >= 10:
        return JsonResponse({"error": "Too many account creation attempts. Try again in an hour."}, status=429, headers={"Retry-After": str(window)})
    increment_login_counter(rate_limit_key, window)
    payload = body_json(request)
    if not payload:
        return JsonResponse({"error": "Enter your details and try again."}, status=400)
    name = str(payload.get("name", "")).strip()
    email = str(payload.get("email", "")).strip().lower()
    password = str(payload.get("password", ""))
    confirmation = str(payload.get("confirm_password", ""))
    if not 2 <= len(name) <= 120 or len(email) > 254 or "@" not in email:
        return JsonResponse({"error": "Add your name and a valid email address."}, status=400)
    if password != confirmation:
        return JsonResponse({"error": "The passwords do not match."}, status=400)
    policy_error = password_policy_error(password)
    if policy_error:
        return JsonResponse({"error": policy_error}, status=400)
    database = get_db()
    if not get_workspace_settings(database)["allow_student_registration"]:
        return JsonResponse({"error": "Student self-registration is currently closed. Contact your faculty administrator for an account."}, status=403)
    user = {"id": new_id("usr"), "name": name, "email": email, "password": make_password(password), "role": "student", "status": "active", "auth_version": 0, "student_id": f"STU-{datetime.now().year}-{new_id('')[-5:].upper()}", "created_at": datetime.now(timezone.utc)}
    try:
        database.users.insert_one(user)
    except DuplicateKeyError:
        return JsonResponse({"error": "An account with this email already exists."}, status=409)
    establish_session(request, database, user)
    return JsonResponse({"user": public_user(user)}, status=201)


@api
@require_http_methods(["POST"])
def logout(request):
    session_id = request.session.get("session_id")
    user_id = request.session.get("user_id")
    if session_id and user_id:
        database = get_db()
        database.auth_sessions.delete_one({"id": session_id, "user_id": user_id})
    request.session.flush()
    return JsonResponse({"ok": True})


@api
@require_http_methods(["PATCH"])
def profile(request):
    database = get_db()
    user, error = require_user(request, database)
    if error:
        return error
    payload = body_json(request)
    if payload is None:
        return JsonResponse({"error": "Enter valid profile details."}, status=400)
    updates = {}
    if "name" in payload:
        name = str(payload.get("name", "")).strip()
        if not 2 <= len(name) <= 120:
            return JsonResponse({"error": "Your name must be between 2 and 120 characters."}, status=400)
        updates["name"] = name
    new_password = str(payload.get("new_password", ""))
    if new_password:
        current_password = str(payload.get("current_password", ""))
        if not check_password(current_password, user.get("password", "")):
            return JsonResponse({"error": "Your current password is incorrect."}, status=400)
        minimum_password_length = 12 if user.get("role") == "admin" else 8
        policy_error = password_policy_error(new_password, minimum_password_length)
        if policy_error:
            return JsonResponse({"error": policy_error}, status=400)
        updates["password"] = make_password(new_password)
        updates["auth_version"] = int(user.get("auth_version", 0)) + 1
    if not updates:
        return JsonResponse({"error": "Change your name or enter a new password."}, status=400)
    database.users.update_one({"id": user["id"]}, {"$set": updates})
    updated = database.users.find_one({"id": user["id"]})
    request.session["auth_version"] = int(updated.get("auth_version", 0))
    if new_password and request.session.get("session_id"):
        database.auth_sessions.update_one(
            {"id": request.session["session_id"], "user_id": user["id"]},
            {"$set": {"auth_version": int(updated.get("auth_version", 0))}},
        )
        record_security_event(database, user["id"], "password_changed", user["id"])
    return JsonResponse({"user": public_user(updated)})


@api
@require_http_methods(["GET", "POST"])
def security_center(request):
    database = get_db()
    user, error = require_user(request, database)
    if error:
        return error
    now = datetime.now(timezone.utc)
    current_session_id = request.session.get("session_id")

    if request.method == "POST":
        payload = body_json(request)
        if not payload:
            return JsonResponse({"error": "Choose a session security action."}, status=400)
        action = str(payload.get("action", ""))
        if action == "revoke_session":
            session_id = str(payload.get("session_id", "")).strip()
            if not session_id or len(session_id) > 128:
                return JsonResponse({"error": "Choose a valid sign-in session."}, status=400)
            target_session = database.auth_sessions.find_one({"id": session_id, "expires_at": {"$gt": now}})
            if not target_session:
                return JsonResponse({"error": "This sign-in session has already ended or expired."}, status=404)
            if target_session.get("id") == current_session_id:
                return JsonResponse({"error": "Use Sign out to end the session you are using now."}, status=409)
            if target_session.get("user_id") != user["id"] and user.get("role") != "admin":
                return JsonResponse({"error": "Only an administrator can end another account’s session."}, status=403)
            revoked = database.auth_sessions.delete_one({"id": session_id, "user_id": target_session["user_id"]}).deleted_count
            if revoked:
                record_security_event(database, user["id"], "session_revoked", target_session["user_id"], revoked)
            return JsonResponse({"ok": True, "revoked": revoked})
        if action == "revoke_others":
            revoked = database.auth_sessions.delete_many({"user_id": user["id"], "id": {"$ne": current_session_id}}).deleted_count
            if revoked:
                record_security_event(database, user["id"], "sessions_revoked", user["id"], revoked)
            return JsonResponse({"ok": True, "revoked": revoked})
        if action == "revoke_user_sessions":
            if user.get("role") != "admin":
                return JsonResponse({"error": "Only an administrator can end all sessions for another account."}, status=403)
            target_user_id = str(payload.get("user_id", "")).strip()
            if not target_user_id or len(target_user_id) > 128:
                return JsonResponse({"error": "Choose a valid account."}, status=400)
            target_user = database.users.find_one({"id": target_user_id})
            if not target_user:
                return JsonResponse({"error": "Account not found."}, status=404)
            if target_user_id == user["id"]:
                revoked = database.auth_sessions.delete_many({"user_id": user["id"], "id": {"$ne": current_session_id}}).deleted_count
                kind = "sessions_revoked"
            else:
                database.users.update_one({"id": target_user_id}, {"$inc": {"auth_version": 1}})
                revoked = database.auth_sessions.delete_many({"user_id": target_user_id}).deleted_count
                kind = "account_sessions_revoked"
            if revoked:
                record_security_event(database, user["id"], kind, target_user_id, revoked)
            return JsonResponse({"ok": True, "revoked": revoked})
        return JsonResponse({"error": "Choose a supported session security action."}, status=400)

    if user.get("role") == "admin":
        session_records = list(database.auth_sessions.find({"expires_at": {"$gt": now}}).sort("last_seen_at", -1).limit(201))
        workspace_sessions_truncated = len(session_records) > 200
        session_records = session_records[:200]
        user_ids = {record.get("user_id") for record in session_records if record.get("user_id")}
        accounts = {account["id"]: account for account in database.users.find({"id": {"$in": list(user_ids)}}, {"_id": 0, "id": 1, "name": 1, "email": 1, "role": 1, "status": 1, "auth_version": 1})}
    else:
        session_records = list(database.auth_sessions.find({"user_id": user["id"], "expires_at": {"$gt": now}}).sort("last_seen_at", -1))
        workspace_sessions_truncated = False
        accounts = {user["id"]: user}

    sessions = []
    for record in session_records:
        account = accounts.get(record.get("user_id"))
        if not account or account.get("status", "active") != "active" or int(record.get("auth_version", 0)) != int(account.get("auth_version", 0)):
            continue
        sessions.append({
            "id": record.get("id"),
            "user_id": account["id"],
            "name": account.get("name", "Account"),
            "email": account.get("email", ""),
            "role": account.get("role", "student"),
            "is_current": record.get("id") == current_session_id,
            "created_at": iso(record.get("created_at")),
            "last_seen_at": iso(record.get("last_seen_at") or record.get("created_at")),
        })

    if user.get("role") == "admin":
        event_records = list(database.security_events.find().sort("created_at", -1).limit(30))
    else:
        event_records = list(database.security_events.find({"$or": [{"actor_id": user["id"]}, {"subject_id": user["id"]}]}).sort("created_at", -1).limit(20))
    event_user_ids = {value for event in event_records for value in (event.get("actor_id"), event.get("subject_id")) if value}
    event_accounts = {account["id"]: account for account in database.users.find({"id": {"$in": list(event_user_ids)}}, {"_id": 0, "id": 1, "name": 1})}
    events = [{
        "id": event.get("id"),
        "label": SECURITY_EVENT_LABELS.get(event.get("kind"), "Security activity"),
        "actor": event_accounts.get(event.get("actor_id"), {}).get("name", "Account"),
        "subject": event.get("subject_name") or event_accounts.get(event.get("subject_id"), {}).get("name", "Account"),
        "session_count": int(event.get("session_count", 0)),
        "created_at": iso(event.get("created_at")),
    } for event in event_records]
    return JsonResponse({"sessions": sessions, "events": events, "workspace_scope": user.get("role") == "admin", "workspace_sessions_truncated": workspace_sessions_truncated})


@api
@require_http_methods(["GET", "PUT"])
def workspace_settings(request):
    database = get_db()
    user, error = require_staff(request, database)
    if error:
        return error
    if request.method == "GET":
        return JsonResponse({"settings": get_workspace_settings(database)})
    if user.get("role") != "admin":
        return JsonResponse({"error": "Only an administrator can change workspace settings."}, status=403)
    payload = body_json(request)
    if payload is None:
        return JsonResponse({"error": "Enter valid workspace settings."}, status=400)
    if not isinstance(payload.get("allow_student_registration"), bool):
        return JsonResponse({"error": "Choose whether student self-registration is enabled."}, status=400)
    duration = whole_number(payload.get("default_exam_duration"))
    points = whole_number(payload.get("default_question_points"))
    warning_limit = whole_number(payload.get("proctor_violation_limit"))
    if duration is None or not 10 <= duration <= 240:
        return JsonResponse({"error": "Default exam duration must be between 10 and 240 minutes."}, status=400)
    if points is None or not 1 <= points <= 100:
        return JsonResponse({"error": "Default question points must be between 1 and 100."}, status=400)
    if warning_limit is None or not 1 <= warning_limit <= 10:
        return JsonResponse({"error": "The proctor warning limit must be between 1 and 10."}, status=400)
    values = {
        "allow_student_registration": payload["allow_student_registration"],
        "default_exam_duration": duration,
        "default_question_points": points,
        "proctor_violation_limit": warning_limit,
        "updated_at": datetime.now(timezone.utc),
        "updated_by": user["id"],
    }
    database.workspace_settings.update_one({"_id": "workspace"}, {"$set": values}, upsert=True)
    return JsonResponse({"settings": get_workspace_settings(database)})


@api
@require_GET
def dashboard(request):
    database = get_db()
    user, error = require_user(request, database)
    if error:
        return error
    workspace_settings = get_workspace_settings(database)
    exams = list(database.exams.find().sort("start_at", 1))
    submissions = list(database.submissions.find().sort("submitted_at", -1))
    students_count = database.users.count_documents({"role": "student"})
    faculty_count = database.users.count_documents({"role": "faculty"})
    admin_count = database.users.count_documents({"role": "admin"})
    public_exams = [exam_public(exam, user, database) for exam in exams]
    now = datetime.now(timezone.utc)
    active_exams = sum(1 for exam in exams if exam.get("status") != "completed" and exam_has_started(exam, now) and not exam_is_expired(exam, now))
    avg_score = round(sum((s.get("score", 0) / s.get("total", 1)) * 100 for s in submissions if s.get("total")) / max(1, len(submissions)))
    upcoming = [exam for exam in public_exams if exam.get("status") == "upcoming"]
    if user.get("role") == "student":
        upcoming = [exam for exam in upcoming if not exam["completed"]]
    upcoming = upcoming[:4]
    visible_submissions = submissions if user.get("role") in ["admin", "faculty"] else [s for s in submissions if s.get("student_id") == user["id"]]
    recent = [result_public(s, database) for s in visible_submissions[:6]]
    my_results = [result_public(s, database) for s in visible_submissions]
    trend_records = submissions if user.get("role") in ["admin", "faculty"] else [record for record in submissions if record.get("student_id") == user["id"]]
    trend = [round(100 * record.get("score", 0) / record["total"]) for record in reversed(trend_records) if record.get("total")]
    support_queue = []
    if user.get("role") in ["admin", "faculty"]:
        attempts_by_student = {}
        for submission in submissions:
            if submission.get("total"):
                attempts_by_student.setdefault(submission.get("student_id"), []).append(submission)
        active_students = database.users.find(
            {"role": "student", "$or": [{"status": "active"}, {"status": {"$exists": False}}]},
            {"id": 1, "name": 1, "student_id": 1},
        )
        for student in active_students:
            recent_attempts = attempts_by_student.get(student["id"], [])[:3]
            percentages = [round(100 * item.get("score", 0) / item["total"]) for item in recent_attempts]
            if len(percentages) < 2:
                continue
            recent_average = round(sum(percentages) / len(percentages))
            if recent_average < 60:
                support_queue.append({
                    "id": student["id"],
                    "student": student.get("name", "Student"),
                    "student_id": student.get("student_id", "—"),
                    "recent_average": recent_average,
                    "recent_attempts": len(percentages),
                    "latest_percentage": percentages[0],
                })
        support_queue.sort(key=lambda item: (item["recent_average"], item["student"].lower()))
        support_queue = support_queue[:5]
    alerts_count = database.alerts.count_documents({})
    suspended_attempts = database.exam_sessions.count_documents({"$or": [{"suspended": True}, {"violation_count": {"$gte": workspace_settings["proctor_violation_limit"]}}]}) if user.get("role") in ["admin", "faculty"] else 0
    stats = {
        "students": students_count, "faculty": faculty_count, "exams": active_exams, "average": avg_score,
        "completion": round(len(submissions) / max(1, len(exams) * max(1, students_count)) * 100),
        "alerts": alerts_count, "submissions": len(submissions), "suspended_attempts": suspended_attempts, "admins": admin_count,
    }
    if user.get("role") == "student":
        own = [record for record in submissions if record.get("student_id") == user["id"]]
        own_scores = [100 * record.get("score", 0) / record["total"] for record in own if record.get("total")]
        stats = {"average": round(sum(own_scores) / max(1, len(own_scores))), "submissions": len(own), "alerts": database.alerts.count_documents({"student_id": user["id"]})}
    return JsonResponse({"user": public_user(user), "stats": stats, "upcoming": upcoming, "recent": recent, "my_results": my_results, "trend": trend[-12:], "support_queue": support_queue})


@api
@require_http_methods(["GET", "POST"])
def exams(request):
    database = get_db()
    user, error = require_user(request, database)
    if error:
        return error
    if request.method == "GET":
        records = list(database.exams.find().sort("start_at", -1))
        return JsonResponse({"exams": [exam_public(record, user, database) for record in records]})
    if user.get("role") not in ["admin", "faculty"]:
        return JsonResponse({"error": "Only faculty can create examinations."}, status=403)
    payload = body_json(request)
    if not payload:
        return JsonResponse({"error": "Add the examination details and try again."}, status=400)
    fields, error = normalize_exam_payload(payload)
    if error:
        return error
    exam = {"id": new_id("exam"), **fields, "status": "upcoming", "attempts_started": False, "created_at": datetime.now(timezone.utc), "created_by": user["id"]}
    database.exams.insert_one(exam)
    return JsonResponse({"exam": exam_public(exam, user, database)}, status=201)


@api
@require_http_methods(["GET", "PUT", "PATCH", "DELETE"])
def exam_detail(request, exam_id):
    database = get_db()
    user, error = require_user(request, database)
    if error:
        return error
    exam = database.exams.find_one({"id": exam_id})
    if not exam:
        return JsonResponse({"error": "Examination not found."}, status=404)
    if request.method == "GET":
        if user.get("role") == "student" and exam.get("status") == "completed":
            return JsonResponse({"error": "This examination is closed."}, status=409)
        existing = database.submissions.find_one({"exam_id": exam_id, "student_id": user["id"]}) if user["role"] == "student" else None
        attempt = database.exam_sessions.find_one({"exam_id": exam_id, "student_id": user["id"]}) if user["role"] == "student" else None
        if user.get("role") == "student":
            if existing:
                return JsonResponse({"error": "This examination has already been submitted."}, status=409)
            if attempt and not session_started_after_start(attempt, exam):
                return JsonResponse({"error": "This examination session did not start within its scheduled window."}, status=409)
            if not exam_has_started(exam):
                return JsonResponse({"error": "This examination has not started yet."}, status=409)
            if exam_is_expired(exam) and not valid_existing_attempt(attempt, exam):
                return JsonResponse({"error": "This examination has expired and can no longer be started."}, status=410)
            can_read_questions = valid_existing_attempt(attempt, exam)
            if can_read_questions:
                attempt = ensure_attempt_question_layout(database, attempt, exam)
        else:
            can_read_questions = True
        questions = []
        if user.get("role") == "student" and can_read_questions:
            question_order, option_orders = attempt_question_layout(attempt, exam)
        else:
            question_order = list(range(len(exam.get("questions", []))))
            option_orders = [list(range(len(question.get("options", [])))) for question in exam.get("questions", [])]
        for display_index, question_index in enumerate(question_order if can_read_questions else []):
            question = exam.get("questions", [])[question_index]
            options = question.get("options", [])
            display_options = [options[option_index] for option_index in option_orders[display_index]]
            item = {"prompt": question.get("prompt", ""), "options": display_options, "points": question.get("points", 1)}
            if user.get("role") in ["admin", "faculty"]:
                answer_index = whole_number(question.get("answer"))
                item["answer"] = option_orders[display_index].index(answer_index) if answer_index in option_orders[display_index] else 0
            questions.append(item)
        return JsonResponse({"exam": exam_public(exam, user, database), "questions": questions, "already_submitted": bool(existing)})

    if user.get("role") not in ["admin", "faculty"]:
        return JsonResponse({"error": "Only faculty can manage examinations."}, status=403)
    if request.method == "DELETE":
        database.submissions.delete_many({"exam_id": exam_id})
        database.exam_sessions.delete_many({"exam_id": exam_id})
        database.alerts.delete_many({"exam_id": exam_id})
        database.exams.delete_one({"id": exam_id})
        return JsonResponse({"ok": True})
    if database.submissions.count_documents({"exam_id": exam_id}) or database.exam_sessions.count_documents({"exam_id": exam_id}):
        return JsonResponse({"error": "This examination already has attempts. It cannot be edited after a student has started."}, status=409)
    payload = body_json(request)
    if not payload:
        return JsonResponse({"error": "Add the examination details and try again."}, status=400)
    fields, error = normalize_exam_payload(payload)
    if error:
        return error
    update_result = database.exams.update_one({"id": exam_id, "attempts_started": {"$ne": True}}, {"$set": fields})
    if update_result.matched_count != 1:
        return JsonResponse({"error": "A student has started this examination. Its questions and schedule can no longer be edited."}, status=409)
    updated = database.exams.find_one({"id": exam_id})
    return JsonResponse({"exam": exam_public(updated, user, database)})


@api
@require_http_methods(["POST"])
def submit_exam(request, exam_id):
    database = get_db()
    user, error = require_user(request, database, "student")
    if error:
        return error
    warning_limit = get_workspace_settings(database)["proctor_violation_limit"]
    exam = database.exams.find_one({"id": exam_id})
    if not exam:
        return JsonResponse({"error": "Examination not found."}, status=404)
    if exam.get("status") == "completed":
        return JsonResponse({"error": "This examination is closed."}, status=409)
    if database.submissions.find_one({"exam_id": exam_id, "student_id": user["id"]}):
        return JsonResponse({"error": "This examination has already been submitted."}, status=409)
    exam_session = database.exam_sessions.find_one({"exam_id": exam_id, "student_id": user["id"]})
    if not exam_session:
        return JsonResponse({"error": "Start the examination before submitting answers."}, status=409)
    if not session_started_after_start(exam_session, exam):
        return JsonResponse({"error": "This examination attempt did not start within its scheduled window."}, status=409)
    if exam_is_expired(exam) and not session_started_before_expiry(exam_session, exam):
        return JsonResponse({"error": "This examination has expired and this attempt cannot be submitted."}, status=410)
    if exam_session.get("suspended") or int(exam_session.get("violation_count", 0)) >= warning_limit:
        return JsonResponse({"error": f"This examination is suspended after {warning_limit} proctoring warnings. Contact faculty for a review.", "suspended": True, "violation_count": int(exam_session.get("violation_count", warning_limit)), "threshold": warning_limit}, status=423)
    payload = body_json(request)
    if not payload or not isinstance(payload.get("answers"), list):
        return JsonResponse({"error": "Your answers could not be read."}, status=400)
    answers = payload["answers"]
    questions = exam.get("questions", [])
    if len(answers) != len(questions):
        return JsonResponse({"error": "The submitted answers do not match this examination."}, status=400)
    question_order, option_orders = attempt_question_layout(exam_session, exam)
    canonical_answers = [None] * len(questions)
    score = 0
    for display_index, raw_answer in enumerate(answers):
        if raw_answer is None:
            continue
        answer_index = whole_number(raw_answer)
        options = questions[question_order[display_index]].get("options", [])
        if answer_index is None or not 0 <= answer_index < len(option_orders[display_index]):
            return JsonResponse({"error": "One or more submitted answer choices are invalid."}, status=400)
        canonical_question_index = question_order[display_index]
        canonical_answer = option_orders[display_index][answer_index]
        canonical_answers[canonical_question_index] = canonical_answer
        question = questions[canonical_question_index]
        if str(canonical_answer) == str(question.get("answer")):
            score += question.get("points", 1)
    total = sum(question.get("points", 1) for question in questions)
    started_at = as_utc_datetime(exam_session.get("started_at"))
    if started_at is None:
        return JsonResponse({"error": "The examination session has an invalid start time."}, status=409)
    now = datetime.now(timezone.utc)
    elapsed = max(0, int((now - started_at).total_seconds()))
    duration_seconds = int(exam.get("duration", 30)) * 60
    if elapsed > duration_seconds:
        return JsonResponse({"error": "The examination time limit has elapsed. Late answers cannot be submitted."}, status=410)
    record = {"id": new_id("sub"), "student_id": user["id"], "exam_id": exam_id, "answers": canonical_answers, "score": score, "total": total, "submitted_at": now, "time_taken": min(duration_seconds, elapsed), "alerts": database.alerts.count_documents({"exam_id": exam_id, "student_id": user["id"]})}
    try:
        database.submissions.insert_one(record)
    except DuplicateKeyError:
        return JsonResponse({"error": "This examination has already been submitted."}, status=409)
    return JsonResponse({"result": result_public(record, database)})


@api
@require_http_methods(["POST"])
def start_exam(request, exam_id):
    database = get_db()
    user, error = require_user(request, database, "student")
    if error:
        return error
    warning_limit = get_workspace_settings(database)["proctor_violation_limit"]
    exam = database.exams.find_one({"id": exam_id})
    if not exam or exam.get("status") == "completed":
        return JsonResponse({"error": "This examination is closed or unavailable."}, status=404)
    if database.submissions.find_one({"exam_id": exam_id, "student_id": user["id"]}):
        return JsonResponse({"error": "This examination has already been submitted."}, status=409)
    now = datetime.now(timezone.utc)
    existing_session = database.exam_sessions.find_one({"exam_id": exam_id, "student_id": user["id"]})
    if existing_session and not session_started_after_start(existing_session, exam):
        return JsonResponse({"error": "This examination session did not start within its scheduled window."}, status=409)
    if not exam_has_started(exam, now):
        return JsonResponse({"error": "This examination has not started yet."}, status=409)
    if exam_is_expired(exam, now) and not valid_existing_attempt(existing_session, exam):
        return JsonResponse({"error": "This examination has expired and can no longer be started."}, status=410)
    started_exam = database.exams.find_one_and_update(
        {"id": exam_id, "status": {"$ne": "completed"}, "start_at": exam.get("start_at"), "expires_at": exam.get("expires_at")},
        {"$set": {"attempts_started": True}},
        return_document=ReturnDocument.AFTER,
    )
    if not started_exam:
        return JsonResponse({"error": "The examination schedule changed. Refresh and try again."}, status=409)
    exam = started_exam
    exam_session = database.exam_sessions.find_one_and_update(
        {"exam_id": exam_id, "student_id": user["id"]},
        {"$setOnInsert": {"id": new_id("ses"), "exam_id": exam_id, "student_id": user["id"], "started_at": now, "scheduled_started_at": now}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    exam_session = ensure_attempt_question_layout(database, exam_session, exam)
    violation_count = int(exam_session.get("violation_count", 0))
    if exam_session.get("suspended") or violation_count >= warning_limit:
        database.exam_sessions.update_one({"exam_id": exam_id, "student_id": user["id"]}, {"$set": {"suspended": True}})
        return JsonResponse({"error": f"This examination is suspended after {warning_limit} proctoring warnings. Contact faculty for a review.", "suspended": True, "violation_count": violation_count, "threshold": warning_limit}, status=423)
    return JsonResponse({"started_at": iso(exam_session["started_at"]), "duration": exam.get("duration", 30), "violation_count": violation_count, "threshold": warning_limit, "suspended": False})


@api
@require_http_methods(["GET", "POST"])
def students(request):
    database = get_db()
    user, error = require_staff(request, database)
    if error:
        return error
    if request.method == "GET":
        records = list(database.users.find({"role": "student"}).sort("name", 1))
        return JsonResponse({"students": [{**public_user(record), "joined_at": iso(record.get("created_at"))} for record in records]})
    payload = body_json(request)
    if not payload:
        return JsonResponse({"error": "Enter student details."}, status=400)
    name, email = str(payload.get("name", "")).strip(), str(payload.get("email", "")).strip().lower()
    password = str(payload.get("password", ""))
    if not 2 <= len(name) <= 120 or len(email) > 254 or "@" not in email:
        return JsonResponse({"error": "Add a name and valid email address."}, status=400)
    policy_error = password_policy_error(password)
    if policy_error:
        return JsonResponse({"error": policy_error}, status=400)
    student_number = str(payload.get("student_id", "")).strip() or f"STU-{datetime.now().year}-{new_id('')[-5:].upper()}"
    if len(student_number) > 40 or not student_number.replace("-", "").replace("_", "").isalnum():
        return JsonResponse({"error": "Student ID may contain only letters, numbers, hyphens, and underscores (40 characters maximum)."}, status=400)
    student = {"id": new_id("usr"), "name": name, "email": email, "password": make_password(password), "role": "student", "status": "active", "auth_version": 0, "student_id": student_number, "created_at": datetime.now(timezone.utc)}
    try:
        database.users.insert_one(student)
    except DuplicateKeyError:
        return JsonResponse({"error": "A student with this email already exists."}, status=409)
    record_security_event(database, user["id"], "account_created", student["id"], subject_name=student["name"])
    return JsonResponse({"student": public_user(student)}, status=201)


@api
@require_http_methods(["PATCH", "DELETE"])
def student_detail(request, student_id):
    database = get_db()
    user, error = require_staff(request, database)
    if error:
        return error
    student = database.users.find_one({"id": student_id, "role": "student"})
    if not student:
        return JsonResponse({"error": "Student not found."}, status=404)
    if request.method == "DELETE":
        record_security_event(database, user["id"], "account_deleted", student_id, subject_name=student.get("name"))
        database.submissions.delete_many({"student_id": student_id})
        database.exam_sessions.delete_many({"student_id": student_id})
        database.alerts.delete_many({"student_id": student_id})
        database.users.delete_one({"id": student_id, "role": "student"})
        return JsonResponse({"ok": True})
    payload = body_json(request)
    if not payload:
        return JsonResponse({"error": "Enter the student details."}, status=400)
    name = str(payload.get("name", student.get("name", ""))).strip()
    email = str(payload.get("email", student.get("email", ""))).strip().lower()
    student_number = str(payload.get("student_id", student.get("student_id", ""))).strip()
    status = str(payload.get("status", student.get("status", "active"))).lower()
    if not 2 <= len(name) <= 120 or len(email) > 254 or "@" not in email or status not in ["active", "suspended"] or len(student_number) > 40 or (student_number and not student_number.replace("-", "").replace("_", "").isalnum()):
        return JsonResponse({"error": "Enter a name, valid email, and an active or suspended status."}, status=400)
    new_password = str(payload.get("password", ""))
    minimum_password_length = 12 if student.get("role") == "admin" else 8
    if new_password:
        policy_error = password_policy_error(new_password, minimum_password_length)
        if policy_error:
            return JsonResponse({"error": policy_error}, status=400)
    updates = {"name": name, "email": email, "student_id": student_number, "status": status}
    if new_password:
        updates["password"] = make_password(new_password)
    if new_password or status != student.get("status", "active"):
        updates["auth_version"] = int(student.get("auth_version", 0)) + 1
    try:
        database.users.update_one({"id": student_id, "role": "student"}, {"$set": updates})
    except DuplicateKeyError:
        return JsonResponse({"error": "An account with this email already exists."}, status=409)
    status_changed = status != student.get("status", "active")
    if new_password or status_changed:
        kind = "account_security_changed" if new_password and status_changed else "account_password_changed" if new_password else "account_suspended" if status == "suspended" else "account_reactivated"
        record_security_event(database, user["id"], kind, student_id, subject_name=name)
    return JsonResponse({"student": public_user(database.users.find_one({"id": student_id}))})


@api
@require_http_methods(["GET", "POST"])
def faculty(request):
    database = get_db()
    user, error = require_user(request, database, "admin")
    if error:
        return error
    if request.method == "GET":
        records = list(database.users.find({"role": {"$in": ["admin", "faculty"]}}).sort("name", 1))
        return JsonResponse({"faculty": [{**public_user(record), "joined_at": iso(record.get("created_at"))} for record in records]})
    payload = body_json(request)
    if not payload:
        return JsonResponse({"error": "Enter faculty details."}, status=400)
    name, email = str(payload.get("name", "")).strip(), str(payload.get("email", "")).strip().lower()
    password = str(payload.get("password", ""))
    if not 2 <= len(name) <= 120 or len(email) > 254 or "@" not in email:
        return JsonResponse({"error": "Add a name and valid email address."}, status=400)
    policy_error = password_policy_error(password)
    if policy_error:
        return JsonResponse({"error": policy_error}, status=400)
    member = {"id": new_id("usr"), "name": name, "email": email, "password": make_password(password), "role": "faculty", "status": "active", "auth_version": 0, "student_id": None, "created_at": datetime.now(timezone.utc)}
    try:
        database.users.insert_one(member)
    except DuplicateKeyError:
        return JsonResponse({"error": "An account with this email already exists."}, status=409)
    record_security_event(database, user["id"], "account_created", member["id"], subject_name=member["name"])
    return JsonResponse({"faculty": public_user(member)}, status=201)


@api
@require_http_methods(["POST"])
def create_admin(request):
    database = get_db()
    user, error = require_user(request, database, "admin")
    if error:
        return error
    payload = body_json(request)
    if not payload:
        return JsonResponse({"error": "Enter the administrator details."}, status=400)
    name = str(payload.get("name", "")).strip()
    email = str(payload.get("email", "")).strip().lower()
    password = str(payload.get("password", ""))
    if not 2 <= len(name) <= 120 or len(email) > 254 or "@" not in email:
        return JsonResponse({"error": "Enter a valid administrator name and email."}, status=400)
    policy_error = password_policy_error(password, 12)
    if policy_error:
        return JsonResponse({"error": policy_error}, status=400)
    admin = {"id": new_id("usr"), "name": name, "email": email, "password": make_password(password), "role": "admin", "status": "active", "auth_version": 0, "student_id": None, "created_at": datetime.now(timezone.utc)}
    try:
        database.users.insert_one(admin)
    except DuplicateKeyError:
        return JsonResponse({"error": "An account with this email already exists."}, status=409)
    record_security_event(database, user["id"], "account_created", admin["id"], subject_name=admin["name"])
    return JsonResponse({"admin": public_user(admin)}, status=201)


@api
@require_http_methods(["PATCH", "DELETE"])
def faculty_detail(request, faculty_id):
    database = get_db()
    user, error = require_user(request, database, "admin")
    if error:
        return error
    member = database.users.find_one({"id": faculty_id, "role": {"$in": ["admin", "faculty"]}})
    if not member:
        return JsonResponse({"error": "Workspace account not found."}, status=404)
    if member.get("role") == "admin" and member["id"] == user["id"]:
        return JsonResponse({"error": "You cannot edit, suspend, or remove your own administrator account here."}, status=403)
    if request.method == "DELETE":
        if member.get("role") == "admin" and member.get("status", "active") == "active":
            active_admins = database.users.count_documents({"role": "admin", "status": {"$ne": "suspended"}})
            if active_admins <= 1:
                return JsonResponse({"error": "The last active administrator cannot be removed."}, status=409)
        record_security_event(database, user["id"], "account_deleted", faculty_id, subject_name=member.get("name"))
        database.users.delete_one({"id": faculty_id, "role": member["role"]})
        return JsonResponse({"ok": True})
    payload = body_json(request)
    if not payload:
        return JsonResponse({"error": "Enter the account details."}, status=400)
    name = str(payload.get("name", member.get("name", ""))).strip()
    email = str(payload.get("email", member.get("email", ""))).strip().lower()
    status = str(payload.get("status", member.get("status", "active"))).lower()
    if not 2 <= len(name) <= 120 or len(email) > 254 or "@" not in email or status not in ["active", "suspended"]:
        return JsonResponse({"error": "Enter a name, valid email, and an active or suspended status."}, status=400)
    if member.get("role") == "admin" and member.get("status", "active") != "suspended" and status == "suspended":
        active_admins = database.users.count_documents({"role": "admin", "status": {"$ne": "suspended"}})
        if active_admins <= 1:
            return JsonResponse({"error": "The last active administrator cannot be suspended."}, status=409)
    new_password = str(payload.get("password", ""))
    minimum_password_length = 12 if member.get("role") == "admin" else 8
    if new_password:
        policy_error = password_policy_error(new_password, minimum_password_length)
        if policy_error:
            return JsonResponse({"error": policy_error}, status=400)
    updates = {"name": name, "email": email, "status": status}
    if new_password:
        updates["password"] = make_password(new_password)
    if new_password or status != member.get("status", "active"):
        updates["auth_version"] = int(member.get("auth_version", 0)) + 1
    try:
        database.users.update_one({"id": faculty_id, "role": member["role"]}, {"$set": updates})
    except DuplicateKeyError:
        return JsonResponse({"error": "An account with this email already exists."}, status=409)
    status_changed = status != member.get("status", "active")
    if new_password or status_changed:
        kind = "account_security_changed" if new_password and status_changed else "account_password_changed" if new_password else "account_suspended" if status == "suspended" else "account_reactivated"
        record_security_event(database, user["id"], kind, faculty_id, subject_name=name)
    updated = public_user(database.users.find_one({"id": faculty_id}))
    return JsonResponse({"admin" if member.get("role") == "admin" else "faculty": updated})


@api
@require_http_methods(["GET", "POST"])
def results(request):
    database = get_db()
    user, error = require_user(request, database)
    if error:
        return error
    if request.method == "POST":
        if user.get("role") not in ["admin", "faculty"]:
            return JsonResponse({"error": "Only faculty can add results."}, status=403)
        payload = body_json(request)
        if not payload:
            return JsonResponse({"error": "Select a student and examination, then enter a score."}, status=400)
        student_id = str(payload.get("student_id", ""))
        exam_id = str(payload.get("exam_id", ""))
        student = database.users.find_one({"id": student_id, "role": "student"})
        exam = database.exams.find_one({"id": exam_id})
        if not student or not exam:
            return JsonResponse({"error": "Select an existing student and examination."}, status=400)
        total = sum(question.get("points", 1) for question in exam.get("questions", []))
        score = whole_number(payload.get("score"))
        if score is None:
            return JsonResponse({"error": "Score must be a whole number."}, status=400)
        if total < 1 or not 0 <= score <= total:
            return JsonResponse({"error": f"Score must be between 0 and {total}."}, status=400)
        if database.submissions.find_one({"exam_id": exam_id, "student_id": student_id}):
            return JsonResponse({"error": "This student already has a result for this examination. Edit that result instead."}, status=409)
        now = datetime.now(timezone.utc)
        record = {"id": new_id("sub"), "student_id": student_id, "exam_id": exam_id, "answers": [], "score": score, "total": total, "submitted_at": now, "time_taken": 0, "alerts": 0, "manual": True, "created_by": user["id"], "score_history": [{"score": score, "by": user["id"], "at": now, "reason": "Manual result entry"}]}
        try:
            database.submissions.insert_one(record)
        except DuplicateKeyError:
            return JsonResponse({"error": "This student already has a result for this examination."}, status=409)
        return JsonResponse({"result": result_public(record, database)}, status=201)
    query = {} if user["role"] in ["admin", "faculty"] else {"student_id": user["id"]}
    records = list(database.submissions.find(query).sort("submitted_at", -1))
    return JsonResponse({"results": [result_public(record, database, include_history=user["role"] in ["admin", "faculty"]) for record in records]})


@api
@require_http_methods(["PATCH", "DELETE"])
def result_detail(request, result_id):
    database = get_db()
    user, error = require_staff(request, database)
    if error:
        return error
    record = database.submissions.find_one({"id": result_id})
    if not record:
        return JsonResponse({"error": "Result not found."}, status=404)
    if request.method == "DELETE":
        database.submissions.delete_one({"id": result_id})
        database.exam_sessions.delete_one({"exam_id": record.get("exam_id"), "student_id": record.get("student_id")})
        database.alerts.delete_many({"exam_id": record.get("exam_id"), "student_id": record.get("student_id")})
        return JsonResponse({"ok": True})
    payload = body_json(request)
    if not payload:
        return JsonResponse({"error": "Enter the corrected score."}, status=400)
    score = whole_number(payload.get("score"))
    if score is None:
        return JsonResponse({"error": "Score must be a whole number."}, status=400)
    total = int(record.get("total", 0))
    if not 0 <= score <= total or total < 1:
        return JsonResponse({"error": f"Score must be between 0 and {total}."}, status=400)
    changed_at = datetime.now(timezone.utc)
    database.submissions.update_one(
        {"id": result_id},
        {"$set": {"score": score, "manual": True, "updated_at": changed_at, "updated_by": user["id"]}, "$push": {"score_history": {"score": score, "previous_score": record.get("score", 0), "by": user["id"], "at": changed_at, "reason": str(payload.get("reason", "Score correction")).strip()[:240]}}},
    )
    updated = database.submissions.find_one({"id": result_id})
    return JsonResponse({"result": result_public(updated, database, include_history=True)})


@api
@require_GET
def analytics(request):
    database = get_db()
    user, error = require_staff(request, database)
    if error:
        return error
    records = list(database.submissions.find())
    scores = [round(100 * record.get("score", 0) / record["total"]) for record in records if record.get("total")]
    bands = {"90–100": sum(score >= 90 for score in scores), "75–89": sum(75 <= score < 90 for score in scores), "60–74": sum(60 <= score < 75 for score in scores), "Below 60": sum(score < 60 for score in scores)}
    exam_stats = []
    for exam in database.exams.find():
        entries = [record for record in records if record.get("exam_id") == exam["id"] and record.get("total")]
        avg = round(sum(100 * record["score"] / record["total"] for record in entries) / len(entries)) if entries else 0
        exam_stats.append({"id": exam["id"], "title": exam["title"], "subject": exam.get("subject"), "attempts": len(entries), "average": avg})
    exam_stats.sort(key=lambda item: item["attempts"], reverse=True)
    question_stats = []
    for exam in database.exams.find():
        attempts = [record for record in records if record.get("exam_id") == exam["id"]]
        for question_index, question in enumerate(exam.get("questions", [])):
            responses = [record["answers"][question_index] for record in attempts if question_index < len(record.get("answers", [])) and record["answers"][question_index] is not None]
            correct = sum(str(answer) == str(question.get("answer")) for answer in responses)
            question_stats.append({"exam": exam["title"], "prompt": question.get("prompt", "Question"), "attempts": len(responses), "accuracy": round(correct * 100 / len(responses)) if responses else 0})
    question_stats.sort(key=lambda item: (item["attempts"], item["accuracy"]))
    return JsonResponse({"count": len(records), "average": round(sum(scores) / max(1, len(scores))), "bands": bands, "exams": exam_stats, "questions": question_stats[:8], "alerts": database.alerts.count_documents({})})


@api
@require_GET
def performance(request):
    database = get_db()
    user, error = require_user(request, database, "student")
    if error:
        return error
    submissions = list(database.submissions.find({"student_id": user["id"]}).sort("submitted_at", 1))
    scores = [round(record.get("score", 0) * 100 / record["total"]) for record in submissions if record.get("total")]
    if len(scores) >= 2:
        x_mean = (len(scores) - 1) / 2
        y_mean = sum(scores) / len(scores)
        denominator = sum((index - x_mean) ** 2 for index in range(len(scores))) or 1
        slope = sum((index - x_mean) * (score - y_mean) for index, score in enumerate(scores)) / denominator
        estimate = round(max(0, min(100, y_mean + slope * (len(scores) - x_mean))))
        confidence = "early trend" if len(scores) < 4 else "recent trend"
    else:
        estimate = None
        confidence = "more assessments needed"
    return JsonResponse({"scores": scores, "estimate": estimate, "confidence": confidence, "assessments": len(scores), "average": round(sum(scores) / max(1, len(scores)))})


@api
@require_http_methods(["GET", "POST", "DELETE"])
def proctor_alert(request):
    database = get_db()
    user, error = require_user(request, database)
    if error:
        return error
    warning_limit = get_workspace_settings(database)["proctor_violation_limit"]
    if request.method == "DELETE":
        if user.get("role") not in ["admin", "faculty"]:
            return JsonResponse({"error": "Only faculty can clear proctoring activity."}, status=403)
        deleted = database.alerts.delete_many({}).deleted_count
        record_security_event(database, user["id"], "proctoring_cleared")
        return JsonResponse({"ok": True, "deleted": deleted})
    if request.method == "GET":
        if user.get("role") not in ["admin", "faculty"]:
            return JsonResponse({"error": "Only faculty can review proctoring alerts."}, status=403)
        records = list(database.alerts.find().sort("created_at", -1).limit(50))
        alerts = []
        for record in records:
            student = database.users.find_one({"id": record.get("student_id")}) or {}
            exam = database.exams.find_one({"id": record.get("exam_id")}) or {}
            session = database.exam_sessions.find_one({"exam_id": record.get("exam_id"), "student_id": record.get("student_id")}) or {}
            alerts.append({"id": record.get("id"), "student_id": record.get("student_id"), "exam_id": record.get("exam_id"), "student": student.get("name", "Student"), "exam": exam.get("title", "Examination"), "kind": record.get("kind", "activity"), "message": record.get("message", "Activity recorded"), "created_at": iso(record.get("created_at")), "violation_count": int(session.get("violation_count", 0)), "suspended": bool(session.get("suspended"))})
        locked_sessions = database.exam_sessions.find({"$or": [{"suspended": True}, {"violation_count": {"$gte": warning_limit}}]}).sort("suspended_at", -1).limit(50)
        suspended_sessions = []
        for session in locked_sessions:
            student = database.users.find_one({"id": session.get("student_id")}) or {}
            exam = database.exams.find_one({"id": session.get("exam_id")}) or {}
            suspended_sessions.append({"student_id": session.get("student_id"), "exam_id": session.get("exam_id"), "student": student.get("name", "Student"), "exam": exam.get("title", "Examination"), "violation_count": int(session.get("violation_count", warning_limit)), "suspended_at": iso(session.get("suspended_at")), "can_resume": bool(exam) and valid_existing_attempt(session, exam)})
        return JsonResponse({"alerts": alerts, "suspended_sessions": suspended_sessions, "warning_limit": warning_limit})
    if user.get("role") != "student":
        return JsonResponse({"error": "Only students can submit proctoring events."}, status=403)
    payload = body_json(request)
    if not payload:
        return JsonResponse({"error": "Alert details are missing."}, status=400)
    exam_id = str(payload.get("exam_id", "")).strip()
    exam = database.exams.find_one({"id": exam_id})
    if not exam:
        return JsonResponse({"error": "Examination not found."}, status=404)
    if exam.get("status") == "completed":
        return JsonResponse({"error": "This examination is closed."}, status=409)
    session_filter = {"exam_id": exam_id, "student_id": user["id"]}
    current_session = database.exam_sessions.find_one(session_filter)
    if not current_session:
        return JsonResponse({"error": "Start this examination before sending proctoring alerts."}, status=409)
    if database.submissions.find_one({"exam_id": exam_id, "student_id": user["id"]}):
        return JsonResponse({"error": "This examination has already been submitted."}, status=409)
    kind = str(payload.get("kind", "")).strip()
    if kind not in PROCTOR_ALERT_MESSAGES:
        return JsonResponse({"error": "Choose a supported proctoring rule."}, status=400)
    now = datetime.now(timezone.utc)
    started_at = as_utc_datetime(current_session.get("started_at"))
    if not started_at or not session_started_after_start(current_session, exam):
        return JsonResponse({"error": "This examination session is not valid."}, status=409)
    if exam_is_expired(exam, now) and not session_started_before_expiry(current_session, exam):
        return JsonResponse({"error": "This examination attempt is outside its scheduled window."}, status=410)
    if (now - started_at).total_seconds() > int(exam.get("duration", 30)) * 60:
        return JsonResponse({"error": "The examination time limit has elapsed."}, status=410)
    cooldown_field = f"last_proctor_alert_{kind}_at"
    cooldown_before = now - timedelta(seconds=4)
    session = database.exam_sessions.find_one_and_update(
        {
            **session_filter,
            "suspended": {"$ne": True},
            "$and": [
                {"$or": [{"violation_count": {"$lt": warning_limit}}, {"violation_count": {"$exists": False}}]},
                {"$or": [{cooldown_field: {"$lt": cooldown_before}}, {cooldown_field: {"$exists": False}}]},
            ],
        },
        {"$inc": {"violation_count": 1}, "$set": {"last_violation_at": now, cooldown_field: now}},
        return_document=ReturnDocument.AFTER,
    )
    if not session:
        session = database.exam_sessions.find_one(session_filter) or {}
        count = int(session.get("violation_count", 0))
        if count >= warning_limit or session.get("suspended"):
            database.exam_sessions.update_one(session_filter, {"$set": {"suspended": True, "suspended_at": session.get("suspended_at") or now}})
            return JsonResponse({"ok": True, "violation_count": count, "threshold": warning_limit, "suspended": True})
        last_alert_at = as_utc_datetime(session.get(cooldown_field))
        if last_alert_at and last_alert_at > cooldown_before:
            return JsonResponse({"ok": True, "duplicate": True, "violation_count": count, "threshold": warning_limit, "suspended": False})
        return JsonResponse({"error": "The examination session is no longer active."}, status=409)
    count = int(session.get("violation_count", 0))
    suspended = count >= warning_limit
    if suspended:
        database.exam_sessions.update_one(session_filter, {"$set": {"suspended": True, "suspended_at": now}})
    alert = {"id": new_id("alt"), "student_id": user["id"], "exam_id": exam_id, "kind": kind, "message": PROCTOR_ALERT_MESSAGES[kind], "violation_number": count, "created_at": now}
    database.alerts.insert_one(alert)
    return JsonResponse({"ok": True, "violation_count": count, "threshold": warning_limit, "suspended": suspended}, status=201)


@api
@require_http_methods(["POST"])
def resume_proctor_session(request, exam_id, student_id):
    database = get_db()
    user, error = require_staff(request, database)
    if error:
        return error
    warning_limit = get_workspace_settings(database)["proctor_violation_limit"]
    session_filter = {"exam_id": exam_id, "student_id": student_id}
    session = database.exam_sessions.find_one(session_filter)
    if not session:
        return JsonResponse({"error": "Examination session not found."}, status=404)
    if not session.get("suspended") and int(session.get("violation_count", 0)) < warning_limit:
        return JsonResponse({"error": "This examination session is not suspended."}, status=409)
    if database.submissions.find_one({"exam_id": exam_id, "student_id": student_id}):
        return JsonResponse({"error": "This examination already has a submitted result."}, status=409)
    now = datetime.now(timezone.utc)
    exam = database.exams.find_one({"id": exam_id})
    started_at = as_utc_datetime(session.get("started_at"))
    if not exam or exam.get("status") == "completed":
        return JsonResponse({"error": "This examination is closed or unavailable."}, status=404)
    if not started_at or not session_started_after_start(session, exam):
        return JsonResponse({"error": "The examination session has an invalid start time."}, status=409)
    if not valid_existing_attempt(session, exam):
        return JsonResponse({"error": "This attempt did not begin within the scheduled examination window and cannot be re-enabled."}, status=410)
    resumed_fields = {"suspended": False, "violation_count": 0, "started_at": now, "resumed_at": now}
    if not session.get("scheduled_started_at"):
        resumed_fields["scheduled_started_at"] = started_at
    cooldown_fields = {f"last_proctor_alert_{kind}_at": "" for kind in PROCTOR_ALERT_MESSAGES}
    database.exam_sessions.update_one(session_filter, {"$set": resumed_fields, "$unset": {"suspended_at": "", "last_violation_at": "", **cooldown_fields}})
    record_security_event(database, user["id"], "proctoring_reenabled", student_id, subject_name=(database.users.find_one({"id": student_id}) or {}).get("name"))
    return JsonResponse({"ok": True, "started_at": iso(now), "violation_count": 0})
