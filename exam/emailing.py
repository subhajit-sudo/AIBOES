import json
import urllib.error
import urllib.request

from django.conf import settings
from django.core.mail import send_mail


EMAILJS_SEND_URL = "https://api.emailjs.com/api/v1.0/email/send"
EMAILJS_TIMEOUT_SECONDS = 10
EMAILJS_CONFIG_FIELDS = (
    "EMAILJS_SERVICE_ID",
    "EMAILJS_TEMPLATE_ID",
    "EMAILJS_PUBLIC_KEY",
    "EMAILJS_PRIVATE_KEY",
)


def _send_emailjs_password_reset(recipient, otp, expires_in_minutes):
    missing = [name for name in EMAILJS_CONFIG_FIELDS if not getattr(settings, name, "")]
    if missing:
        raise RuntimeError("EmailJS configuration is incomplete: " + ", ".join(missing))

    payload = {
        "service_id": settings.EMAILJS_SERVICE_ID,
        "template_id": settings.EMAILJS_TEMPLATE_ID,
        "user_id": settings.EMAILJS_PUBLIC_KEY,
        "accessToken": settings.EMAILJS_PRIVATE_KEY,
        "template_params": {
            "to_email": recipient,
            "email": recipient,
            "otp": otp,
            "expiry": expires_in_minutes,
            "expires_in_minutes": expires_in_minutes,
        },
    }
    request = urllib.request.Request(
        EMAILJS_SEND_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=EMAILJS_TIMEOUT_SECONDS) as response:
            if response.status != 200:
                raise RuntimeError(f"EmailJS rejected the password-reset email (HTTP {response.status}).")
    except urllib.error.HTTPError as error:
        # Do not include the response body; provider errors can contain request details.
        raise RuntimeError(f"EmailJS rejected the password-reset email (HTTP {error.code}).") from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise RuntimeError("EmailJS could not be reached to send the password-reset email.") from None


def send_password_reset_email(*, recipient, recipient_name, otp, expires_in_minutes, from_email):
    emailjs_values = [getattr(settings, name, "") for name in EMAILJS_CONFIG_FIELDS]
    if any(emailjs_values):
        _send_emailjs_password_reset(recipient, otp, expires_in_minutes)
        return

    message = (
        f"Hello {recipient_name},\n\n"
        "We received a request to reset your RERF workspace password. Enter this one-time code in the app:\n\n"
        f"{otp}\n\n"
        f"This code expires in {expires_in_minutes} minutes and can be used once. "
        "If you did not request this change, you can ignore this email."
    )
    send_mail(
        "Reset your RERF workspace password",
        message,
        from_email,
        [recipient],
        fail_silently=False,
    )
