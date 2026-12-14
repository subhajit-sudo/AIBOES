from functools import lru_cache
import secrets
from types import SimpleNamespace
from uuid import uuid4

from django.conf import settings
from django.contrib.auth.hashers import make_password
from pymongo import MongoClient

IDENTITY_COLLECTIONS = ("users", "auth_sessions", "password_resets", "workspace_settings", "security_events")
ACADEMIC_COLLECTIONS = ("exams", "exam_sessions", "submissions", "alerts")


@lru_cache(maxsize=1)
def client():
    kwargs = {"serverSelectionTimeoutMS": 5000, "connectTimeoutMS": 5000}
    if settings.ON_VERCEL:
        kwargs["maxPoolSize"] = 10
    return MongoClient(settings.MONGO_URI, **kwargs)


@lru_cache(maxsize=1)
def get_db():
    mongo = client()
    identity_db = mongo[settings.MONGO_IDENTITY_DB_NAME]
    academic_db = mongo[settings.MONGO_ACADEMIC_DB_NAME]
    ensure_indexes(identity_db, academic_db)
    revoke_legacy_demo_accounts(identity_db)
    return SimpleNamespace(
        users=identity_db.users,
        auth_sessions=identity_db.auth_sessions,
        password_resets=identity_db.password_resets,
        workspace_settings=identity_db.workspace_settings,
        security_events=identity_db.security_events,
        exams=academic_db.exams,
        exam_sessions=academic_db.exam_sessions,
        submissions=academic_db.submissions,
        alerts=academic_db.alerts,
    )


def ensure_indexes(identity_db, academic_db):
    identity_db.users.create_index("email", unique=True)
    identity_db.auth_sessions.create_index("id", unique=True)
    identity_db.auth_sessions.create_index("expires_at", expireAfterSeconds=0)
    identity_db.security_events.create_index([("created_at", -1)])
    identity_db.security_events.create_index("id", unique=True)
    identity_db.security_events.create_index([("actor_id", 1), ("created_at", -1)])
    identity_db.security_events.create_index([("subject_id", 1), ("created_at", -1)])
    identity_db.password_resets.create_index("token_hash", unique=True)
    identity_db.password_resets.create_index("challenge_hash", unique=True, sparse=True)
    identity_db.password_resets.create_index("expires_at", expireAfterSeconds=0)
    identity_db.users.create_index("bootstrap_admin", unique=True, partialFilterExpression={"bootstrap_admin": True})
    academic_db.exams.create_index("created_at")
    academic_db.submissions.create_index([("student_id", 1), ("submitted_at", -1)])
    academic_db.submissions.create_index([("exam_id", 1), ("student_id", 1)], unique=True)
    academic_db.exam_sessions.create_index([("exam_id", 1), ("student_id", 1)], unique=True)
    academic_db.alerts.create_index([("student_id", 1), ("created_at", -1)])


def revoke_legacy_demo_accounts(identity_db):
    legacy_ids = {"usr-admin-001": "admin", "usr-student-001": "student"}
    for user_id, role in legacy_ids.items():
        query = {"id": user_id, "role": role, "legacy_demo_credentials_revoked": {"$ne": True}}
        if identity_db.users.find_one(query, {"_id": 1}):
            identity_db.users.update_one(query, {
                "$set": {
                    "status": "suspended",
                    "password": make_password(secrets.token_urlsafe(48)),
                    "legacy_demo_credentials_revoked": True,
                },
                "$inc": {"auth_version": 1},
            })


def new_id(prefix):
    return f"{prefix}-{uuid4().hex[:12]}"
