import Foundation

public struct AppCatalogItem: Identifiable, Equatable, Codable, Sendable {
    public var id: String { bundleID }
    public let bundleID: String
    public let displayName: String
    public let urlScheme: String?
    public let systemImageName: String

    public init(
        bundleID: String,
        displayName: String,
        urlScheme: String? = nil,
        systemImageName: String = "app.fill"
    ) {
        self.bundleID = bundleID
        self.displayName = displayName
        self.urlScheme = urlScheme
        self.systemImageName = systemImageName
    }
}

public protocol AppCatalogProviding: AnyObject {
    func availableApps() -> [AppCatalogItem]
}

/// Провайдер списка приложений: в приватном окружении читает LSApplicationWorkspace/SBApplicationController,
/// в sandbox-окружении возвращает расширяемый каталог с популярными приложениями и URL-схемами.
public final class DefaultAppCatalogProvider: AppCatalogProviding {
    private let extraItems: [AppCatalogItem]

    public init(extraItems: [AppCatalogItem] = []) {
        self.extraItems = extraItems
    }

    public func availableApps() -> [AppCatalogItem] {
        if let dynamic = loadFromPrivateWorkspace(), !dynamic.isEmpty {
            return (dynamic + extraItems).sorted { $0.displayName.localizedCaseInsensitiveCompare($1.displayName) == .orderedAscending }
        }
        return (Self.defaultItems + extraItems)
    }

    private func loadFromPrivateWorkspace() -> [AppCatalogItem]? {
        guard let workspaceClass = NSClassFromString("LSApplicationWorkspace") as? NSObject.Type else {
            return nil
        }
        let defaultSelector = NSSelectorFromString("defaultWorkspace")
        guard workspaceClass.responds(to: defaultSelector),
              let workspace = workspaceClass.perform(defaultSelector)?.takeUnretainedValue() as? NSObject else {
            return nil
        }
        let allAppsSelector = NSSelectorFromString("allInstalledApplications")
        guard workspace.responds(to: allAppsSelector),
              let proxies = workspace.perform(allAppsSelector)?.takeUnretainedValue() as? [NSObject] else {
            return nil
        }

        let idSel = NSSelectorFromString("applicationIdentifier")
        let nameSel = NSSelectorFromString("localizedName")

        return proxies.compactMap { proxy in
            guard proxy.responds(to: idSel),
                  let bundleID = proxy.perform(idSel)?.takeUnretainedValue() as? String else {
                return nil
            }
            let name: String
            if proxy.responds(to: nameSel),
               let localized = proxy.perform(nameSel)?.takeUnretainedValue() as? String,
               !localized.isEmpty {
                name = localized
            } else {
                name = bundleID
            }
            return AppCatalogItem(bundleID: bundleID, displayName: name)
        }
    }

    public static let defaultItems: [AppCatalogItem] = [
        AppCatalogItem(bundleID: "com.apple.mobilesafari", displayName: "Safari", urlScheme: "https://", systemImageName: "safari"),
        AppCatalogItem(bundleID: "com.apple.mobilenotes", displayName: "Notes", urlScheme: "mobilenotes://", systemImageName: "note.text"),
        AppCatalogItem(bundleID: "com.apple.MobileSMS", displayName: "Messages", urlScheme: "sms://", systemImageName: "message.fill"),
        AppCatalogItem(bundleID: "ph.telegra.Telegraph", displayName: "Telegram", urlScheme: "tg://", systemImageName: "paperplane.fill"),
        AppCatalogItem(bundleID: "com.apple.mobilecal", displayName: "Calendar", urlScheme: "calshow://", systemImageName: "calendar"),
        AppCatalogItem(bundleID: "com.apple.Maps", displayName: "Maps", urlScheme: "maps://", systemImageName: "map.fill"),
        AppCatalogItem(bundleID: "com.apple.mobilemail", displayName: "Mail", urlScheme: "message://", systemImageName: "envelope.fill"),
        AppCatalogItem(bundleID: "com.apple.DocumentsApp", displayName: "Files", urlScheme: "shareddocuments://", systemImageName: "folder.fill")
    ]
}
