import XCTest
@testable import SplitScreenCore

final class InMemoryRestoration: StateRestoring {
    var snapshot: SplitSessionSnapshot?
    func save(_ snapshot: SplitSessionSnapshot) { self.snapshot = snapshot }
    func load() -> SplitSessionSnapshot? { snapshot }
    func clear() { snapshot = nil }
}

final class SplitSessionManagerTests: XCTestCase {
    func testReplacingTopSlotDoesNotResetBottomSlot() {
        let manager = SplitSessionManager(restoration: InMemoryRestoration())
        manager.assignApp(bundleID: "com.apple.mobilesafari", displayName: "Safari", to: .top)
        manager.assignApp(bundleID: "com.apple.mobilenotes", displayName: "Notes", to: .bottom)
        manager.updateLifecycle(.active, for: .bottom)

        manager.assignApp(bundleID: "com.apple.MobileSMS", displayName: "Messages", to: .top)

        XCTAssertEqual(manager.topSlot.bundleID, "com.apple.MobileSMS")
        XCTAssertEqual(manager.bottomSlot.bundleID, "com.apple.mobilenotes")
        XCTAssertEqual(manager.bottomSlot.lifecycleState, .active)
    }

    func testSwapPreservesBothAppsAndClampsRatio() {
        let manager = SplitSessionManager(restoration: InMemoryRestoration())
        manager.assignApp(bundleID: "com.apple.mobilesafari", displayName: "Safari", to: .top)
        manager.assignApp(bundleID: "com.apple.mobilenotes", displayName: "Notes", to: .bottom)
        manager.setSplitRatio(0.31, snap: true)

        XCTAssertEqual(manager.splitRatio, 0.30, accuracy: 0.001)

        manager.swapSlots(invertRatio: true)
        XCTAssertEqual(manager.topSlot.bundleID, "com.apple.mobilenotes")
        XCTAssertEqual(manager.bottomSlot.bundleID, "com.apple.mobilesafari")
        XCTAssertEqual(manager.splitRatio, 0.70, accuracy: 0.001)
    }

    func testCollapseAndExpandUpdateRatioShares() {
        let manager = SplitSessionManager(restoration: InMemoryRestoration())
        manager.assignApp(bundleID: "a", displayName: "A", to: .top)
        manager.assignApp(bundleID: "b", displayName: "B", to: .bottom)

        manager.collapse(.top)
        XCTAssertTrue(manager.topSlot.isCollapsed)
        XCTAssertEqual(manager.topSlot.ratioShare, 0.0, accuracy: 0.001)
        XCTAssertEqual(manager.bottomSlot.ratioShare, 1.0, accuracy: 0.001)

        manager.expand(.top)
        XCTAssertFalse(manager.topSlot.isCollapsed)
        XCTAssertEqual(manager.topSlot.ratioShare, 0.5, accuracy: 0.001)
    }

    func testRatioClampingBoundaries() {
        let manager = SplitSessionManager(restoration: InMemoryRestoration())
        manager.setSplitRatio(0.05, snap: false)
        XCTAssertEqual(manager.splitRatio, SplitSessionManager.minRatio, accuracy: 0.001)

        manager.setSplitRatio(0.95, snap: false)
        XCTAssertEqual(manager.splitRatio, SplitSessionManager.maxRatio, accuracy: 0.001)
    }

    func testRestorationRoundTrip() {
        let store = InMemoryRestoration()
        let first = SplitSessionManager(restoration: store)
        first.assignApp(bundleID: "com.apple.mobilesafari", displayName: "Safari", to: .top)
        first.assignApp(bundleID: "ph.telegra.Telegraph", displayName: "Telegram", to: .bottom)
        first.setSplitRatio(0.70, snap: true)

        let second = SplitSessionManager(restoration: store)
        XCTAssertEqual(second.topSlot.bundleID, "com.apple.mobilesafari")
        XCTAssertEqual(second.bottomSlot.bundleID, "ph.telegra.Telegraph")
        XCTAssertEqual(second.splitRatio, 0.70, accuracy: 0.001)
    }
}
