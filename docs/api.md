# API «Дорожный Контроль»

Описание для заказчика: роли, основные сценарии и примеры запросов. Полная машиночитаемая схема (OpenAPI 3) — `/api/docs` на запущенном стенде, файл схемы — `/api/openapi.json`.

## Общие правила

- Базовый адрес: `http://localhost:8080/api` (в Docker) или `http://localhost:8000/api` (бэкенд напрямую).
- Формат — JSON, кодировка UTF-8. Создание заявки и загрузка фото — `multipart/form-data`.
- Время — ISO 8601 в UTC (`2026-11-28T06:12:00Z`). Интерфейс показывает его по Москве.
- Ошибки всегда в одном формате, текст — по-русски:

```json
{ "detail": "Сначала приложите фото «После»", "code": "after_photo_required" }
```

| HTTP | Когда | Примеры `code` |
|---|---|---|
| 401 | нет входа или токен истёк | `unauthorized`, `invalid_credentials` |
| 403 | не хватает прав | `forbidden`, `password_change_required`, `user_inactive` |
| 404 | не найдено (в том числе чужая заявка) | `not_found` |
| 409 | недопустимый переход статуса и конфликты | `invalid_transition`, `after_photo_required`, `same_contractor`, `email_taken` |
| 422 | ошибка в данных | `validation_error`, `photo_required`, `consent_required`, `unsupported_image`, `file_too_large` |
| 429 | превышен лимит | `rate_limited`, `daily_limit` |

- Списки: `{"items": [...], "total": N}`, постраничные — с `page` и `page_size`.

## Роли и аутентификация

| Роль | Что доступно |
|---|---|
| Гость | публичная карта, «Работы рядом», статус по номеру, поиск адреса |
| Житель | создание заявок (бот), свои заявки, фото и история, уведомления |
| Исполнитель | заявки своей организации: взять в работу, фото «После», выполнить, отказаться |
| Менеджер | реестр, карточка, проверка, назначение, карта всех заявок, закрепление улиц, отчёты |
| Администратор | всё, что менеджер, плюс пользователи, роли, категории, настройки, организации |

Права проверяются на сервере в каждом эндпоинте.

**Вход.** `POST /auth/login` возвращает `access_token` (JWT на 15 минут, передаётся в заголовке `Authorization: Bearer …`) и ставит httpOnly-cookie `dk_refresh` (30 дней, путь `/api/auth`). `POST /auth/refresh` выдаёт новую пару: старый refresh-токен при этом перестаёт действовать. `POST /auth/logout` отзывает refresh-токен. Не больше 5 попыток входа в минуту на пару IP + e-mail.

```bash
curl -s -c cookies.txt -H "Content-Type: application/json" \
  -d '{"email":"manager@dk.local","password":"demo12345"}' \
  http://localhost:8080/api/auth/login
# {"access_token":"eyJ…","token_type":"bearer","expires_in":900,"user":{"role":"manager",…}}

curl -s -b cookies.txt -c cookies.txt -X POST http://localhost:8080/api/auth/refresh
```

Сотрудников создаёт администратор с временным паролем. Пока пароль не сменён (`POST /auth/change-password`), ролевые эндпоинты отвечают `403 password_change_required`.

## Статусы заявки

| Код | Подпись | Переходы |
|---|---|---|
| `NEW` | Новая (до проверки — «Ждёт проверки», после — «Принята») | verify, reject, assign |
| `ASSIGNED` | Назначена | start, decline, reassign, reject |
| `IN_PROGRESS` | В работе | complete (нужно фото «После»), decline, reassign |
| `DONE` | Выполнена | конечный |
| `REJECTED` | Отклонена | конечный |

Недопустимый переход — `409 invalid_transition`. Каждый переход пишется в журнал `request_events`, который нельзя изменить или удалить (защищён триггером в БД), и создаёт уведомления.

## Сценарий 1. Житель подаёт заявку

