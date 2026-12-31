import Foundation

public struct SplitSessionSnapshot: Codable, Equatable, Sendable {
    public var schemaVersion: Int
    public var topSlot: WindowSlot
    public var bottomSlot: WindowSlot
    public var splitRatio: Double
    public var updatedAt: Date

    public init(
        schemaVersion: Int = 1,
        topSlot: WindowSlot,
        bottomSlot: WindowSlot,
        splitRatio: Double,
        updatedAt: Date = Date()
    ) {
        self.schemaVersion = schemaVersion
        self.topSlot = topSlot
        self.bottomSlot = bottomSlot
        self.splitRatio = splitRatio
        self.updatedAt = updatedAt
    }
}

public protocol StateRestoring: AnyObject {
    func save(_ snapshot: SplitSessionSnapshot)
    func load() -> SplitSessionSnapshot?
    func clear()
}

public final class StateRestoration: StateRestoring {
    private let defaults: UserDefaults
    private let storageKey: String
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    public init(
        defaults: UserDefaults = .standard,
        storageKey: String = "com.jinsb.splitscreen.session.v1"
    ) {
        self.defaults = defaults
        self.storageKey = storageKey
    }

    public func save(_ snapshot: SplitSessionSnapshot) {
        guard let data = try? encoder.encode(snapshot) else { return }
        defaults.set(data, forKey: storageKey)
    }

    public func load() -> SplitSessionSnapshot? {
        guard let data = defaults.data(forKey: storageKey),
              let snapshot = try? decoder.decode(SplitSessionSnapshot.self, from: data),
              snapshot.schemaVersion == 1 else {
            return nil
        }
        return snapshot
    }

    public func clear() {
        defaults.removeObject(forKey: storageKey)
    }
}
