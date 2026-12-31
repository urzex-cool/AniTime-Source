import UIKit
import SplitScreenCore
import AppHosting

public final class SplitContainer: UIViewController {
    private let sessionManager: SplitSessionManager
    private let hostProvider: AppHostProviding
    private let catalogProvider: AppCatalogProviding

    private let topWrapper = UIView()
    private let bottomWrapper = UIView()
    private let dividerView = DividerView()
    private let restoreCollapsedButton = UIButton(type: .system)

    private var keyboardCoordinator: KeyboardCoordinator?
    private var currentKeyboard = KeyboardFrameState.hidden
    private var pendingRatioForDrag: Double?

    /// Компенсация под плавающие пилюли поиска/баннеров.
    private let compactChromeTopInset: CGFloat = 12
    private let compactChromeBottomInset: CGFloat = 12

    public init(
        sessionManager: SplitSessionManager,
        hostProvider: AppHostProviding,
        catalogProvider: AppCatalogProviding = DefaultAppCatalogProvider()
    ) {
        self.sessionManager = sessionManager
        self.hostProvider = hostProvider
        self.catalogProvider = catalogProvider
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("Use init(sessionManager:hostProvider:catalogProvider:)")
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        configureWrappers()
        configureDivider()
        configureRestoreButton()

        keyboardCoordinator = KeyboardCoordinator(containerView: view)
        keyboardCoordinator?.onKeyboardStateChanged = { [weak self] state in
            self?.currentKeyboard = state
            self?.animateLayout(duration: state.animationDuration, options: state.animationCurve)
        }

        sessionManager.addObserver(self)
        mountSlot(.top)
        mountSlot(.bottom)
        layoutSlots()
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        layoutSlots()
    }

    public override func didReceiveMemoryWarning() {
        super.didReceiveMemoryWarning()
        let active: SlotPosition = sessionManager.topSlot.isActive ? .top : .bottom
        hostProvider.releaseInactiveUnderMemoryPressure(activeSlot: active)
        sessionManager.updateLifecycle(.evictedForMemory, for: active.opposite)
    }

    private func configureWrappers() {
        for wrapper in [topWrapper, bottomWrapper] {
            wrapper.layer.cornerRadius = 28
            wrapper.layer.cornerCurve = .continuous
            wrapper.clipsToBounds = true
            wrapper.backgroundColor = .secondarySystemBackground
            view.addSubview(wrapper)
        }
    }

    private func configureDivider() {
        dividerView.onDragDelta = { [weak self] deltaY, ended in
            guard let self else { return }
            let usableHeight = max(1, self.usableContainerHeight())
            let base = self.pendingRatioForDrag ?? self.sessionManager.splitRatio
            let next = base + Double(deltaY / usableHeight)
            self.pendingRatioForDrag = ended ? nil : SplitSessionManager.clamp(next)
            self.sessionManager.setSplitRatio(ended ? (self.pendingRatioForDrag ?? base) : next, snap: ended)
            if ended {
                self.animateLayout(duration: 0.22, options: .curveEaseOut)
            } else {
                self.layoutSlots()
            }
        }

        dividerView.onDoubleTap = { [weak self] in
            self?.sessionManager.setSplitRatio(0.5, snap: true)
            self?.animateLayout(duration: 0.28, options: .curveEaseInOut)
        }

        dividerView.onMenuAction = { [weak self] action in
            guard let self else { return }
            switch action {
            case .swap:
                self.hostProvider.swapHostedInstances(
                    topID: self.sessionManager.topSlot.bundleID,
                    bottomID: self.sessionManager.bottomSlot.bundleID
                )
                self.sessionManager.swapSlots()
                self.mountSlot(.top)
                self.mountSlot(.bottom)
                self.animateLayout(duration: 0.28, options: .curveEaseInOut)
            case .replace(let slot):
                self.presentAppPicker(for: slot)
            case .collapse(let slot):
                self.sessionManager.collapse(slot)
                self.animateLayout(duration: 0.28, options: .curveEaseInOut)
            case .resetHalf:
                self.sessionManager.setSplitRatio(0.5, snap: true)
                self.animateLayout(duration: 0.28, options: .curveEaseInOut)
            }
        }

        view.addSubview(dividerView)
    }

