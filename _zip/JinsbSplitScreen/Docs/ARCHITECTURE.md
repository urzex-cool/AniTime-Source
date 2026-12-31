# Архитектура JinsbSplitScreen

## Слои и зависимости
- `SplitScreenCore` — чистая бизнес-логика без UIKit: `WindowSlot`, `StateRestoration`, `SplitSessionManager`.
- `AppHosting` — контракт хостинга `AppHostProvider`, каталог приложений `AppCatalogProvider` и изолированный `PrivateSceneBridge`.
- `SplitScreenUI` — `SplitContainer`, `DividerView`, `KeyboardCoordinator`, `AppPickerSheet`.
- `JinsbAdapter` — точка интеграции с Jinsb, feature flag `splitScreen.enabled` и диагностика окружения.

## UX-состояния
- `50/50`: симметричный старт.
- `30/70` и `70/30`: drag с магнитным snap и границами `[0.22, 0.78]`.
- `collapsed`: скрытие одного окна с разворотом второго на `100%` и плашкой восстановления.
- `keyboard-open`: резервирование высоты под клавиатуру и защита области ввода нижнего окна (минимум `180 pt`).
- `app picker`: замена только целевого слота с поиском и защитой от перекрытия строк.
- `swap`: обмен уже смонтированных контейнеров без перезапуска приложений.

## Безопасность и изоляция
Все обращения к приватным классам (`FBSceneManager`, `SBApplicationController`, `UIScenePresentationManager`, `LSApplicationWorkspace`) сосредоточены в `Sources/AppHosting/PrivateSceneBridge.swift` и `AppCatalogProvider.swift` с динамической проверкой `responds(to:)`.
