import UIKit
import SplitScreenCore

public struct AppHostDescriptor: Equatable {
    public let bundleID: String
    public let displayName: String
    public let slot: SlotPosition

    public init(bundleID: String, displayName: String, slot: SlotPosition) {
        self.bundleID = bundleID
        self.displayName = displayName
        self.slot = slot
    }
}

public protocol AppHostedInstance: AnyObject {
    var bundleID: String { get }
    var view: UIView { get }
    var isUsingFallback: Bool { get }
    func updateFrame(_ frame: CGRect, safeInsets: UIEdgeInsets, isForeground: Bool)
    func suspend()
    func resume()
    func teardown()
}

public protocol AppHostProviding: AnyObject {
    var isPrivateSceneHostAvailable: Bool { get }
    func host(for descriptor: AppHostDescriptor) -> AppHostedInstance
    func swapHostedInstances(topID: String?, bottomID: String?)
    func release(slot: SlotPosition)
    func releaseInactiveUnderMemoryPressure(activeSlot: SlotPosition)
}

public final class FallbackHostInstance: AppHostedInstance {
    public let bundleID: String
    public let view: UIView
    public let isUsingFallback: Bool = true

    private let titleLabel = UILabel()
    private let subtitleLabel = UILabel()
    private let openButton = UIButton(type: .system)
    private let onOpenExternally: (String) -> Void

    public init(descriptor: AppHostDescriptor, onOpenExternally: @escaping (String) -> Void) {
        self.bundleID = descriptor.bundleID
        self.onOpenExternally = onOpenExternally
        self.view = UIView()

        view.backgroundColor = .secondarySystemBackground
        titleLabel.text = descriptor.displayName
        titleLabel.font = .preferredFont(forTextStyle: .headline)
        titleLabel.textAlignment = .center

        subtitleLabel.text = "Fallback-контейнер (\(descriptor.bundleID))\nПриватный scene-host недоступен в этом окружении"
        subtitleLabel.font = .preferredFont(forTextStyle: .footnote)
        subtitleLabel.textColor = .secondaryLabel
        subtitleLabel.numberOfLines = 0
        subtitleLabel.textAlignment = .center

        var config = UIButton.Configuration.filled()
        config.title = "Открыть приложение"
        config.cornerStyle = .capsule
        openButton.configuration = config
        openButton.addTarget(self, action: #selector(handleOpen), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [titleLabel, subtitleLabel, openButton])
        stack.axis = .vertical
        stack.spacing = 12
        stack.alignment = .center
        stack.translatesAutoresizingMaskIntoConstraints = false

        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -20)
        ])
    }

    @objc private func handleOpen() {
        onOpenExternally(bundleID)
    }

    public func updateFrame(_ frame: CGRect, safeInsets: UIEdgeInsets, isForeground: Bool) {
        view.frame = frame
        view.directionalLayoutMargins = NSDirectionalEdgeInsets(
            top: safeInsets.top,
            leading: safeInsets.left,
            bottom: safeInsets.bottom,
            trailing: safeInsets.right
        )
    }

    public func suspend() { view.alpha = 0.92 }
    public func resume() { view.alpha = 1.0 }
    public func teardown() { view.removeFromSuperview() }
}

public final class PrivateHostedInstance: AppHostedInstance {
    public let bundleID: String
    public var view: UIView { handle.hostedView }
    public let isUsingFallback: Bool = false

    private let handle: PrivateSceneHandle

    public init(handle: PrivateSceneHandle) {
        self.bundleID = handle.bundleID
        self.handle = handle
    }

    public func updateFrame(_ frame: CGRect, safeInsets: UIEdgeInsets, isForeground: Bool) {
        handle.updateSettings(frame: frame, safeInsets: safeInsets, isForeground: isForeground)
        handle.hostedView.alpha = isForeground ? 1.0 : 0.96
    }

    public func suspend() {
        handle.setForeground(false)
    }

    public func resume() {
        handle.setForeground(true)
    }

    public func teardown() {
        handle.teardown()
    }
}

public final class AppHostProvider: AppHostProviding {
    private var cache: [SlotPosition: AppHostedInstance] = [:]
    private let openExternalHandler: (String) -> Void

    public var isPrivateSceneHostAvailable: Bool {
        PrivateSceneBridge.isAvailable
    }

    public init(openExternalHandler: @escaping (String) -> Void = { bundleID in
        if let item = DefaultAppCatalogProvider.defaultItems.first(where: { $0.bundleID == bundleID }),
           let scheme = item.urlScheme,
           let url = URL(string: scheme),
           UIApplication.shared.canOpenURL(url) {
            UIApplication.shared.open(url)
        }
    }) {
        self.openExternalHandler = openExternalHandler
    }

    public func host(for descriptor: AppHostDescriptor) -> AppHostedInstance {
        if let existing = cache[descriptor.slot], existing.bundleID == descriptor.bundleID {
            return existing
        }
        release(slot: descriptor.slot)

        let instance: AppHostedInstance
        if let handle = PrivateSceneBridge.makeSceneHandle(for: descriptor.bundleID, slot: descriptor.slot) {
            instance = PrivateHostedInstance(handle: handle)
        } else {
            instance = FallbackHostInstance(descriptor: descriptor, onOpenExternally: openExternalHandler)
        }

        cache[descriptor.slot] = instance
        return instance
    }

    public func swapHostedInstances(topID: String?, bottomID: String?) {
        let topInstance = cache[.top]
        let bottomInstance = cache[.bottom]
        cache[.top] = bottomInstance
        cache[.bottom] = topInstance
    }

    public func release(slot: SlotPosition) {
        cache[slot]?.teardown()
        cache[slot] = nil
    }

    public func releaseInactiveUnderMemoryPressure(activeSlot: SlotPosition) {
        let inactive = activeSlot.opposite
        cache[inactive]?.suspend()
        cache[inactive]?.teardown()
        cache[inactive] = nil
    }
}
