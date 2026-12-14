import os
import secrets
import sys
from pathlib import Path
from urllib.parse import urlparse

from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

ON_VERCEL = bool(os.getenv("VERCEL") or os.getenv("VERCEL_ENV") or os.getenv("VERCEL_URL"))
_BUILD_COMMANDS = {"collectstatic", "findstatic", "makemessages", "compilemessages"}
_IS_BUILD_STEP = (
    (len(sys.argv) > 1 and sys.argv[1] in _BUILD_COMMANDS)
    or sys.argv[:1] == ["-c"]
    or "/vercel/build/" in Path(__file__).resolve().as_posix()
)
DEBUG = os.getenv("DEBUG", "False").strip().lower() == "true"
SECRET_KEY = (os.getenv("SECRET_KEY") or os.getenv("DJANGO_SECRET_KEY") or "").strip()
if len(SECRET_KEY) < 32 or SECRET_KEY in {"dev-only-change-this-secret-before-deployment", "replace-with-a-long-random-secret"}:
    if not DEBUG and not _IS_BUILD_STEP:
        raise ImproperlyConfigured(
            "Set a stable, unique SECRET_KEY (or DJANGO_SECRET_KEY) of at least 32 characters in your deployment environment."
        )
    # Vercel imports settings during framework detection/collectstatic. This
    # temporary build key is not persisted; the deployed function still requires
    # the stable secret configured in Vercel.
    SECRET_KEY = secrets.token_urlsafe(64)

vercel_host = os.getenv("VERCEL_URL", "").strip()
if os.getenv("VERCEL_ENV", "").strip().lower() == "production":
    vercel_host = os.getenv("VERCEL_PROJECT_PRODUCTION_URL", "").strip() or vercel_host
PUBLIC_BASE_URL = os.getenv("PUBLIC_BASE_URL", "").strip().rstrip("/") or (f"https://{vercel_host}" if vercel_host else "")

allowed_hosts = [host.strip() for host in os.getenv("ALLOWED_HOSTS", "").split(",") if host.strip()]
allowed_hosts.extend(
    os.getenv(name, "").strip()
    for name in ("VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL")
    if os.getenv(name, "").strip()
)
if PUBLIC_BASE_URL:
    public_hostname = urlparse(PUBLIC_BASE_URL).hostname
    if public_hostname:
        allowed_hosts.append(public_hostname)
if DEBUG or _IS_BUILD_STEP:
    allowed_hosts.extend(["127.0.0.1", "localhost"])
ALLOWED_HOSTS = list(dict.fromkeys(allowed_hosts))
if not DEBUG and not _IS_BUILD_STEP and (not ALLOWED_HOSTS or "*" in ALLOWED_HOSTS):
    raise ImproperlyConfigured("Set ALLOWED_HOSTS or enable Vercel system environment variables before running with DEBUG=False.")

csrf_trusted_origins = [origin.strip().rstrip("/") for origin in os.getenv("CSRF_TRUSTED_ORIGINS", "").split(",") if origin.strip()]
if PUBLIC_BASE_URL.startswith(("http://", "https://")):
    csrf_trusted_origins.append(PUBLIC_BASE_URL)
for host in ALLOWED_HOSTS:
    if host in {"*", "127.0.0.1", "localhost", "::1"}:
        continue
    if host.startswith("."):
        csrf_trusted_origins.append(f"https://*{host}")
    else:
        csrf_trusted_origins.append(f"https://{host}")
CSRF_TRUSTED_ORIGINS = list(dict.fromkeys(csrf_trusted_origins))

INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "exam",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
TEMPLATES = [{
    "BACKEND": "django.template.backends.django.DjangoTemplates",
    "DIRS": [BASE_DIR / "templates"],
    "APP_DIRS": True,
    "OPTIONS": {"context_processors": [
        "django.template.context_processors.request",
        "django.contrib.auth.context_processors.auth",
        "django.contrib.messages.context_processors.messages",
    ]},
}]
WSGI_APPLICATION = "config.wsgi.application"

