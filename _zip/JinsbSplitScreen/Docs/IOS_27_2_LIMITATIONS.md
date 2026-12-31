# Ограничения iOS 27.2 и fallback-решения

1. **Изоляция процессов**: публичные API UIKit (`UIWindowScene`, `UISceneSession`) управляют только сценами текущего процесса. Для встраивания сторонних приложений нужен runtime-доступ к FrontBoard/SpringBoard в контексте инъекции Jinsb. При недоступности используется `FallbackHostInstance` с кнопкой открытия приложения.
2. **Нестабильность приватных селекторов**: сигнатуры `FBSceneManager`, `SBApplicationController` и `UIScenePresentationManager` могут отличаться между сборками iOS 27.0–27.2. Все вызовы проверяются через `responds(to:)` без жёсткой линковки.
3. **Каталог приложений**: в sandbox-окружении `LSApplicationWorkspace` недоступен; `DefaultAppCatalogProvider` автоматически откатывается к расширяемому списку системных/популярных приложений с URL-схемами.
4. **Память (Jetsam)**: при `didReceiveMemoryWarning` выгружается неактивный слот с сохранением `bundleID` и состояния в `StateRestoration`.
5. **Схема JSON для разных форков Jinsb**: перед публикацией проверьте имена полей в `repo.json` / `stable.json` под ваш клиент Jinsb.
