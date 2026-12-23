# Схема → SQL

Учебное приложение: пользователь задаёт аналитический вопрос, LLM придумывает небольшую схему PostgreSQL, программа строит ER-диаграмму Mermaid, показывает read-only SQL, объяснение и допущения.

**Основная версия:** JavaScript (Vite) + Netlify Function.  
**Дополнительная версия:** Python-прототип на Flask в `python/`.

> Приложение не подключается к реальной БД и не выполняет SQL. Схема всегда учебная и создаётся под вопрос.

# Что реализовано

До генерации доступны поле вопроса, примеры, селектор модели и ползунок температуры. После нажатия «Сгенерировать» появляются:

- ER-диаграмма через открытый [Mermaid Ink](https://mermaid.ink/) без API-ключа;
- резервная локальная отрисовка Mermaid при недоступности Mermaid Ink;
- структура таблиц, PK/FK и типы полей;
- один PostgreSQL-запрос `SELECT` или `WITH ... SELECT`;
- краткое объяснение и отдельные допущения;
- Mermaid-код, ссылка на Mermaid Live Editor и копирование SQL.

Поддерживаются OpenAI и OpenAI-совместимый API Yandex Cloud. Модели и адреса настраиваются в `config.json`; секретов там нет.

### Архитектура

```mermaid
sequenceDiagram
    participant U as Пользователь
    participant B as HTML/JavaScript
    participant F as Netlify Function
    participant L as LLM API
    participant M as Mermaid Ink
    U->>B: Вопрос, модель, температура
    B->>F: POST /api/generate
    F->>L: Системный промпт + вопрос как данные
    L-->>F: JSON: таблицы, связи, SQL, пояснение
    F->>F: Проверка PK/FK, read-only SQL и ссылок на поля
    F->>F: Детерминированный Mermaid-код
    F-->>B: JSON результата + URL диаграммы
    B->>M: GET SVG (без ключа)
    alt Mermaid Ink доступен
        M-->>B: SVG
    else Сервис недоступен
        B->>B: Локальный Mermaid SVG
    end
    B-->>U: ER, структура, SQL, объяснение, допущения
```

API-ключ нужен только выбранному LLM-провайдеру. Ключ хранится в `.env` локально или в переменных окружения Netlify и читается исключительно серверной функцией.

## Структура проекта

```text
app/
├── index.html                  # HTML-интерфейс
├── config.json                 # Публичные настройки, без секретов
├── netlify.toml                # Build, Functions и headers
├── vite.config.js              # Vite + локальный /api/generate
├── src/
│   ├── main.js                 # Состояние UI, fetch, резервный рендер
│   └── style.css               # Адаптивный интерфейс
├── server/
│   ├── generate.js             # Общий серверный сценарий
│   └── demo.js                 # Явно помеченный локальный пример
├── shared/
│   ├── prompts.js              # Системный промпт и JSON Schema
│   ├── validation.js           # Вход, схема, SQL, ошибки
│   ├── mermaid.js              # ER-код и pako URL
│   └── config.js
├── netlify/functions/generate.js
├── python/
│   ├── app.py                  # Flask UI + API
│   ├── core.py                 # Python-версия сценария
│   ├── templates/index.html
│   ├── requirements.txt
│   └── test_core.py
└── tests/                      # Node и Playwright-тесты
```

## Запуск JavaScript-версии в VS Code / Cursor

Требуется Node.js 22 или новее.

```bash
npm ci
Copy-Item .env.example .env   # Windows PowerShell
# macOS/Linux: cp .env.example .env
```

Заполните в `.env` ключи одного провайдера:

```dotenv
OPENAI_API_KEY=...
# Или для Yandex Cloud:
YANDEX_API_KEY=...
YANDEX_FOLDER_ID=...
DEMO_MODE=false
```

Запуск:

```bash
npm run dev
```

Vite покажет локальный адрес. Тот же обработчик `/api/generate` используется локально и в Netlify Function, поэтому второй сервер не нужен.

### Проверка UI без LLM и расходов

В `.env` временно установите `DEMO_MODE=true`. Интерфейс покажет фиксированный пример с пометкой **«Демо без LLM»**. Это не имитация реального вызова: production-деплой должен работать с `DEMO_MODE=false`.

Production-сборка:

```bash
npm run build
npm run preview
```

## Запуск Python-прототипа

Требуется Python 3.11 или новее. `.env` общий с JS-версией и находится в корне проекта.

```bash
cd python
python -m venv .venv
.venv\Scripts\activate        # Windows
# source .venv/bin/activate   # macOS/Linux
pip install -r requirements.txt
python app.py
```

## Улучшения промптов и логики

| Было в базовом подходе | Что изменено |
|---|---|
| Три отдельных вызова: схема → SQL → объяснение | Один согласованный JSON; второй вызов только для исправления ошибки |
| LLM свободно пишет Mermaid | LLM возвращает таблицы и связи; Mermaid строит программа |
| Только инструкция «верни JSON» | Strict JSON Schema для поддерживаемых OpenAI-моделей и проверенной YandexGPT Lite, локальная проверка для всех |
| Проверка только первого слова SQL | Запрет комментариев, multi-statement, DDL/DML, `SELECT INTO`, опасных функций |
| SQL может ссылаться на выдуманные поля | Сверка таблиц из `FROM/JOIN` и ссылок `таблица.поле` / `алиас.поле` со схемой, включая таблицы внутри CTE |
| Нет семантической проверки ER | Уникальные идентификаторы, ровно один PK, явный `NONE` для обычных полей, связь PK→FK, отсутствие «висячих» FK |
| Ошибка модели сразу попадает в UI | Одна адресная попытка ремонта с конкретным списком ошибок |
| Пользовательский текст смешан с правилами | Вопрос передаётся отдельным JSON-полем и обозначен как непроверенные данные |
| Нет границ ответа | Требуются 2–5 таблиц, русское объяснение 2–4 предложения и явные допущения |
| Высокая вариативность по умолчанию | Температура 0.1; рекомендация 0–0.3 |

Основной промпт находится в `shared/prompts.js`, Python-вариант — в `python/core.py`. Не переносите API-ключи в промпт или `config.json`.

## Тестирование

```bash
npm test                         # Node: схема, SQL, API, mock LLM, repair
python -m unittest discover -s python -p "test_*.py" -v
npx playwright install chromium  # один раз
npm run test:ui                  # production dist: примеры, модели, mobile, ошибки, диаграмма
npm run build
```

Node-тесты не обращаются к платному LLM.

## Ограничения и безопасность
- SQL-фильтр — учебная защита от очевидных write-операций, а не полноценный SQL-парсер и не основание для выполнения результата на реальной БД.
- Публичный endpoint не имеет аутентификации и устойчивого rate limiting. Для публичной эксплуатации добавьте защиту от злоупотреблений и контроль расходов.
- Вопрос отправляется выбранному LLM-провайдеру. Mermaid-код передаётся Mermaid Ink в URL; не используйте реальные персональные данные и конфиденциальные схемы.
- Mermaid Ink — сторонний открытый сервис, а не официальный Mermaid Chart API. При его сбое включается локальный SVG.
- Наличие `.env.example` не означает, что реальные ключи уже настроены.