```bash
# Регистрация (согласие на обработку ПД обязательно)
curl -s -c cookies.txt -H "Content-Type: application/json" -d '{
  "email":"ivan@example.ru","password":"secret-123","full_name":"Иван","phone":"+7 900 000-00-41","pd_consent":true
}' http://localhost:8080/api/auth/register

# Категории
curl -s http://localhost:8080/api/public/categories
# [{"id":"…","code":"pothole","name":"Ямы","short_name":"Яма","sla_hours":72,…}, …]

# Адрес по координатам (Nominatim через прокси, при недоступности — офлайн по справочнику улиц)
curl -s "http://localhost:8080/api/geo/reverse?lat=57.774&lon=40.9399"
# {"label":"проспект Мира, 12","in_city":true,"source":"nominatim",…}

# Создание заявки: 1–5 фото (JPEG, PNG, WebP, до 10 МБ), координаты и согласие обязательны
curl -s -H "Authorization: Bearer $TOKEN" \
  -F category_id=… -F lat=57.774 -F lon=40.9399 -F "address=проспект Мира, 12" \
  -F "address_note=у остановки «Площадь Мира»" -F "comment=Скользко" \
  -F location_source=gps -F pd_consent=true -F photos=@photo.jpg \
  http://localhost:8080/api/requests
# 201 {"number":"2026-0147","status":"NEW"}
```

Фото проверяется по содержимому. EXIF удаляется, длинная сторона ужимается до 2560 px, делается миниатюра 480 px. Не больше 10 заявок от одного жителя в сутки (`429 daily_limit`, значение меняется в настройках).

```bash
curl -s -H "Authorization: Bearer $TOKEN" "http://localhost:8080/api/requests/my?status=in_progress"
curl -s -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/requests/my/2026-0147
curl -s -H "Authorization: Bearer $TOKEN" "http://localhost:8080/api/notifications?since=2026-11-28T06:00:00Z"
```

Фильтр `status` в «Мои заявки»: `new`, `in_progress` (= Назначена + В работе), `done`, `rejected`. Ответ содержит счётчики для вкладок. Чужая заявка — 404.

## Сценарий 2. Менеджер проверяет и назначает

```bash
curl -s -H "Authorization: Bearer $TOKEN" \
  "http://localhost:8080/api/arm/requests?status=new&period=today&page_size=50"
# {"items":[{"number":"2026-0152","waiting_label":"12 мин","waiting_overdue":false,
#   "suggested_contractor":{"name":"МУП «Дорсервис»"},…}], "counts":{"all":8,"new":3,…,"unverified":3,"unseen":1}}

curl -s -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/arm/requests/2026-0151
# всё о заявке: журнал events, предложенный исполнитель и его загрузка, житель с маской телефона

curl -s -X POST -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/arm/requests/2026-0151/verify
curl -s -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"contractor_id":"…"}' http://localhost:8080/api/arm/requests/2026-0151/assign
curl -s -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"reason":"duplicate","comment":"Повтор заявки 2026-0119"}' http://localhost:8080/api/arm/requests/2026-0150/reject
```

- Фильтры реестра: `status` (`new|assigned|in_progress|done|rejected`), `category_id`, `contractor_id`, `period=today|7d|30d|custom` с `from`/`to`, `number`, `verified`, `unseen=true` (исполнитель не открыл заявку дольше заданного времени), `sort`, `page`, `page_size`.
- `GET /arm/requests/export.xlsx` — то же с выгрузкой в Excel.
- Если для улицы и категории закрепление стоит с `auto_assign`, после `verify` заявка сразу назначается исполнителю (событие `auto_assigned`, актор — система).
- `assign` для назначенной заявки — переназначение: прежний исполнитель перестаёт её видеть, отметки «открыта» и «в работе» сбрасываются.
- `POST /arm/requests/{n}/reveal-phone` возвращает телефон жителя и пишет событие `pii_viewed`.
- `PATCH /arm/requests/{n}` — изменить `category_id` или `title`.
- Справочники: `GET /arm/contractors` (с загрузкой), `GET /arm/streets`, `GET/POST/PATCH/DELETE /arm/street-assignments`.

