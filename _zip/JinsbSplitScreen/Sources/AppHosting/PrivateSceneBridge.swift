import UIKit
import SplitScreenCore

/// Хэндл активной приватной сцены, созданной через runtime-селекторы FrontBoard/SpringBoard.
/// Все ссылки удерживаются как NSObject, без жёсткой линковки к приватным фреймворкам.
public final class PrivateSceneHandle {
    public let bundleID: String
    public let sceneID: String
    public let hostedView: UIView

    private let scene: NSObject
    private let presenter: NSObject
    private let presentationManager: NSObject
    private var isInvalidated = false

    fileprivate init(
        bundleID: String,
        sceneID: String,
        hostedView: UIView,
        scene: NSObject,
        presenter: NSObject,
        presentationManager: NSObject
    ) {
        self.bundleID = bundleID
        self.sceneID = sceneID
        self.hostedView = hostedView
        self.scene = scene
        self.presenter = presenter
        self.presentationManager = presentationManager
    }

    public func updateSettings(frame: CGRect, safeInsets: UIEdgeInsets, isForeground: Bool) {
        guard !isInvalidated else { return }

        // Обновляем frame контейнера представления.
        hostedView.frame = frame
        hostedView.insetsLayoutMarginsFromSafeArea = true

        // Динамически вызываем -[FBScene updateSettingsWithBlock:] если селектор доступен.
        let updateSel = NSSelectorFromString("updateSettingsWithBlock:")
        guard scene.responds(to: updateSel) else { return }

        let block: @convention(block) (NSObject) -> Void = { mutableSettings in
            let setFrameSel = NSSelectorFromString("setFrame:")
            if mutableSettings.responds(to: setFrameSel) {
                mutableSettings.setValue(NSValue(cgRect: CGRect(origin: .zero, size: frame.size)), forKey: "frame")
            }

            let setForegroundSel = NSSelectorFromString("setForeground:")
            if mutableSettings.responds(to: setForegroundSel) {
                mutableSettings.setValue(NSNumber(value: isForeground), forKey: "foreground")
            }

            let setSafeAreaSel = NSSelectorFromString("setSafeAreaInsetsPortrait:")
            if mutableSettings.responds(to: setSafeAreaSel) {
                mutableSettings.setValue(NSValue(uiEdgeInsets: safeInsets), forKey: "safeAreaInsetsPortrait")
            }
        }
        _ = scene.perform(updateSel, with: block)
    }

    public func setForeground(_ isForeground: Bool) {
        updateSettings(frame: hostedView.frame, safeInsets: .zero, isForeground: isForeground)
    }

    public func teardown() {
        guard !isInvalidated else { return }
        isInvalidated = true

        let deactivateSel = NSSelectorFromString("deactivate")
        if presenter.responds(to: deactivateSel) {
            _ = presenter.perform(deactivateSel)
        }

        let invalidateSel = NSSelectorFromString("invalidate")
        if presenter.responds(to: invalidateSel) {
            _ = presenter.perform(invalidateSel)
        }

        if let managerSel = Optional(NSSelectorFromString("invalidate")), presentationManager.responds(to: managerSel) {
            _ = presentationManager.perform(managerSel)
        }

        hostedView.removeFromSuperview()
    }
}

/// Единственный изолированный слой, работающий с приватными классами SpringBoard/FrontBoard.
/// Полностью независим от MilkyWay: использует собственный requesterIdentifier.
public enum PrivateSceneBridge {
    public static let requesterIdentifier = "com.jinsb.splitscreen.host"

    public static var isAvailable: Bool {
        guard let sceneManagerClass = NSClassFromString("FBSceneManager") as? NSObject.Type,
              let appControllerClass = NSClassFromString("SBApplicationController") as? NSObject.Type else {
            return false
        }
        return sceneManagerClass.responds(to: NSSelectorFromString("sharedInstance")) &&
               appControllerClass.responds(to: NSSelectorFromString("sharedInstance"))
    }

    public static var supportsScenePresentation: Bool {
        isAvailable && NSClassFromString("UIScenePresentationManager") != nil
    }

