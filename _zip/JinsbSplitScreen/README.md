# JinsbSplitScreen

Универсальный вертикальный split-screen на два независимых окна для Jinsb (iOS 27.0–27.2) без зависимости от MilkyWay.

## Особенности
- Два независимых окна (верхнее и нижнее) для любых приложений по `bundleID`.
- Замена приложения в одном слоте не сбрасывает второе.
- Разделитель с drag/snap (`30/70`, `50/50`, `70/30`), double-tap сбросом в `50/50` и long-press меню (Swap, Replace Top/Bottom, Collapse Top/Bottom, Reset 50/50).
- Адаптация под клавиатуру: поле ввода в нижнем окне остаётся видимым.
- Изолированный слой `PrivateSceneBridge` с безопасным runtime-fallback, если приватные селекторы недоступны.
- Полная независимость от MilkyWay (своя модель, префиксы и `requesterIdentifier`).

## Способ 1 — Подключение как source в Jinsb
1. Опубликуйте содержимое репозитория (например, на GitHub Pages).
2. Замените `urzex-cool.github.io/AniTime-Source` в `repo.json` и `stable.json` на свой URL.
3. В приложении **Jinsb** откройте `Sources → +` и вставьте URL к `stable.json` (или `repo.json`).
4. Установите пакет `SplitScreen Duo`.
5. Перейдите в `Log` и выполните `Inject`.
6. Включите feature flag `splitScreen.enabled = true`.

## Способ 2 — Подключение как SPM-модуль
1. Добавьте репозиторий в проект через `Package.swift` (`File → Add Package Dependencies…`).
2. Подключите `JinsbAdapter`:
   ```swift
   let adapter = JinsbAdapter.shared
   adapter.setEnabled(true)
   if let splitVC = adapter.makeSplitContainer() {
       present(splitVC, animated: true)
   }
   ```
3. При `isEnabled == false` адаптер возвращает `nil`, освобождает ресурсы и не затрагивает существующие экраны Jinsb.

## Откат и сосуществование с MilkyWay
- Для отключения установите `splitScreen.enabled = false` или удалите источник из `Sources`.
- Для диагностики конфликтов вызовите `JinsbAdapter.shared.diagnostics()`.

## Чек-лист проверки
- Выбор любых двух приложений (Safari + Notes, Messages + Telegram).
- Замена одного окна без сброса второго.
- Drag/snap разделителя, double-tap, long-press меню, swap и collapse.
- Клавиатура в нижнем окне не перекрывает ввод.
- Восстановление состояния после сворачивания и `kill/relaunch`.
- Работа без MilkyWay и отсутствие конфликтов рядом с ним.