## Сценарий 3. Исполнитель выполняет работу

```bash
curl -s -H "Authorization: Bearer $TOKEN" "http://localhost:8080/api/executor/requests?tab=assigned"
curl -s -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/executor/requests/2026-0151   # отметка «открыта»
curl -s -X POST -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/executor/requests/2026-0151/start
curl -s -H "Authorization: Bearer $TOKEN" -F kind=after -F photo=@after.jpg \
  http://localhost:8080/api/executor/requests/2026-0151/photos
curl -s -X POST -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/executor/requests/2026-0151/complete
# без фото «После»: 409 {"detail":"Сначала приложите фото «После»","code":"after_photo_required"}
curl -s -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"comment":"Нет техники"}' http://localhost:8080/api/executor/requests/2026-0151/decline
```

Заявки чужой организации для исполнителя не существуют (404). При назначении исполнители организации получают уведомление в АРМ, а организация и её исполнители — письмо (в разработке письма видны в Mailpit).

## Сценарий 4. Публичные данные

```bash
curl -s "http://localhost:8080/api/public/map/requests?bbox=40.85,57.74,41.0,57.80&categories=ice,snow"
curl -s "http://localhost:8080/api/public/requests/nearby?lat=57.7677&lon=40.9264&limit=10"
curl -s http://localhost:8080/api/public/requests/2026-0147/status
# {"number":"2026-0147","category":"Гололёд","status":"IN_PROGRESS","status_label":"В работе",…}
```

Уборочная техника жителям не показывается. Менеджеру и администратору её отдаёт `GET /api/arm/vehicles`: бортовой номер, тип, организация, состояние и координаты от ГЛОНАСС (сейчас эмулятор). Если `VEHICLES_ENABLED=false`, ответ `{"enabled": false, "items": []}`.

На публичной карте — только проверенные и не отклонённые заявки; выполненные видны 7 дней (настройка `done_visible_days`). `bbox` — `west,south,east,north`. В публичных ответах нет персональных данных: ни имени, ни телефона, ни e-mail, ни фото, ни комментария. Статус по номеру ограничен 30 запросами в минуту с одного IP.

## Отчёты

```bash
curl -s -H "Authorization: Bearer $TOKEN" "http://localhost:8080/api/reports/summary?from=2026-11-01&to=2026-11-30"
curl -s -H "Authorization: Bearer $TOKEN" -o report.xlsx "http://localhost:8080/api/reports/export.xlsx?from=2026-11-01&to=2026-11-30"
curl -s -H "Authorization: Bearer $TOKEN" -o report.pdf  "http://localhost:8080/api/reports/export.pdf?from=2026-11-01&to=2026-11-30"
```

Заявка попадает в период по дате поступления. Время назначения — от поступления до первого назначения. Время исполнения — от поступления до закрытия. «Просрочена» — исполнение дольше норматива категории (`sla_hours`). В Excel 4 листа: «Сводка», «По категориям», «По исполнителям», «Заявки». PDF — 1–2 страницы A4.

## Администрирование

- `GET/POST/PATCH /admin/users` — сотрудники (роль `executor|manager|admin`, организация для исполнителя, временный пароль), деактивация (`is_active=false` завершает сессии), сброс пароля (`reset_password`).
- `GET/POST/PATCH /admin/categories` — справочник категорий: название, подпись для бота, название заявки по умолчанию, норматив в часах. Категории не удаляются, а отключаются.
- `GET/PATCH /admin/settings` — `assign_norm_minutes` (15), `executor_seen_timeout_minutes` (60), `max_requests_per_day` (10), `done_visible_days` (7), `city_bbox`.
- `POST/PATCH /arm/contractors` — организации-исполнители.

API удаления заявок и журнала нет ни для одной роли: данные хранятся бессрочно.

## Служебное

`GET /health` → `{"status":"ok","db":"ok"}`. Проверяет доступность базы, используется в healthcheck docker compose.
