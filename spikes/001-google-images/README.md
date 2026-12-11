# Spike 001: Google Images — извлечение ссылок из HTML

## Вопрос (Given/When/Then)

Given скрипт-загрузчик паттерна `yandex_image_downloader.py`,
When запрос `"<место> <промт>"` к Google Images без официального API,
Then из ответа извлекаются прямые URL картинок и скачивается N штук.

Риск: Google требует JS и/или капчу.

## Что пробовали

| Попытка | Результат |
|---|---|
| `urllib` → `google.com/search?tbm=isch` | HTTP 200, но это JS-оболочка: `<noscript>`-метаредирект на `/httpservice/retry/enablejs`, 0 картинок, 0 `AF_initDataCallback` |
| `gbv=1` (классический no-JS режим) | Страница «Update your browser — Your browser is not supported anymore», 0 результатов |
| Реальный Chromium через CDP (`browser_exec`) | Редирект на `google.com/sorry/index` → **reCAPTCHA Enterprise** («unusual traffic», IP 103.85.180.71) |

Все три пути проверены на живых запросах `Swayambhunath Kathmandu`, 2026-12-10.

## Вердикт: INVALIDATED

### Что сработало
- Механика спайка в целом: парсинг `ou`-поля и прямых URL из HTML — тот же подход, что у Yandex в рабочем скрипте.

### Что не сработало
- HTML-парсинг Google Images невозможен: страница без JS не содержит данных.
- No-JS режим (`gbv=1`) отключён Google.
- Браузерный путь упирается в reCAPTCHA Enterprise с первого запроса (IP дата-центра). Капчу не обходим — это и против правил Google, и ненадёжно.

### Сюрпризы
- Блокировка приходит не после серии запросов, а сразу с первой попытки.

### Рекомендация для реальной сборки
- **Тестовый этап (Google) — только официальный Google Programmable Search JSON API** (`searchType=image`): нужёт GCP-ключ + Search Engine ID, бесплатно ~100 запросов/сутки, пагинация `start`, прямые `link` + `thumbnailLink`.
- Yandex-адаптер в скрипте уже работает (проверено прогоном 7/7) — остаётся как второй источник.
- Bing — спайк 002 отдельно (HTML-путь может быть жив, в отличие от Google).
- Ожидаемые ограничения API: размер превью ограничен (~100–160px для `thumbnailLink`, полноразмерный `link` — оригинальный URL), лимит 10 картинок на запрос (`num`), квота 100/сутки на бесплатном уровне.