    private func configureRestoreButton() {
        var config = UIButton.Configuration.filled()
        config.title = "Вернуть второе окно"
        config.cornerStyle = .capsule
        config.image = UIImage(systemName: "rectangle.split.1x2")
        config.imagePadding = 6
        restoreCollapsedButton.configuration = config
        restoreCollapsedButton.isHidden = true
        restoreCollapsedButton.addTarget(self, action: #selector(handleRestoreCollapsed), for: .touchUpInside)
        view.addSubview(restoreCollapsedButton)
    }

    @objc private func handleRestoreCollapsed() {
        sessionManager.expand(.top)
        sessionManager.expand(.bottom)
        animateLayout(duration: 0.28, options: .curveEaseInOut)
    }

    private func mountSlot(_ position: SlotPosition) {
        let wrapper = (position == .top) ? topWrapper : bottomWrapper
        let slot = sessionManager.slot(at: position)
        guard let bundleID = slot.bundleID else {
            wrapper.subviews.forEach { $0.removeFromSuperview() }
            return
        }

        let descriptor = AppHostDescriptor(
            bundleID: bundleID,
            displayName: slot.displayName ?? bundleID,
            slot: position
        )
        let hosted = hostProvider.host(for: descriptor)
        if hosted.view.superview !== wrapper {
            wrapper.subviews.forEach { $0.removeFromSuperview() }
            wrapper.addSubview(hosted.view)
        }
        sessionManager.updateLifecycle(hosted.isUsingFallback ? .fallbackActive : .active, for: position)
    }

    public func presentAppPicker(for slot: SlotPosition) {
        let picker = AppPickerSheet(
            targetSlot: slot,
            apps: catalogProvider.availableApps(),
            occupiedBundleID: sessionManager.slot(at: slot.opposite).bundleID
        ) { [weak self] selected in
            guard let self else { return }
            self.sessionManager.assignApp(bundleID: selected.bundleID, displayName: selected.displayName, to: slot)
            self.mountSlot(slot)
            self.layoutSlots()
        }
        present(UINavigationController(rootViewController: picker), animated: true)
    }

    private func usableContainerHeight() -> CGFloat {
        let safe = view.safeAreaInsets
        let bottomOccupied = max(safe.bottom, currentKeyboard.overlapHeight)
        return max(0, view.bounds.height - safe.top - bottomOccupied - DividerView.visualHeight)
    }

    private func layoutSlots() {
        let safe = view.safeAreaInsets
        let horizontalInset: CGFloat = 6
        let contentWidth = max(0, view.bounds.width - horizontalInset * 2)
        let bottomOccupied = max(safe.bottom, currentKeyboard.overlapHeight)
        let usableHeight = usableContainerHeight()

        let topCollapsed = sessionManager.topSlot.isCollapsed
        let bottomCollapsed = sessionManager.bottomSlot.isCollapsed
        let anyCollapsed = topCollapsed || bottomCollapsed

        restoreCollapsedButton.isHidden = !anyCollapsed
        dividerView.isHidden = anyCollapsed

        if topCollapsed {
            topWrapper.frame = .zero
            topWrapper.alpha = 0
            bottomWrapper.alpha = 1
            bottomWrapper.frame = CGRect(x: horizontalInset, y: safe.top, width: contentWidth, height: usableHeight + DividerView.visualHeight)
        } else if bottomCollapsed {
            bottomWrapper.frame = .zero
            bottomWrapper.alpha = 0
            topWrapper.alpha = 1
            topWrapper.frame = CGRect(x: horizontalInset, y: safe.top, width: contentWidth, height: usableHeight + DividerView.visualHeight)
        } else {
            topWrapper.alpha = 1
            bottomWrapper.alpha = 1

            var topHeight = usableHeight * CGFloat(sessionManager.splitRatio)
            var bottomHeight = usableHeight - topHeight

            // При открытой клавиатуре защищаем область ввода в нижнем окне.
            if currentKeyboard.overlapHeight > 0 {
                let minTopHeight: CGFloat = 140
                let minBottomHeight: CGFloat = 180
                if bottomHeight < minBottomHeight && usableHeight >= minTopHeight + minBottomHeight {
                    bottomHeight = minBottomHeight
                    topHeight = usableHeight - bottomHeight
                }
            }

            topWrapper.frame = CGRect(x: horizontalInset, y: safe.top, width: contentWidth, height: topHeight)
            dividerView.frame = CGRect(x: 0, y: topWrapper.frame.maxY, width: view.bounds.width, height: DividerView.visualHeight)
            bottomWrapper.frame = CGRect(x: horizontalInset, y: dividerView.frame.maxY, width: contentWidth, height: bottomHeight)
        }

        if anyCollapsed {
            let btnSize = CGSize(width: 210, height: 40)
            restoreCollapsedButton.frame = CGRect(
                x: (view.bounds.width - btnSize.width) / 2,
                y: view.bounds.height - bottomOccupied - btnSize.height - 12,
                width: btnSize.width,
                height: btnSize.height
            )
        }

        updateHostedFrames(topCollapsed: topCollapsed, bottomCollapsed: bottomCollapsed)
    }

    private func updateHostedFrames(topCollapsed: Bool, bottomCollapsed: Bool) {
        let insets = UIEdgeInsets(top: compactChromeTopInset, left: 0, bottom: compactChromeBottomInset, right: 0)

        if !topCollapsed, let topID = sessionManager.topSlot.bundleID {
            let topHost = hostProvider.host(for: AppHostDescriptor(bundleID: topID, displayName: sessionManager.topSlot.displayName ?? topID, slot: .top))
            topHost.updateFrame(topWrapper.bounds, safeInsets: insets, isForeground: sessionManager.topSlot.isActive)
        }
        if !bottomCollapsed, let bottomID = sessionManager.bottomSlot.bundleID {
            let bottomHost = hostProvider.host(for: AppHostDescriptor(bundleID: bottomID, displayName: sessionManager.bottomSlot.displayName ?? bottomID, slot: .bottom))
            bottomHost.updateFrame(bottomWrapper.bounds, safeInsets: insets, isForeground: sessionManager.bottomSlot.isActive)
        }
    }

    private func animateLayout(duration: TimeInterval, options: UIView.AnimationOptions) {
        UIView.animate(withDuration: duration, delay: 0, options: options) {
            self.layoutSlots()
        }
    }
}

extension SplitContainer: SplitSessionObserver {
    public func splitSessionDidChange(_ change: SplitSessionChange, manager: SplitSessionManager) {
        if case .restored = change {
            mountSlot(.top)
            mountSlot(.bottom)
            layoutSlots()
        }
    }
}
