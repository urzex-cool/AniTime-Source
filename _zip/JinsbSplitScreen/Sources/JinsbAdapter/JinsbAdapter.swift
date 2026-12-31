import UIKit
import SplitScreenCore
import AppHosting
import SplitScreenUI

public struct JinsbFeatureConfig: Codable, Sendable {
    public var isEnabled: Bool
    public var defaultTopBundleID: String
    public var defaultBottomBundleID: String

    public init(
        isEnabled: Bool = false,
        defaultTopBundleID: String = "com.apple.mobilesafari",
        defaultBottomBundleID: String = "com.apple.mobilenotes"
    ) {
        self.isEnabled = isEnabled
        self.defaultTopBundleID = defaultTopBundleID
        self.defaultBottomBundleID = defaultBottomBundleID
    }
}

public final class JinsbAdapter {
    public static let shared = JinsbAdapter()
    public static let featureFlagKey = "splitScreen.enabled"

    public private(set) var config: JinsbFeatureConfig
    public let sessionManager: SplitSessionManager
    public let hostProvider: AppHostProviding

    private var activeContainer: SplitContainer?

    public init(
        config: JinsbFeatureConfig = JinsbFeatureConfig(),
        sessionManager: SplitSessionManager = SplitSessionManager(),
        hostProvider: AppHostProviding = AppHostProvider()
    ) {
        self.config = config
        self.sessionManager = sessionManager
        self.hostProvider = hostProvider
    }

    /// Проверяет, присутствует ли MilkyWay в runtime, исключительно для диагностики конфликтов.
    public var isMilkyWayDetectedInRuntime: Bool {
        NSClassFromString("MWWindowScene") != nil || NSClassFromString("MWApplicationSceneManager") != nil
    }

    public func setEnabled(_ enabled: Bool) {
        config.isEnabled = enabled
        UserDefaults.standard.set(enabled, forKey: Self.featureFlagKey)
        if !enabled {
            detach()
        }
    }

    public func makeSplitContainer() -> SplitContainer? {
        guard config.isEnabled else { return nil }
        if sessionManager.topSlot.bundleID == nil {
            sessionManager.assignApp(bundleID: config.defaultTopBundleID, displayName: "Safari", to: .top)
        }
        if sessionManager.bottomSlot.bundleID == nil {
            sessionManager.assignApp(bundleID: config.defaultBottomBundleID, displayName: "Notes", to: .bottom)
        }
        let container = SplitContainer(sessionManager: sessionManager, hostProvider: hostProvider)
        activeContainer = container
        return container
    }

    public func diagnostics() -> [String: String] {
        var info = PrivateSceneBridge.diagnostics()
        info["featureFlagEnabled"] = String(config.isEnabled)
        info["milkyWayDetected"] = String(isMilkyWayDetectedInRuntime)
        info["privateHostAvailable"] = String(hostProvider.isPrivateSceneHostAvailable)
        return info
    }

    public func detach() {
        hostProvider.release(slot: .top)
        hostProvider.release(slot: .bottom)
        activeContainer = nil
    }
}
