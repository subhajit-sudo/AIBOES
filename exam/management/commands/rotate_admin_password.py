from getpass import getpass

from django.contrib.auth.hashers import make_password
from django.core.management.base import BaseCommand, CommandError

from exam.db import get_db
from exam.passwords import password_policy_error


class Command(BaseCommand):
    help = "Set a new password for an existing administrator from the local server terminal."

    def add_arguments(self, parser):
        parser.add_argument("--email", required=True, help="Email address of the administrator to recover")

    def handle(self, *args, **options):
        email = options["email"].strip().lower()
        database = get_db()
        admin = database.users.find_one({"email": email, "role": "admin"})
        if not admin:
            raise CommandError("No administrator account exists with that email address.")

        password = getpass("New administrator password (12 characters and a special character): ")
        confirmation = getpass("Confirm new administrator password: ")
        policy_error = password_policy_error(password, 12)
        if policy_error:
            raise CommandError(policy_error)
        if password != confirmation:
            raise CommandError("The passwords do not match.")

        database.users.update_one(
            {"id": admin["id"], "role": "admin"},
            {
                "$set": {"password": make_password(password), "status": "active"},
                "$inc": {"auth_version": 1},
            },
        )
        self.stdout.write(self.style.SUCCESS(f"Administrator password updated for {email}."))
