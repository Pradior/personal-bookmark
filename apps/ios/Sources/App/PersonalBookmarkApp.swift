import SwiftUI

@main
struct PersonalBookmarkApp: App {
    @StateObject private var config = AppConfigStore.shared
    @State private var pendingPath: String? = nil

    var body: some Scene {
        WindowGroup {
            ContentView(pendingPath: $pendingPath)
                .environmentObject(config)
                .onOpenURL { url in
                    handleIncomingURL(url)
                }
        }
    }

    private func handleIncomingURL(_ url: URL) {
        guard url.scheme?.lowercased() == "personalbookmark" else { return }
        guard let comps = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return }

        // 支持 personalbookmark://open?path=/item/xxx 或 personalbookmark://settings
        if url.host?.lowercased() == "open",
           let path = comps.queryItems?.first(where: { $0.name == "path" })?.value,
           path.hasPrefix("/") {
            pendingPath = path
        }
    }
}
