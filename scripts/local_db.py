"""Помощник scripts/run-local.ps1: проверка и подготовка локального PostgreSQL для запуска без Docker.

    python scripts/local_db.py check   — 0: база доступна; 2: нет пользователя dk или пароль не тот;
                                          3: нет базы dk; 4: PostgreSQL не отвечает
    python scripts/local_db.py setup   — создать пользователя dk (CREATEDB) и базу dk от имени postgres
    python scripts/local_db.py reset   — пересоздать базу dk (все заявки удаляются)

Пароли передаются через переменные окружения DK_DB_PASSWORD и DK_SUPERUSER_PASSWORD, а не в командной строке.
"""

import asyncio
import os
import sys

import asyncpg

HOST = os.environ.get("DK_DB_HOST", "localhost")
PORT = int(os.environ.get("DK_DB_PORT", "5432"))
DK_PASSWORD = os.environ.get("DK_DB_PASSWORD", "dk-local-password")


def _quote(value: str) -> str:
    return value.replace("'", "''")


async def check() -> int:
    try:
        conn = await asyncpg.connect(
            host=HOST, port=PORT, user="dk", password=DK_PASSWORD, database="dk", timeout=5
        )
    except (asyncpg.InvalidPasswordError, asyncpg.InvalidAuthorizationSpecificationError):
        return 2
    except asyncpg.InvalidCatalogNameError:
        return 3
    except (OSError, TimeoutError, asyncio.TimeoutError):
        return 4
    await conn.close()
    return 0


async def setup() -> int:
    password = os.environ.get("DK_SUPERUSER_PASSWORD", "")
    try:
        conn = await asyncpg.connect(
            host=HOST, port=PORT, user="postgres", password=password, database="postgres", timeout=5
        )
    except asyncpg.InvalidPasswordError:
        print("Неверный пароль пользователя postgres")
        return 2
    except (OSError, TimeoutError, asyncio.TimeoutError):
        print(f"PostgreSQL не отвечает на {HOST}:{PORT}")
        return 4
    try:
        role_exists = await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = 'dk'")
        verb = "ALTER" if role_exists else "CREATE"
        await conn.execute(f"{verb} ROLE dk WITH LOGIN CREATEDB PASSWORD '{_quote(DK_PASSWORD)}'")
        print("Пользователь dk " + ("обновлён" if role_exists else "создан"))
        if not await conn.fetchval("SELECT 1 FROM pg_database WHERE datname = 'dk'"):
            await conn.execute("CREATE DATABASE dk OWNER dk")
            print("База dk создана")
    finally:
        await conn.close()
    return 0


async def reset() -> int:
    conn = await asyncpg.connect(
        host=HOST, port=PORT, user="dk", password=DK_PASSWORD, database="postgres", timeout=5
    )
    try:
        await conn.execute("DROP DATABASE IF EXISTS dk WITH (FORCE)")
        await conn.execute("CREATE DATABASE dk")
    finally:
        await conn.close()
    print("База dk пересоздана")
    return 0


def main() -> int:
    command = sys.argv[1] if len(sys.argv) > 1 else "check"
    handlers = {"check": check, "setup": setup, "reset": reset}
    if command not in handlers:
        print(f"Неизвестная команда: {command}")
        return 1
    return asyncio.run(handlers[command]())


if __name__ == "__main__":
    sys.exit(main())
