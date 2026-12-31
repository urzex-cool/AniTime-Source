import UIKit

public struct KeyboardFrameState: Equatable {
    public let overlapHeight: CGFloat
    public let animationDuration: TimeInterval
    public let animationCurve: UIView.AnimationOptions

    public static let hidden = KeyboardFrameState(
        overlapHeight: 0,
        animationDuration: 0.25,
        animationCurve: .curveEaseInOut
    )
}

public final class KeyboardCoordinator {
    public var onKeyboardStateChanged: ((KeyboardFrameState) -> Void)?

    private weak var containerView: UIView?
    private var tokens: [NSObjectProtocol] = []

    public init(containerView: UIView) {
        self.containerView = containerView
        startObserving()
    }

    deinit {
        tokens.forEach { NotificationCenter.default.removeObserver($0) }
    }

    private func startObserving() {
        let center = NotificationCenter.default
        tokens.append(
            center.addObserver(forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main) { [weak self] note in
                self?.handle(note: note)
            }
        )
        tokens.append(
            center.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main) { [weak self] note in
                self?.handleHide(note: note)
            }
        )
    }

    private func handle(note: Notification) {
        guard let view = containerView,
              let info = note.userInfo,
              let endFrameScreen = info[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else {
            return
        }
        let endFrameInView = view.convert(endFrameScreen, from: nil)
        let overlap = max(0, view.bounds.maxY - endFrameInView.minY)
        let duration = (info[UIResponder.keyboardAnimationDurationUserInfoKey] as? TimeInterval) ?? 0.25
        let curveRaw = (info[UIResponder.keyboardAnimationCurveUserInfoKey] as? UInt) ?? UIView.AnimationCurve.easeInOut.rawValue

        onKeyboardStateChanged?(
            KeyboardFrameState(
                overlapHeight: overlap,
                animationDuration: duration,
                animationCurve: UIView.AnimationOptions(rawValue: curveRaw << 16)
            )
        )
    }

    private func handleHide(note: Notification) {
        let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? TimeInterval) ?? 0.25
        onKeyboardStateChanged?(
            KeyboardFrameState(
                overlapHeight: 0,
                animationDuration: duration,
                animationCurve: .curveEaseInOut
            )
        )
    }
}
