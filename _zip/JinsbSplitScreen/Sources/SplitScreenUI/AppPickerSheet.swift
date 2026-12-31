import UIKit
import SplitScreenCore
import AppHosting

public final class AppPickerSheet: UITableViewController, UISearchResultsUpdating {
    private let targetSlot: SlotPosition
    private let allApps: [AppCatalogItem]
    private let occupiedBundleID: String?
    private let onSelect: (AppCatalogItem) -> Void

    private var filteredApps: [AppCatalogItem]
    private let searchController = UISearchController(searchResultsController: nil)

    public init(
        targetSlot: SlotPosition,
        apps: [AppCatalogItem],
        occupiedBundleID: String?,
        onSelect: @escaping (AppCatalogItem) -> Void
    ) {
        self.targetSlot = targetSlot
        self.allApps = apps
        self.filteredApps = apps
        self.occupiedBundleID = occupiedBundleID
        self.onSelect = onSelect
        super.init(style: .insetGrouped)
    }

    required init?(coder: NSCoder) {
        fatalError("Use init(targetSlot:apps:occupiedBundleID:onSelect:)")
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        title = targetSlot == .top ? "Верхнее окно" : "Нижнее окно"
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            systemItem: .close,
            primaryAction: UIAction { [weak self] _ in
                self?.dismiss(animated: true)
            }
        )

        searchController.obscuresBackgroundDuringPresentation = false
        searchController.searchResultsUpdater = self
        searchController.searchBar.placeholder = "Поиск приложения"
        navigationItem.searchController = searchController
        navigationItem.hidesSearchBarWhenScrolling = false
        definesPresentationContext = true

        // Защита от перекрытия нижних строк клавиатурой/индикатором.
        tableView.keyboardDismissMode = .onDrag
        tableView.contentInset = UIEdgeInsets(top: 4, left: 0, bottom: 20, right: 0)
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "AppCell")
    }

    public func updateSearchResults(for searchController: UISearchController) {
        let query = (searchController.searchBar.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if query.isEmpty {
            filteredApps = allApps
        } else {
            filteredApps = allApps.filter {
                $0.displayName.localizedCaseInsensitiveContains(query) ||
                $0.bundleID.localizedCaseInsensitiveContains(query)
            }
        }
        tableView.reloadData()
    }

    public override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        filteredApps.count
    }

    public override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "AppCell", for: indexPath)
        let app = filteredApps[indexPath.row]
        var content = cell.defaultContentConfiguration()
        content.text = app.displayName
        content.secondaryText = app.bundleID == occupiedBundleID ? "Открыто в другом окне" : app.bundleID
        content.secondaryTextProperties.color = app.bundleID == occupiedBundleID ? .systemOrange : .secondaryLabel
        content.image = UIImage(systemName: app.systemImageName)
        cell.contentConfiguration = content
        cell.accessoryType = app.bundleID == occupiedBundleID ? .checkmark : .none
        return cell
    }

    public override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        let app = filteredApps[indexPath.row]
        dismiss(animated: true) { [onSelect] in
            onSelect(app)
        }
    }
}
