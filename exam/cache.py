import logging
from datetime import datetime, timezone
from threading import Lock

from django.core.cache.backends.base import DEFAULT_TIMEOUT, BaseCache
from django.core.cache.backends.redis import RedisCache
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from redis.exceptions import RedisError

from .db import client

logger = logging.getLogger(__name__)


class RedisMongoFailoverCache(BaseCache):
    """Use Redis when available and fall back to the shared MongoDB cache."""

    def __init__(self, location, params):
        super().__init__(params)
        self._redis = RedisCache(location, params)
        self._mongo = MongoCache("rate_limits", params)
        self._using_mongo = False

    def _call(self, method, *args, **kwargs):
        if self._using_mongo:
            return getattr(self._mongo, method)(*args, **kwargs)
        try:
            return getattr(self._redis, method)(*args, **kwargs)
        except (RedisError, OSError) as error:
            self._using_mongo = True
            logger.warning("Redis rate-limit cache is unavailable; using MongoDB fallback: %s", error)
            return getattr(self._mongo, method)(*args, **kwargs)

    def add(self, key, value, timeout=DEFAULT_TIMEOUT, version=None):
        return self._call("add", key, value, timeout=timeout, version=version)

    def get(self, key, default=None, version=None):
        return self._call("get", key, default=default, version=version)

    def set(self, key, value, timeout=DEFAULT_TIMEOUT, version=None):
        return self._call("set", key, value, timeout=timeout, version=version)

    def touch(self, key, timeout=DEFAULT_TIMEOUT, version=None):
        return self._call("touch", key, timeout=timeout, version=version)

    def delete(self, key, version=None):
        return self._call("delete", key, version=version)

    def clear(self):
        return self._call("clear")

    def incr(self, key, delta=1, version=None):
        return self._call("incr", key, delta=delta, version=version)


class MongoCache(BaseCache):
    """Shared MongoDB-backed cache for cross-worker rate limiting when Redis is not configured."""

    _index_lock = Lock()
    _indexes_ready = set()

    def __init__(self, location, params):
        super().__init__(params)
        self._collection_name = (location or "rate_limits").strip() or "rate_limits"

    def _collection(self):
        from django.conf import settings

        db_name = settings.MONGO_IDENTITY_DB_NAME
        collection = client()[db_name][self._collection_name]
        cache_id = (db_name, self._collection_name)
        if cache_id not in self._indexes_ready:
            with self._index_lock:
                if cache_id not in self._indexes_ready:
                    collection.create_index("key", unique=True)
                    collection.create_index("expires_at", expireAfterSeconds=0)
                    self._indexes_ready.add(cache_id)
        return collection

    def _expiry_datetime(self, timeout):
        expiry_ts = self.get_backend_timeout(timeout)
        if expiry_ts is None:
            return None
        return datetime.fromtimestamp(expiry_ts, tz=timezone.utc)

    @staticmethod
    def _unexpired_filter(now):
        return {"$or": [{"expires_at": {"$gt": now}}, {"expires_at": None}]}

    def add(self, key, value, timeout=DEFAULT_TIMEOUT, version=None):
        cache_key = self.make_and_validate_key(key, version=version)
        now = datetime.now(timezone.utc)
        expires_at = self._expiry_datetime(timeout)
        if expires_at is not None and expires_at <= now:
            return False

        collection = self._collection()
        replaced = collection.update_one(
            {"key": cache_key, "expires_at": {"$lte": now}},
            {"$set": {"value": value, "expires_at": expires_at}},
        )
        if replaced.matched_count:
            return True

        try:
            collection.insert_one({"key": cache_key, "value": value, "expires_at": expires_at})
            return True
        except DuplicateKeyError:
            retry = collection.update_one(
                {"key": cache_key, "expires_at": {"$lte": now}},
                {"$set": {"value": value, "expires_at": expires_at}},
            )
            return bool(retry.matched_count)

    def get(self, key, default=None, version=None):
        cache_key = self.make_and_validate_key(key, version=version)
        now = datetime.now(timezone.utc)
        doc = self._collection().find_one(
            {"key": cache_key, **self._unexpired_filter(now)},
            {"_id": 0, "value": 1},
        )
        return doc["value"] if doc and "value" in doc else default

    def set(self, key, value, timeout=DEFAULT_TIMEOUT, version=None):
        cache_key = self.make_and_validate_key(key, version=version)
        now = datetime.now(timezone.utc)
        expires_at = self._expiry_datetime(timeout)
        collection = self._collection()
        if expires_at is not None and expires_at <= now:
            collection.delete_one({"key": cache_key})
            return
        collection.update_one(
            {"key": cache_key},
            {"$set": {"key": cache_key, "value": value, "expires_at": expires_at}},
            upsert=True,
        )

    def incr(self, key, delta=1, version=None):
        cache_key = self.make_and_validate_key(key, version=version)
        now = datetime.now(timezone.utc)
        doc = self._collection().find_one_and_update(
            {"key": cache_key, **self._unexpired_filter(now)},
            {"$inc": {"value": delta}},
            return_document=ReturnDocument.AFTER,
            projection={"_id": 0, "value": 1},
        )
        if doc is None:
            raise ValueError(f"Key '{key}' not found")
        return doc["value"]

    def touch(self, key, timeout=DEFAULT_TIMEOUT, version=None):
        cache_key = self.make_and_validate_key(key, version=version)
        now = datetime.now(timezone.utc)
        expires_at = self._expiry_datetime(timeout)
        collection = self._collection()
        if expires_at is not None and expires_at <= now:
            return bool(collection.delete_one({"key": cache_key, **self._unexpired_filter(now)}).deleted_count)
        result = collection.update_one(
            {"key": cache_key, **self._unexpired_filter(now)},
            {"$set": {"expires_at": expires_at}},
        )
        return bool(result.matched_count)

    def delete(self, key, version=None):
        cache_key = self.make_and_validate_key(key, version=version)
        return bool(self._collection().delete_one({"key": cache_key}).deleted_count)

    def has_key(self, key, version=None):
        return self.get(key, self._missing_key, version=version) is not self._missing_key

    def clear(self):
        self._collection().delete_many({})