# Application records live in MongoDB. Django's built-in auth models are not used;
# signed-cookie sessions keep this app independent of a relational database.
DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": BASE_DIR / "local.sqlite3"}}
SESSION_ENGINE = "django.contrib.sessions.backends.signed_cookies"
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_SECURE = not DEBUG
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SECURE = not DEBUG
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
DATA_UPLOAD_MAX_MEMORY_SIZE = 1_048_576
MONGO_URI = (os.getenv("MONGODB_URI") or os.getenv("MONGO_URI") or "mongodb://127.0.0.1:27017").strip()
MONGO_DB_NAME = os.getenv("MONGO_DB_NAME", "aibo_es")
MONGO_IDENTITY_DB_NAME = os.getenv("MONGO_IDENTITY_DB_NAME", "").strip() or MONGO_DB_NAME
MONGO_ACADEMIC_DB_NAME = os.getenv("MONGO_ACADEMIC_DB_NAME", "").strip() or MONGO_DB_NAME
_HAS_REMOTE_MONGO = bool(MONGO_URI) and not MONGO_URI.startswith(("mongodb://127.0.0.1", "mongodb://localhost"))
REDIS_URL = (os.getenv("REDIS_URL") or os.getenv("KV_URL") or "").strip()
if REDIS_URL and _HAS_REMOTE_MONGO:
    CACHES = {
        "default": {
            "BACKEND": "exam.cache.RedisMongoFailoverCache",
            "LOCATION": REDIS_URL,
            "OPTIONS": {"socket_connect_timeout": 5, "socket_timeout": 5},
        }
    }
elif REDIS_URL:
    CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.redis.RedisCache",
            "LOCATION": REDIS_URL,
            "OPTIONS": {"socket_connect_timeout": 5, "socket_timeout": 5},
        }
    }
elif DEBUG or _IS_BUILD_STEP:
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache", "LOCATION": "rerf-local-throttle"}}
elif _HAS_REMOTE_MONGO:
    CACHES = {"default": {"BACKEND": "exam.cache.MongoCache", "LOCATION": "rate_limits"}}
else:
    raise ImproperlyConfigured("Set REDIS_URL (or a remote MONGODB_URI) for shared production rate limiting.")
EMAIL_HOST = os.getenv("EMAIL_HOST", "").strip()
EMAIL_BACKEND = os.getenv("EMAIL_BACKEND", "").strip() or (
    "django.core.mail.backends.console.EmailBackend" if DEBUG and not EMAIL_HOST else "django.core.mail.backends.smtp.EmailBackend"
)
EMAIL_PORT = int(os.getenv("EMAIL_PORT", "587"))
EMAIL_HOST_USER = os.getenv("EMAIL_HOST_USER", "").strip()
EMAIL_HOST_PASSWORD = os.getenv("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = os.getenv("EMAIL_USE_TLS", "true").strip().lower() == "true"
EMAIL_USE_SSL = os.getenv("EMAIL_USE_SSL", "false").strip().lower() == "true"
EMAIL_TIMEOUT = int(os.getenv("EMAIL_TIMEOUT", "10"))
DEFAULT_FROM_EMAIL = os.getenv("DEFAULT_FROM_EMAIL", "").strip() or "RERF Exam Support <no-reply@localhost>"
EMAILJS_SERVICE_ID = os.getenv("EMAILJS_SERVICE_ID", "").strip()
EMAILJS_TEMPLATE_ID = os.getenv("EMAILJS_TEMPLATE_ID", "").strip()
EMAILJS_PUBLIC_KEY = os.getenv("EMAILJS_PUBLIC_KEY", "").strip()
EMAILJS_PRIVATE_KEY = os.getenv("EMAILJS_PRIVATE_KEY", "").strip()
PASSWORD_RESET_TIMEOUT = int(os.getenv("PASSWORD_RESET_TIMEOUT", "600"))
SUPPORT_WHATSAPP_URL = os.getenv("SUPPORT_WHATSAPP_URL", "").strip()
SUPPORT_FACEBOOK_URL = os.getenv("SUPPORT_FACEBOOK_URL", "").strip()
SUPPORT_INSTAGRAM_URL = os.getenv("SUPPORT_INSTAGRAM_URL", "").strip()
LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Kolkata"
USE_I18N = True
USE_TZ = True
STATIC_URL = "/static/"
STATICFILES_DIRS = [BASE_DIR / "static"]
STATIC_ROOT = BASE_DIR / "staticfiles"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
