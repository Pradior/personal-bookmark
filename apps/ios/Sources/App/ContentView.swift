import SwiftUI
import SafariServices

struct ContentView: View {
    @EnvironmentObject private var config: AppConfigStore
    @Binding var pendingPath: String?

    @State private var showSetup = false
    @State private var reloadToken = UUID()
    @State private var isLoading = false
    @State private var loadError: String? = nil
    @State private var externalURL: ExternalURLItem? = nil
    @State private var sharePayload: ShareItem? = nil

    var body: some View {
        ZStack(alignment: .top) {
            Color(.systemBackground)
                .ignoresSafeArea()

            if let startURL = config.startURL {
                WebViewContainer(
                    initialURL: startURL,
                    pendingPath: $pendingPath,
                    reloadToken: reloadToken,
                    isLoading: $isLoading,
                    loadError: $loadError,
                    onOpenSettings: { showSetup = true },
                    onOpenExternal: { url in externalURL = ExternalURLItem(url: url) },
                    onShare: { title, url in sharePayload = ShareItem(title: title, url: url) }
                )
                .ignoresSafeArea(.container, edges: [.top, .bottom])

                if isLoading {
                    ProgressView()
                        .progressViewStyle(.linear)
                        .tint(.accentColor)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 2)
                }

                if let err = loadError {
                    offlineOverlay(message: err)
                }
            } else {
                SetupView(isInitialSetup: true) {
                    reloadToken = UUID()
                }
            }
        }
        .sheet(isPresented: $showSetup) {
            SetupView(isInitialSetup: false) {
                loadError = nil
                reloadToken = UUID()
            }
            .environmentObject(config)
        }
        .sheet(item: $externalURL) { item in
            SafariSheet(url: item.url)
                .ignoresSafeArea()
        }
        .sheet(item: $sharePayload) { item in
            ActivitySheet(items: item.activityItems)
        }
    }

    @ViewBuilder
    private func offlineOverlay(message: String) -> some View {
        VStack(spacing: 16) {
            Spacer()
            Image(systemName: "wifi.exclamationmark")
                .font(.system(size: 42, weight: .light))
                .foregroundStyle(.secondary)

            Text("无法连接到个人Bookmark 服务")
                .font(.headline)

            Text(message)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 28)

            HStack(spacing: 12) {
                Button {
                    loadError = nil
                    reloadToken = UUID()
                } label: {
                    Label("重新加载", systemImage: "arrow.clockwise")
                }
                .buttonStyle(.borderedProminent)

                Button {
                    showSetup = true
                } label: {
                    Text("修改服务器地址")
                }
                .buttonStyle(.bordered)
            }
            Spacer()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.ultraThinMaterial)
    }
}

struct ExternalURLItem: Identifiable {
    let id = UUID()
    let url: URL
}

struct ShareItem: Identifiable {
    let id = UUID()
    let title: String?
    let url: URL?

    var activityItems: [Any] {
        var items: [Any] = []
        if let title, !title.isEmpty { items.append(title) }
        if let url { items.append(url) }
        return items
    }
}

private struct SafariSheet: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> SFSafariViewController {
        let vc = SFSafariViewController(url: url)
        vc.dismissButtonStyle = .done
        return vc
    }

    func updateUIViewController(_ uiViewController: SFSafariViewController, context: Context) {}
}

private struct ActivitySheet: UIViewControllerRepresentable {
    let items: [Any]

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }

    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}
