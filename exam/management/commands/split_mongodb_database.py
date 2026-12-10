from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from exam.db import ACADEMIC_COLLECTIONS, IDENTITY_COLLECTIONS, client, ensure_indexes


class Command(BaseCommand):
    help = "Copy the current MongoDB collections into separate identity and academic databases."

    def add_arguments(self, parser):
        parser.add_argument(
            "--source-db",
            default=settings.MONGO_DB_NAME,
            help="Existing database to copy from (defaults to MONGO_DB_NAME).",
        )
        parser.add_argument("--identity-db", required=True, help="Destination database for users and authentication.")
        parser.add_argument("--academic-db", required=True, help="Destination database for exams and results.")
        parser.add_argument(
            "--apply",
            action="store_true",
            help="Copy documents. Without this flag, only show collection counts and destination status.",
        )

    def handle(self, *args, **options):
        source_name = options["source_db"].strip()
        identity_name = options["identity_db"].strip()
        academic_name = options["academic_db"].strip()
        if not source_name or not identity_name or not academic_name:
            raise CommandError("Source and destination database names must not be empty.")
        if len({source_name, identity_name, academic_name}) != 3:
            raise CommandError("The source, identity, and academic database names must all be different.")

        mongo = client()
        source = mongo[source_name]
        identity = mongo[identity_name]
        academic = mongo[academic_name]
        expected_source = set(IDENTITY_COLLECTIONS + ACADEMIC_COLLECTIONS + ("rate_limits",))
        source_collections = set(source.list_collection_names())
        unexpected_source = sorted(source_collections - expected_source)
        if unexpected_source:
            raise CommandError(
                "The source contains collections this migration does not know how to place: "
                + ", ".join(unexpected_source)
            )

        self._check_destination_collections(identity, set(IDENTITY_COLLECTIONS), identity_name)
        self._check_destination_collections(academic, set(ACADEMIC_COLLECTIONS), academic_name)
        self._check_existing_documents(source, identity, IDENTITY_COLLECTIONS, identity_name)
        self._check_existing_documents(source, academic, ACADEMIC_COLLECTIONS, academic_name)

        self.stdout.write(f"Source database: {source_name}")
        self._show_counts(source, identity, IDENTITY_COLLECTIONS, "Identity/auth", identity_name)
        self._show_counts(source, academic, ACADEMIC_COLLECTIONS, "Exams/results", academic_name)

        if not options["apply"]:
            self.stdout.write("Preview only; no documents or indexes were changed. Add --apply to copy.")
            return

        self.stdout.write(self.style.WARNING(
            "Copying documents. Keep application writes paused until the copy is verified and the new database names are configured."
        ))
        self._copy_group(source, identity, IDENTITY_COLLECTIONS)
        self._copy_group(source, academic, ACADEMIC_COLLECTIONS)
        self._verify_group(source, identity, IDENTITY_COLLECTIONS, identity_name)
        self._verify_group(source, academic, ACADEMIC_COLLECTIONS, academic_name)
        ensure_indexes(identity, academic)
        self.stdout.write(self.style.SUCCESS(
            "Copy verified and destination indexes created. The source database was left unchanged."
        ))

    def _check_destination_collections(self, destination, allowed, database_name):
        unexpected = sorted(set(destination.list_collection_names()) - allowed)
        if unexpected:
            raise CommandError(
                f"Destination {database_name!r} contains unrelated collections: " + ", ".join(unexpected)
            )

    def _check_existing_documents(self, source, destination, collection_names, database_name):
        for name in collection_names:
            source_collection = source[name]
            target_collection = destination[name]
            for existing in target_collection.find({}, batch_size=500):
                original = source_collection.find_one({"_id": existing["_id"]})
                if original is None or original != existing:
                    raise CommandError(
                        f"Destination {database_name}.{name} has a document that is missing or differs in the source. "
                        "No new documents were copied in this invocation."
                    )

    def _show_counts(self, source, destination, collection_names, label, database_name):
        self.stdout.write(f"{label} → {database_name}")
        for name in collection_names:
            source_count = source[name].count_documents({})
            target_count = destination[name].count_documents({})
            self.stdout.write(f"  {name}: source={source_count}, destination={target_count}")

    def _copy_group(self, source, destination, collection_names):
        for name in collection_names:
            original = source[name]
            target = destination[name]
            pending = []
            for document in original.find({}, batch_size=500):
                current = target.find_one({"_id": document["_id"]}, {"_id": 1})
                if current is None:
                    pending.append(document)
                if len(pending) >= 500:
                    target.insert_many(pending, ordered=True)
                    pending.clear()
            if pending:
                target.insert_many(pending, ordered=True)

    def _verify_group(self, source, destination, collection_names, database_name):
        for name in collection_names:
            original = source[name]
            target = destination[name]
            source_count = original.count_documents({})
            target_count = target.count_documents({})
            if source_count != target_count:
                raise CommandError(
                    f"Verification failed for {database_name}.{name}: source has {source_count} documents, "
                    f"destination has {target_count}. Keep writes paused and rerun the command after reviewing the destination."
                )
            for document in target.find({}, batch_size=500):
                source_document = original.find_one({"_id": document["_id"]})
                if source_document is None or source_document != document:
                    raise CommandError(
                        f"Verification failed for {database_name}.{name}: a destination document differs from the source."
                    )