    /// Пытается получить или создать FBScene для bundleID и вернуть PrivateSceneHandle.
    /// На любом отсутствующем селекторе безопасно возвращает nil → срабатывает FallbackHostInstance.
    public static func makeSceneHandle(for bundleID: String, slot: SlotPosition) -> PrivateSceneHandle? {
        guard isAvailable else { return nil }

        guard let appControllerClass = NSClassFromString("SBApplicationController") as? NSObject.Type,
              let appController = appControllerClass.perform(NSSelectorFromString("sharedInstance"))?.takeUnretainedValue() as? NSObject else {
            return nil
        }

        let appSelector = NSSelectorFromString("applicationWithBundleIdentifier:")
        guard appController.responds(to: appSelector),
              let application = appController.perform(appSelector, with: bundleID)?.takeUnretainedValue() as? NSObject else {
            return nil
        }

        guard let sceneManagerClass = NSClassFromString("FBSceneManager") as? NSObject.Type,
              let sceneManager = sceneManagerClass.perform(NSSelectorFromString("sharedInstance"))?.takeUnretainedValue() as? NSObject else {
            return nil
        }

        let sceneID = "\(requesterIdentifier).\(slot.rawValue).\(bundleID)"
        guard let scene = lookupExistingScene(in: sceneManager, sceneID: sceneID, application: application) else {
            return nil
        }

        // Получаем uiPresentationManager и создаём изолированный presenter с нашим requesterIdentifier.
        let pmSel = NSSelectorFromString("uiPresentationManager")
        guard scene.responds(to: pmSel),
              let presentationManager = scene.perform(pmSel)?.takeUnretainedValue() as? NSObject else {
            return nil
        }

        let createPresenterSel = NSSelectorFromString("createPresenterWithIdentifier:")
        guard presentationManager.responds(to: createPresenterSel),
              let presenter = presentationManager.perform(createPresenterSel, with: sceneID)?.takeUnretainedValue() as? NSObject else {
            return nil
        }

        let activateSel = NSSelectorFromString("activate")
        if presenter.responds(to: activateSel) {
            _ = presenter.perform(activateSel)
        }

        let viewSel = NSSelectorFromString("presentationView")
        guard presenter.responds(to: viewSel),
              let hostedView = presenter.perform(viewSel)?.takeUnretainedValue() as? UIView else {
            if presenter.responds(to: NSSelectorFromString("invalidate")) {
                _ = presenter.perform(NSSelectorFromString("invalidate"))
            }
            return nil
        }

        hostedView.clipsToBounds = true
        return PrivateSceneHandle(
            bundleID: bundleID,
            sceneID: sceneID,
            hostedView: hostedView,
            scene: scene,
            presenter: presenter,
            presentationManager: presentationManager
        )
    }

    private static func lookupExistingScene(in sceneManager: NSObject, sceneID: String, application: NSObject) -> NSObject? {
        // 1. Прямой поиск по нашему sceneID.
        let sceneWithIDSel = NSSelectorFromString("sceneWithIdentifier:")
        if sceneManager.responds(to: sceneWithIDSel),
           let direct = sceneManager.perform(sceneWithIDSel, with: sceneID)?.takeUnretainedValue() as? NSObject {
            return direct
        }

        // 2. Поиск сцены по bundleIdentifier приложения среди уже существующих сцен (не трогая чужие presenter'ы).
        let scenesSel = NSSelectorFromString("scenes")
        guard sceneManager.responds(to: scenesSel),
              let allScenes = sceneManager.perform(scenesSel)?.takeUnretainedValue() as? NSSet else {
            return nil
        }

        let idSel = NSSelectorFromString("identifier")
        let bundleID = (application.value(forKey: "bundleIdentifier") as? String) ?? ""
        for item in allScenes {
            guard let scene = item as? NSObject,
                  scene.responds(to: idSel),
                  let identifier = scene.perform(idSel)?.takeUnretainedValue() as? String else {
                continue
            }
            if identifier == sceneID || (!bundleID.isEmpty && identifier.contains(bundleID)) {
                return scene
            }
        }
        return nil
    }

    public static func diagnostics() -> [String: String] {
        [
            "requester": requesterIdentifier,
            "fbSceneManagerPresent": String(NSClassFromString("FBSceneManager") != nil),
            "sbApplicationControllerPresent": String(NSClassFromString("SBApplicationController") != nil),
            "uiScenePresentationManagerPresent": String(NSClassFromString("UIScenePresentationManager") != nil)
        ]
    }
}
