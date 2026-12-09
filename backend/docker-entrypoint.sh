#!/bin/sh
set -e

echo "Применяю миграции..."
alembic upgrade head

if [ "${SEED_ON_START:-false}" = "true" ]; then
  echo "Демо-данные (только если база пустая)..."
  python -m app.seed --if-empty --demo
fi

exec "$@"
