import UIKit
import SplitScreenCore

public final class DividerView: UIControl {
    public static let visualHeight: CGFloat = 20
    public static let touchPadding: CGFloat = 10

    public var onDragDelta: ((CGFloat, Bool) -> Void)?
    public var onDoubleTap: (() -> Void)?
    public var onMenuAction: ((DividerMenuAction) -> Void)?

    public enum DividerMenuAction {
        case swap
        case replace(SlotPosition)
        case collapse(SlotPosition)
        case resetHalf
    }

    private let pillView = UIView()
    private let feedback = UIImpactFeedbackGenerator(style: .light)
    private var lastTranslationY: CGFloat = 0

    public override init(frame: CGRect) {
        super.init(frame: frame)
        setup()
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        setup()
    }

    private func setup() {
        backgroundColor = .clear
        accessibilityLabel = "Разделитель окон"
        accessibilityHint = "Потяните для изменения пропорций, дважды нажмите для 50 на 50"

        pillView.backgroundColor = .tertiaryLabel
        pillView.layer.cornerRadius = 2.5
        pillView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(pillView)

        NSLayoutConstraint.activate([
            pillView.centerXAnchor.constraint(equalTo: centerXAnchor),
            pillView.centerYAnchor.constraint(equalTo: centerYAnchor),
            pillView.widthAnchor.constraint(equalToConstant: 44),
            pillView.heightAnchor.constraint(equalToConstant: 5)
        ])

        let pan = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
        addGestureRecognizer(pan)

        let doubleTap = UITapGestureRecognizer(target: self, action: #selector(handleDoubleTap))
        doubleTap.numberOfTapsRequired = 2
        addGestureRecognizer(doubleTap)

        let interaction = UIContextMenuInteraction(delegate: self)
        addInteraction(interaction)
    }

    public override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        let hitBounds = bounds.insetBy(dx: 0, dy: -Self.touchPadding)
        return hitBounds.contains(point)
    }

    @objc private func handlePan(_ gesture: UIPanGestureRecognizer) {
        let translation = gesture.translation(in: superview)
        switch gesture.state {
        case .began:
            lastTranslationY = 0
            feedback.prepare()
            UIView.animate(withDuration: 0.12) {
                self.pillView.transform = CGAffineTransform(scaleX: 1.15, y: 1.2)
            }
        case .changed:
            let delta = translation.y - lastTranslationY
            lastTranslationY = translation.y
            onDragDelta?(delta, false)
        case .ended, .cancelled:
            feedback.impactOccurred()
            onDragDelta?(0, true)
            UIView.animate(withDuration: 0.18) {
                self.pillView.transform = .identity
            }
        default:
            break
        }
    }

    @objc private func handleDoubleTap() {
        feedback.impactOccurred()
        onDoubleTap?()
    }
}

extension DividerView: UIContextMenuInteractionDelegate {
    public func contextMenuInteraction(
        _ interaction: UIContextMenuInteraction,
        configurationForMenuAtLocation location: CGPoint
    ) -> UIContextMenuConfiguration? {
        UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
            guard let self else { return nil }
            return UIMenu(title: "Окна", children: [
                UIAction(title: "Поменять местами", image: UIImage(systemName: "arrow.up.arrow.down")) { _ in
                    self.onMenuAction?(.swap)
                },
                UIAction(title: "Заменить верхнее", image: UIImage(systemName: "rectangle.tophalf.inset.filled")) { _ in
                    self.onMenuAction?(.replace(.top))
                },
                UIAction(title: "Заменить нижнее", image: UIImage(systemName: "rectangle.bottomhalf.inset.filled")) { _ in
                    self.onMenuAction?(.replace(.bottom))
                },
                UIAction(title: "Сбросить 50 / 50", image: UIImage(systemName: "rectangle.split.1x2")) { _ in
                    self.onMenuAction?(.resetHalf)
                },
                UIAction(title: "Свернуть верхнее", image: UIImage(systemName: "chevron.up"), attributes: .destructive) { _ in
                    self.onMenuAction?(.collapse(.top))
                },
                UIAction(title: "Свернуть нижнее", image: UIImage(systemName: "chevron.down"), attributes: .destructive) { _ in
                    self.onMenuAction?(.collapse(.bottom))
                }
            ])
        }
    }
}
