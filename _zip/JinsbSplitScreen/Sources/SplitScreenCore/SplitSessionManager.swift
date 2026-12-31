import Foundation

public enum SplitSessionChange: Equatable, Sendable {
    case layoutUpdated(ratio: Double)
    case slotReplaced(position: SlotPosition, bundleID: String?)
    case slotsSwapped
    case slotCollapsed(position: SlotPosition)
    case slotExpanded(position: SlotPosition)
    case activeSlotChanged(position: SlotPosition)
    case stateUpdated(position: SlotPosition, state: SlotLifecycleState)
    case restored
}

public protocol SplitSessionObserver: AnyObject {
    func splitSessionDidChange(_ change: SplitSessionChange, manager: SplitSessionManager)
}

public final class SplitSessionManager {
    public static let minRatio: Double = 0.22
    public static let maxRatio: Double = 0.78
    public static let snapPoints: [Double] = [0.30, 0.50, 0.70]
    public static let snapTolerance: Double = 0.045

    public private(set) var topSlot: WindowSlot
    public private(set) var bottomSlot: WindowSlot
    public private(set) var splitRatio: Double

    private let restoration: StateRestoring
    private var observers: [WeakObserver] = []

    public init(restoration: StateRestoring = StateRestoration()) {
        self.restoration = restoration
        if let saved = restoration.load() {
            self.topSlot = saved.topSlot
            self.bottomSlot = saved.bottomSlot
            self.splitRatio = Self.clamp(saved.splitRatio)
        } else {
            self.topSlot = WindowSlot(position: .top, ratioShare: 0.5, isActive: true)
            self.bottomSlot = WindowSlot(position: .bottom, ratioShare: 0.5, isActive: false)
            self.splitRatio = 0.5
        }
        syncRatioShares()
    }

    public func addObserver(_ observer: SplitSessionObserver) {
        pruneObservers()
        guard !observers.contains(where: { $0.value === observer }) else { return }
        observers.append(WeakObserver(value: observer))
    }

    public func slot(at position: SlotPosition) -> WindowSlot {
        position == .top ? topSlot : bottomSlot
    }

    /// Заменяет приложение только в указанном слоте, не сбрасывая второй.
    public func assignApp(bundleID: String, displayName: String, to position: SlotPosition) {
        updateSlot(position) { slot in
            slot.bundleID = bundleID
            slot.displayName = displayName
            slot.lifecycleState = .loading
            slot.isCollapsed = false
            slot.lastErrorDescription = nil
            slot.lastActiveAt = Date()
        }
        setActiveSlot(position)
        persist()
        notify(.slotReplaced(position: position, bundleID: bundleID))
    }

    public func updateLifecycle(_ state: SlotLifecycleState, for position: SlotPosition, error: String? = nil) {
        updateSlot(position) { slot in
            slot.lifecycleState = state
            slot.lastErrorDescription = error
            if state == .active {
                slot.lastActiveAt = Date()
            }
        }
        persist()
        notify(.stateUpdated(position: position, state: state))
    }

    public func swapSlots(invertRatio: Bool = false) {
        let oldTop = topSlot
        let oldBottom = bottomSlot

        topSlot = WindowSlot(
            position: .top,
            bundleID: oldBottom.bundleID,
            displayName: oldBottom.displayName,
            lifecycleState: oldBottom.lifecycleState,
            ratioShare: invertRatio ? oldBottom.ratioShare : oldTop.ratioShare,
            isActive: oldBottom.isActive,
            isCollapsed: oldBottom.isCollapsed,
            lastActiveAt: oldBottom.lastActiveAt,
            lastErrorDescription: oldBottom.lastErrorDescription
        )

        bottomSlot = WindowSlot(
            position: .bottom,
            bundleID: oldTop.bundleID,
            displayName: oldTop.displayName,
            lifecycleState: oldTop.lifecycleState,
            ratioShare: invertRatio ? oldTop.ratioShare : oldBottom.ratioShare,
            isActive: oldTop.isActive,
            isCollapsed: oldTop.isCollapsed,
            lastActiveAt: oldTop.lastActiveAt,
            lastErrorDescription: oldTop.lastErrorDescription
        )

        if invertRatio {
            splitRatio = Self.clamp(1.0 - splitRatio)
        }
        syncRatioShares()
        persist()
        notify(.slotsSwapped)
    }

    public func setSplitRatio(_ rawRatio: Double, snap: Bool) {
        let clamped = Self.clamp(rawRatio)
        splitRatio = snap ? Self.snapped(clamped) : clamped
        if topSlot.isCollapsed || bottomSlot.isCollapsed {
            topSlot.isCollapsed = false
            bottomSlot.isCollapsed = false
        }
        syncRatioShares()
        persist()
        notify(.layoutUpdated(ratio: splitRatio))
    }

    public func collapse(_ position: SlotPosition) {
        updateSlot(position) {
            $0.isCollapsed = true
            $0.isActive = false
            if $0.bundleID != nil { $0.lifecycleState = .suspended }
        }
        updateSlot(position.opposite) {
            $0.isCollapsed = false
            $0.isActive = true
        }
        syncRatioShares()
        persist()
        notify(.slotCollapsed(position: position))
    }

    public func expand(_ position: SlotPosition) {
        updateSlot(position) {
            $0.isCollapsed = false
        }
        updateSlot(position.opposite) {
            $0.isCollapsed = false
        }
        syncRatioShares()
        persist()
        notify(.slotExpanded(position: position))
    }

    public func setActiveSlot(_ position: SlotPosition) {
        topSlot.isActive = (position == .top)
        bottomSlot.isActive = (position == .bottom)
        updateSlot(position) { $0.lastActiveAt = Date() }
        persist()
        notify(.activeSlotChanged(position: position))
    }

    public func restoreFromDiskIfAvailable() {
        guard let saved = restoration.load() else { return }
        topSlot = saved.topSlot
        bottomSlot = saved.bottomSlot
        splitRatio = Self.clamp(saved.splitRatio)
        syncRatioShares()
        notify(.restored)
    }

    public static func clamp(_ value: Double) -> Double {
        Swift.min(maxRatio, Swift.max(minRatio, value))
    }

    public static func snapped(_ value: Double) -> Double {
        for point in snapPoints where abs(value - point) <= snapTolerance {
            return point
        }
        return value
    }

    private func updateSlot(_ position: SlotPosition, mutate: (inout WindowSlot) -> Void) {
        if position == .top {
            mutate(&topSlot)
        } else {
            mutate(&bottomSlot)
        }
    }

    private func syncRatioShares() {
        if topSlot.isCollapsed {
            topSlot.ratioShare = 0.0
            bottomSlot.ratioShare = 1.0
        } else if bottomSlot.isCollapsed {
            topSlot.ratioShare = 1.0
            bottomSlot.ratioShare = 0.0
        } else {
            topSlot.ratioShare = splitRatio
            bottomSlot.ratioShare = 1.0 - splitRatio
        }
    }

    private func persist() {
        restoration.save(
            SplitSessionSnapshot(
                topSlot: topSlot,
                bottomSlot: bottomSlot,
                splitRatio: splitRatio
            )
        )
    }

    private func notify(_ change: SplitSessionChange) {
        pruneObservers()
        for entry in observers {
            entry.value?.splitSessionDidChange(change, manager: self)
        }
    }

    private func pruneObservers() {
        observers.removeAll { $0.value == nil }
    }

    private final class WeakObserver {
        weak var value: SplitSessionObserver?
        init(value: SplitSessionObserver) { self.value = value }
    }
}
