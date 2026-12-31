import UIKit
import JinsbAdapter

/// Демо-экран, запускающий два произвольных приложения (по умолчанию Safari + Notes).
final class DemoSplitHostViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let adapter = JinsbAdapter(
            config: JinsbFeatureConfig(
                isEnabled: true,
                defaultTopBundleID: "com.apple.mobilesafari",
                defaultBottomBundleID: "com.apple.mobilenotes"
            )
        )
        guard let splitVC = adapter.makeSplitContainer() else { return }
        addChild(splitVC)
        splitVC.view.frame = view.bounds
        splitVC.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(splitVC.view)
        splitVC.didMove(toParent: self)
    }
}
