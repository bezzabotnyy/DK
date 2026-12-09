from datetime import UTC, datetime, timedelta, timezone

# Кострома живёт по московскому времени (UTC+3, без перехода на летнее время с 2014 года).
# Фиксированный сдвиг вместо zoneinfo — не зависит от наличия базы часовых поясов в системе.
MSK = timezone(timedelta(hours=3), "MSK")


def now_utc() -> datetime:
    return datetime.now(UTC)


def to_msk(value: datetime) -> datetime:
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(MSK)


def minutes_between(start: datetime, end: datetime) -> float:
    return (end - start).total_seconds() / 60


def format_wait(minutes: float) -> str:
    """«12 мин», «1 ч 23 мин», «2 д 4 ч» — для колонки «Ждёт»."""
    total = max(0, int(minutes))
    if total < 60:
        return f"{total} мин"
    hours, mins = divmod(total, 60)
    if hours < 24:
        return f"{hours} ч {mins} мин" if mins else f"{hours} ч"
    days, hours = divmod(hours, 24)
    return f"{days} д {hours} ч" if hours else f"{days} д"


def format_duration(minutes: float | None) -> str:
    """Длительность для отчётов: «12 мин», «22 ч», «1 д 3 ч»."""
    if minutes is None:
        return "—"
    total = max(0, round(minutes))
    if total < 60:
        return f"{total} мин"
    hours = round(total / 60)
    if hours < 24:
        return f"{hours} ч"
    days, rem = divmod(hours, 24)
    return f"{days} д {rem} ч" if rem else f"{days} д"


def format_dt(value: datetime | None) -> str:
    if value is None:
        return ""
    return to_msk(value).strftime("%d.%m.%Y %H:%M")
