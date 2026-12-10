# Дорожный Контроль

Учебный прототип геосервиса для Костромы: жители сообщают о ямах, гололёде и снежных заносах через чат-бот на сайте, менеджер проверяет заявки и назначает исполнителя, исполнитель закрывает работу фотоотчётом, а проверенные заявки видны на публичной карте.

Три части в одном веб-приложении:

- **Портал для жителей**: карта работ, «Мои заявки», статус по номеру, «Как это работает», политика ПД. Адаптив от 360 px.
- **Чат-бот на сайте** (сценарный, без ИИ): категория → фото → место → комментарий → номер заявки, затем сообщения о смене статуса.
- **АРМ**: менеджер (реестр, карточка, проверка, назначение, карта, закрепление улиц, отчёты), исполнитель (мобильный экран), администратор (плюс пользователи, справочники, настройки).

## Запуск одной командой

Нужен Docker с Compose v2.

```bash
docker compose up --build
```

После старта:

| Что | Адрес |
|---|---|
| Портал и АРМ | http://localhost:8080 |
| Описание API (OpenAPI) | http://localhost:8080/api/docs |
| Письма-уведомления (Mailpit) | http://localhost:8025 |

При первом запуске бэкенд применяет миграции и заливает демо-данные (только если база пустая). Значения по умолчанию подходят для локального запуска; чтобы поменять их, скопируйте `.env.example` в `.env`.

## Запуск без Docker (Windows, одной командой)

Если Docker поставить нельзя, хватит трёх программ:

