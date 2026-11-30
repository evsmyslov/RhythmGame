# Архитектура Pulsewake

Веб-клиент в `dist/` одновременно служит исходным кодом и содержимым Android-пакета. Обычный статический сервер, GitHub Pages и Android WebView выполняют одни ES-модули. Нативная точка входа — `MainActivity`, веб-точка входа — `index.html` → `app.js`. Сборка сервера независима от обеих.

```mermaid
flowchart TD
  Android[MainActivity / GameAssets] --> UI
  Web[Статический сервер / SW] --> UI[app.js + index.html]
  UI --> Library[library / played-tracks / records]
  Library --> DB[(IndexedDB и localStorage)]
  Library --> API[Worker / D1]
  UI --> Import[provider-import / track-links / audio]
  Import --> Chart[chart-worker / chart-spacing]
  Import --> Media[Worker media / API провайдеров]
  UI --> Game[RhythmGame]
  Game --> State[core/run-state]
  Game --> Timing[timing / core/audio-clock]
  Game --> Stream[stream-level / stream-player / core/stream-clock]
  Stream --> Grid[beat-start / chart-spacing]
  Game --> Field[game-field / stage-effects / lane-sprites / palette]
  Game --> Sound[Web Audio / sound]
  UI --> Export[mp3-export / mp3-worker / lamejs]
  Export --> Picker[Скачивание или Android Mp3Export]
```

| Граница | Ответственность и контракт |
|---|---|
| `app.js`, `library.js`, `played-tracks.js` | Выбор источника и сложности, отмена загрузки, подготовка track, открытие и закрытие игры. История и Blob записываются в одной транзакции IndexedDB. |
| `audio.js`, `chart-worker.js`, `stream-level.js`, `catalog.js` | Три источника нот — анализ доступного PCM, темповая сетка плеера и авторские карты. Игровое время и точки маршрута передаются в секундах. |
| `game.js` | Владеет фазой, транспортом, регистрацией ввода, курсором нот и активным слайдом. За одну попытку создаёт один RunState. Передаёт события попаданий и промахов ядру. Выводит снимок состояния в HUD и записывает результат при завершении. |
| `core/run-state.js` | Владеет счётом, двумя счётчиками комбо, точностью, здоровьем и интервалами пассивного расхода. Получает ноты и сложность при инициализации. Время передаёт вызывающий код. |
| `core/audio-clock.js`, `core/stream-clock.js` | Первый оценивает позицию слышимого локального аудио. Второй классифицирует дискретное показание плеера для кадра и ввода. Калибровка и локальная игра используют один расчёт. |
| `game-field.js`, `stage-effects.js`, `lane-sprites.js`, `palette.js` | Получают время, ноты и состояние активного жеста. Проецируют позиции на Canvas, обновляют эффекты и подсветку. Обратное преобразование координат касания и интерполяция дорожки пока находятся в game-field. |
| `settings.js`, `timing.js`, `i18n.js`, `sound.js` | Настройки, диалог калибровки, RU/EN и воспроизведение звукового отклика. Хранилище принадлежит origin приложения. |
| `MainActivity.java`, `GameAssets.java`, `Mp3Export.java` | Защищённый origin локальных ресурсов, HTTP Range для MP3, системные Back/Pause/Resume, выбор и сохранение документа через origin-bound WebMessagePort. |
| `leaderboard/worker/`, `leaderboard/drizzle/` | Отдельный Worker читает и обновляет top 20 в D1, обслуживает метаданные разрешённых провайдеров. Сборка приложения не требует соединения с D1. |

В бете правила результата и их визуальное представление изменяли одни поля RhythmGame. Теперь рендеринг здоровья читает `run.health`, а события результата обновляют только RunState. Связь DOM, фаз и жестов в RhythmGame ещё существует. Следующее выделение — жизненный цикл попытки и преобразование входных событий во время карты. [Решение о стеке](adr/0001-runtime.md) · [Часы](AUDIO_ENGINE.md)
