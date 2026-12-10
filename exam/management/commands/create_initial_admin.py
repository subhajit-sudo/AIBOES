from datetime import datetime, timezone
from getpass import getpass

from django.contrib.auth.hashers import make_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.core.validators import validate_email
from pymongo.errors import DuplicateKeyError

from exam.db import get_db, new_id
from exam.passwords import password_policy_error


class Command(BaseCommand):
    help = "Create the first RERF administrator using credentials entered interactively."

    def handle(self, *args, **options):
        database = get_db()
        if database.users.find_one({"role": "admin"}) or database.users.find_one({"bootstrap_admin": True}):
            raise CommandError("An administrator has already been created. Ask an existing administrator to add another account.")

        name = input("Administrator full name: ").strip()
        email = input("Administrator email address: ").strip().lower()
        if not 2 <= len(name) <= 120:
            raise CommandError("Name must contain between 2 and 120 characters.")
        try:
            validate_email(email)
        except ValidationError as exc:
            raise CommandError("Enter a valid email address.") from exc

        password = getpass("Administrator password (12 characters and a special character): ")
        confirmation = getpass("Confirm administrator password: ")
        policy_error = password_policy_error(password, 12)
        if policy_error:
            raise CommandError(policy_error)
        if password != confirmation:
            raise CommandError("The passwords do not match.")

        admin = {
            "id": new_id("usr"),
            "name": name,
            "email": email,
            "password": make_password(password),
            "role": "admin",
            "status": "active",
            "student_id": None,
            "auth_version": 0,
            "bootstrap_admin": True,
            "created_at": datetime.now(timezone.utc),
        }
        try:
            database.users.insert_one(admin)
        except DuplicateKeyError as exc:
            raise CommandError("An account with this email exists, or the initial administrator was created by another process.") from exc

        self.stdout.write(self.style.SUCCESS(f"Administrator account created for {email}."))
