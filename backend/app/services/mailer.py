import asyncio
import logging
import smtplib
from dataclasses import dataclass
from email.message import EmailMessage

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings

log = logging.getLogger("app.mail")


@dataclass
class OutgoingEmail:
    to: str
    subject: str
    body: str


def send_email(message: OutgoingEmail) -> None:
    """Синхронная отправка через SMTP (в разработке — Mailpit). Тесты подменяют эту функцию."""
    settings = get_settings()
    if not settings.smtp_enabled:
        log.info("smtp disabled, email skipped", extra={"subject": message.subject})
        return
    msg = EmailMessage()
    msg["From"] = settings.smtp_from
    msg["To"] = message.to
    msg["Subject"] = message.subject
    msg.set_content(message.body)
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=5) as smtp:
        smtp.send_message(msg)


def queue_email(session: AsyncSession, to: str | None, subject: str, body: str) -> None:
    """Письмо уходит только после успешного коммита транзакции (см. commit())."""
    if not to:
        return
    session.info.setdefault("emails", []).append(OutgoingEmail(to=to, subject=subject, body=body))


async def deliver_queued(session: AsyncSession) -> None:
    emails: list[OutgoingEmail] = session.info.pop("emails", [])
    for message in emails:
        try:
            await asyncio.to_thread(send_email, message)
        except Exception:  # ошибка почты не откатывает заявку — только пишем в лог (без адреса: это ПД)
            log.exception("email delivery failed", extra={"subject": message.subject})


async def commit(session: AsyncSession) -> None:
    """Зафиксировать транзакцию и затем отправить письма, накопленные за неё."""
    await session.commit()
    await deliver_queued(session)
