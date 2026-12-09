import time
from collections import defaultdict, deque

from app.core.config import get_settings
from app.core.errors import too_many


class SlidingWindowLimiter:
    """Простой лимитер в памяти процесса: не больше `limit` событий за `window` секунд на ключ.

    Для прототипа с одним процессом бэкенда этого достаточно (см. docs/decisions.md).
    """

    def __init__(self, limit: int, window: float):
        self.limit = limit
        self.window = window
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def hit(self, key: str) -> bool:
        now = time.monotonic()
        bucket = self._hits[key]
        while bucket and now - bucket[0] > self.window:
            bucket.popleft()
        if len(bucket) >= self.limit:
            return False
        bucket.append(now)
        return True

    def check(self, key: str, detail: str = "Слишком много запросов, попробуйте позже") -> None:
        if not get_settings().rate_limit_enabled:
            return
        if not self.hit(key):
            raise too_many(detail)

    def ensure_not_blocked(self, key: str, detail: str) -> None:
        """Проверить лимит, не засчитывая попытку (для входа считаются только неудачные)."""
        if not get_settings().rate_limit_enabled:
            return
        now = time.monotonic()
        bucket = self._hits[key]
        while bucket and now - bucket[0] > self.window:
            bucket.popleft()
        if len(bucket) >= self.limit:
            raise too_many(detail)

    def record(self, key: str) -> None:
        self._hits[key].append(time.monotonic())

    def reset(self) -> None:
        self._hits.clear()


login_limiter = SlidingWindowLimiter(limit=5, window=60)
status_limiter = SlidingWindowLimiter(limit=30, window=60)
register_limiter = SlidingWindowLimiter(limit=10, window=3600)


def reset_all() -> None:
    for limiter in (login_limiter, status_limiter, register_limiter):
        limiter.reset()