1. **PostgreSQL 16** — [установщик EDB](https://www.enterprisedb.com/downloads/postgres-postgresql-downloads): компоненты «PostgreSQL Server» и «Command Line Tools», порт 5432, запомните пароль пользователя `postgres`. Stack Builder в конце можно закрыть.
2. **Python 3.12 или 3.13** — [python.org](https://www.python.org/downloads/), при установке отметьте «Add python.exe to PATH».
3. **Node.js 22 LTS** — [nodejs.org](https://nodejs.org/).

Затем в папке проекта:

```powershell
.\run-local.cmd
```

Можно и двойным щелчком по `run-local.cmd`. При первом запуске скрипт спросит пароль `postgres`, создаст пользователя и базу `dk`, поставит зависимости (несколько минут), применит миграции, зальёт демо-данные, соберёт фронтенд и откроет http://localhost:8000. Следующие запуски занимают секунды. Остановить — `Ctrl+C`.

| Параметр | Что делает |
|---|---|
| `-Port 8080` | другой порт |
| `-ResetDemo` | удалить все заявки и создать демо-данные заново (спросит подтверждение) |
| `-Lan` | доступ с других устройств в сети, например с телефона (геопозиция по http не работает — точку отмечают на карте) |
| `-NoBrowser` | не открывать браузер |
| `-SetupOnly` | только подготовить, не запускать |

Без Docker нет Mailpit, поэтому письма исполнителям не отправляются; уведомления в АРМ и в чат-боте работают. Зависимости Python ставятся в `%LOCALAPPDATA%\dorozhny-kontrol\venv`, фото — в `%LOCALAPPDATA%\dorozhny-kontrol\uploads`.

### Демо-логины

Пароль у всех — `demo12345` (только для демо).

| E-mail | Роль | Куда попадает |
|---|---|---|
| `resident@dk.local` | житель Иван П. | `/cabinet`, чат-бот `/report` |
| `manager@dk.local` | менеджер Ольга С. | `/arm/requests` |
| `executor@dk.local` | исполнитель МУП «Дорсервис» | `/executor` |
| `executor2@dk.local` | исполнитель ООО «СеверДорСтрой» | `/executor` |
| `executor3@dk.local` | исполнитель ООО «Чистый город» | `/executor` |
| `admin@dk.local` | администратор Андрей Н. | `/arm/requests`, `/arm/users`, `/arm/settings` |
| `resident4@dk.local` | житель Елена К., ещё не дала согласие на ПД | чат-бот `/report` начинается с шага согласия |

Демо-заявки повторяют макеты (№ 2026-0071 … 2026-0152) плюс ~40 случайных за последние 30 дней. Даты считаются от момента запуска, поэтому «сегодня, 14:58» и «Ждёт 49 мин» выглядят живо в любой день.

## Команды `make`

| Команда | Что делает |
|---|---|
| `make up` / `make down` | запустить / остановить docker compose |
| `make logs` | логи всех сервисов |
| `make migrate` | `alembic upgrade head` в контейнере бэкенда |
| `make seed` | демо-данные (`python -m app.seed --demo`) |
| `make test` | pytest (бэкенд) и vitest (фронтенд) |
| `make lint` | ruff, mypy, eslint, tsc |
| `make check` | всё, кроме e2e |
| `make e2e` | Playwright в Chromium и Firefox против `http://localhost:8080` |
| `make openapi` | перегенерировать типы API фронтенда из схемы бэкенда |

### Без make (Windows)

```powershell
# бэкенд: зависимости и проверки
cd backend
python -m venv .venv; .venv\Scripts\pip install -r requirements-dev.txt
.venv\Scripts\python -m ruff check .; .venv\Scripts\python -m mypy app
$env:TEST_DATABASE_URL = "postgresql+asyncpg://dk:dk-local-password@localhost:5432/dk_test"
.venv\Scripts\python -m pytest -q

# фронтенд
cd ..\frontend
npm ci; npm run lint; npm run typecheck; npm run test
$env:E2E_BASE_URL = "http://localhost:8080"; npx playwright install chromium firefox; npm run e2e
```

На Windows держите виртуальное окружение по короткому пути: если путь к папке проекта очень длинный, загрузчик DLL не находит зависимости C-расширений (asyncpg, Pillow) внутри `.venv`.

### Локальная разработка без Docker

1. PostgreSQL 16: пользователь `dk` с правом `CREATEDB`, база `dk`.
2. `backend/.env` (см. `.env.example`): `DATABASE_URL`, `UPLOAD_DIR`, `SMTP_ENABLED=false`.
3. `cd backend && alembic upgrade head && python -m app.seed --if-empty --demo && uvicorn app.main:app --port 8000`
4. `cd frontend && npm run dev` — http://localhost:5173, `/api` проксируется на :8000.

Тестам бэкенда нужен настоящий Postgres (`TEST_DATABASE_URL`): база для тестов пересоздаётся в начале прогона. Nominatim и SMTP в тестах подменяются.

## Структура

```
backend/
  app/
    main.py            create_app(), роутеры, обработчики ошибок {"detail", "code"}
    core/              настройки, JWT и argon2, зависимости ролей, лимиты частоты, JSON-логи
    db/, models/       SQLAlchemy 2 (async), модели таблиц из SPEC §4
    schemas/           Pydantic-схемы (из них — OpenAPI и типы фронтенда)
    api/               auth, public, requests, files, notifications, arm, executor, reports, admin
    services/          request_flow.py — статусная машина (единственное место переходов),
                       assignment, notifications, mailer, geo, photos, reports, exports, vehicles (заглушка)
    seed.py            python -m app.seed [--if-empty] [--demo]
  alembic/             миграция со схемой и триггером «журнал только на добавление»
  tests/               pytest на PostgreSQL: переходы, матрица прав, ПД, журнал, номера, отчёты, фото…
frontend/
  src/
    api/               fetch-клиент с refresh-токеном, сгенерированные типы (schema.d.ts), хуки TanStack Query
    components/ui/     Button, StatusBadge, Chip, Tabs, Card, Select, Input, Timeline, PhotoTile, Modal, Toast…
    components/map/    MapView (Leaflet, кластеры), Legend, AddressSearch, LocationPicker, MiniMap
    features/          portal, bot, arm, executor, auth
    lib/               status.ts (подписи и цвета статусов из design/tokens.json), даты, «Ход работ», фото
  e2e/                 Playwright: полный путь, права, статус по номеру, 360 px, Excel, визуальные скриншоты
  Dockerfile, nginx.conf
docs/                  SPEC, требования, устав, decisions.md, api.md, arm-guide.md, test-report.md, screenshots/
design/                макеты (не изменяются)
```

## Документация

- [docs/api.md](docs/api.md) — описание API для заказчика.
- [docs/arm-guide.md](docs/arm-guide.md) — инструкция пользователя АРМ.
- [docs/decisions.md](docs/decisions.md) — принятые решения и отступления.
- [docs/test-report.md](docs/test-report.md) — тесты и соответствие критериям приёмки.
