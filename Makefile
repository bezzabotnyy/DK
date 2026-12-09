# Дорожный Контроль — команды разработки.
# Backend-проверки идут в backend/.venv (python -m venv backend/.venv && pip install -r backend/requirements-dev.txt),
# frontend — через npm в frontend/. Тестам бэкенда нужен Postgres: TEST_DATABASE_URL (см. .env.example).

COMPOSE ?= docker compose
PY ?= $(if $(wildcard backend/.venv/bin/python),.venv/bin/python,$(if $(wildcard backend/.venv/Scripts/python.exe),.venv/Scripts/python.exe,python3))

.PHONY: up down logs migrate seed test test-backend test-frontend lint lint-backend lint-frontend e2e check openapi

up:
	$(COMPOSE) up --build -d
	@echo "Портал и АРМ: http://localhost:8080   Mailpit: http://localhost:8025   API: http://localhost:8080/api/docs"

down:
	$(COMPOSE) down

logs:
	$(COMPOSE) logs -f --tail=200

migrate:
	$(COMPOSE) exec backend alembic upgrade head

seed:
	$(COMPOSE) exec backend python -m app.seed --demo

test: test-backend test-frontend

test-backend:
	cd backend && $(PY) -m pytest -q

test-frontend:
	cd frontend && npm run test

lint: lint-backend lint-frontend

lint-backend:
	cd backend && $(PY) -m ruff check . && $(PY) -m ruff format --check . && $(PY) -m mypy app

lint-frontend:
	cd frontend && npm run lint && npm run typecheck

e2e:
	cd frontend && npm run e2e

check: lint test

# Перегенерировать типы API для фронтенда из OpenAPI бэкенда
openapi:
	cd backend && $(PY) -m app.openapi > ../frontend/openapi.json
	cd frontend && npm run gen:api
