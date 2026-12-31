import Foundation

public enum SlotPosition: String, Codable, CaseIterable, Sendable {
    case top
    case bottom

    public var opposite: SlotPosition {
        self == .top ? .bottom : .top
    }
}

public enum SlotLifecycleState: String, Codable, Sendable {
    case empty
    case loading
    case active
    case suspended
    case evictedForMemory
    case fallbackActive
    case failed
}

public struct WindowSlot: Identifiable, Codable, Equatable, Sendable {
    public let position: SlotPosition
    public var id: String { position.rawValue }

    public var bundleID: String?
    public var displayName: String?
    public var lifecycleState: SlotLifecycleState
    /// Доля высоты от общей доступной высоты без DividerView (0.0 ... 1.0).
    public var ratioShare: Double
    public var isActive: Bool
    public var isCollapsed: Bool
    public var lastActiveAt: Date?
    public var lastErrorDescription: String?

    public init(
        position: SlotPosition,
        bundleID: String? = nil,
        displayName: String? = nil,
        lifecycleState: SlotLifecycleState = .empty,
        ratioShare: Double = 0.5,
        isActive: Bool = false,
        isCollapsed: Bool = false,
        lastActiveAt: Date? = nil,
        lastErrorDescription: String? = nil
    ) {
        self.position = position
        self.bundleID = bundleID
        self.displayName = displayName
        self.lifecycleState = lifecycleState
        self.ratioShare = ratioShare
        self.isActive = isActive
        self.isCollapsed = isCollapsed
        self.lastActiveAt = lastActiveAt
        self.lastErrorDescription = lastErrorDescription
    }
}
