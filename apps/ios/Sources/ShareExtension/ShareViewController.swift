import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// iOS 系统分享扩展入口：在微信、B站、小红书、知乎、Safari 点「分享 → 存到个人Bookmark」后拉起。
final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear

        let host = UIHostingController(
            rootView: ShareSheetView(
                extensionContext: extensionContext,
                onClose: { [weak self] in
                    self?.extensionContext?.completeRequest(returningItems: [], completionHandler: nil)
                }
            )
        )
        host.view.backgroundColor = .clear
        addChild(host)
        view.addSubview(host.view)
        host.view.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            host.view.topAnchor.constraint(equalTo: view.topAnchor),
            host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        host.didMove(toParent: self)
    }
}

private enum SharePhase {
    case extracting
    case needConfig
    case sending
    case success(String)
    case failure(String)
}

private struct ShareSheetView: View {
    let extensionContext: NSExtensionContext?
    let onClose: () -> Void

    @StateObject private var config = AppConfigStore.shared
    @State private var phase: SharePhase = .extracting
    @State private var extractedText: String = ""
    @State private var urlDraft: String = ""
    @State private var tokenDraft: String = ""

    var body: some View {
        ZStack {
            Color.black.opacity(0.28)
                .ignoresSafeArea()
                .onTapGesture {
                    onClose()
                }

            VStack(spacing: 14) {
                HStack {
                    Image(systemName: "bookmark.fill")
                        .foregroundStyle(Color.accentColor)
                    Text("个人Bookmark")
                        .font(.headline)
                    Spacer()
                    Button {
                        onClose()
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.title3)
                            .foregroundStyle(.secondary)
                    }
                }

                contentView
            }
            .padding(20)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 22, style: .continuous)
                    .strokeBorder(.white.opacity(0.28), lineWidth: 1)
            )
            .shadow(color: .black.opacity(0.18), radius: 24, y: 10)
            .padding(.horizontal, 22)
        }
        .task {
            await extractAndSubmit()
        }
    }

    @ViewBuilder
    private var contentView: some View {
        switch phase {
        case .extracting, .sending:
            HStack(spacing: 12) {
                ProgressView()
                Text(phaseLabel)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                Spacer()
            }
            .padding(.vertical, 8)

        case .success(let message):
            HStack(spacing: 10) {
                Image(systemName: "checkmark.circle.fill")
                    .font(.title2)
                    .foregroundStyle(.green)
                Text(message)
                    .font(.subheadline)
                    .fontWeight(.medium)
                Spacer()
            }
            .padding(.vertical, 6)

        case .failure(let err):
            VStack(alignment: .leading, spacing: 10) {
                Label(err, systemImage: "exclamationmark.triangle.fill")
                    .font(.footnote)
                    .foregroundStyle(.red)

                HStack {
                    Button("修改配置") {
                        urlDraft = config.serverURL
                        tokenDraft = config.apiToken
                        phase = .needConfig
                    }
                    .buttonStyle(.bordered)

                    Spacer()

                    Button("重试") {
                        Task { await submitCurrent() }
                    }
                    .buttonStyle(.borderedProminent)
                }
            }

        case .needConfig:
            VStack(alignment: .leading, spacing: 10) {
                Text("首次使用分享扩展，请填一次服务器地址与访问令牌（网页「设置 → 访问令牌」生成）：")
                    .font(.caption)
                    .foregroundStyle(.secondary)

                TextField("https://your-nas.example.com:3081", text: $urlDraft)
                    .textFieldStyle(.roundedBorder)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled(true)

                SecureField("pb_xxxxxxxxxxxxxxxx", text: $tokenDraft)
                    .textFieldStyle(.roundedBorder)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled(true)

                Button {
                    config.update(serverURL: urlDraft, apiToken: tokenDraft)
                    Task { await submitCurrent() }
                } label: {
                    Text("保存配置并收藏")
                        .frame(maxWidth: .infinity)
                        .fontWeight(.semibold)
                }
                .buttonStyle(.borderedProminent)
                .disabled(
                    AppConfigStore.normalizeBaseURL(urlDraft) == nil ||
                    tokenDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                )
            }
        }
    }

    private var phaseLabel: String {
        switch phase {
        case .extracting: return "正在读取分享内容…"
        case .sending: return "正在发送到个人Bookmark…"
        default: return ""
        }
    }

    private func extractAndSubmit() async {
        let text = await extractSharedPayload()
        extractedText = text.trimmingCharacters(in: .whitespacesAndNewlines)

        if extractedText.isEmpty {
            phase = .failure("未检测到可收藏的链接或文字")
            return
        }

        if config.normalizedBaseURL == nil || config.apiToken.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            urlDraft = config.serverURL.isEmpty ? "https://" : config.serverURL
            tokenDraft = config.apiToken
            phase = .needConfig
            return
        }

        await submitCurrent()
    }

    private func submitCurrent() async {
        guard let baseURL = config.normalizedBaseURL else {
            phase = .needConfig
            return
        }

        phase = .sending
        do {
            let msg = try await QuickCaptureClient.send(
                text: extractedText,
                serverBaseURL: baseURL,
                token: config.apiToken
            )
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            phase = .success(msg)
            try? await Task.sleep(nanoseconds: 1_100_000_000)
            onClose()
        } catch {
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            phase = .failure(error.localizedDescription)
        }
    }

    private func extractSharedPayload() async -> String {
        guard let items = extensionContext?.inputItems as? [NSExtensionItem] else {
            return ""
        }

        var parts: [String] = []
        for item in items {
            if let attr = item.attributedContentText?.string.trimmingCharacters(in: .whitespacesAndNewlines),
               !attr.isEmpty {
                parts.append(attr)
            }
            for provider in item.attachments ?? [] {
                if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
                   let url = await loadURL(from: provider) {
                    parts.insert(url.absoluteString, at: 0)
                } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
                          let str = await loadText(from: provider),
                          !str.isEmpty {
                    parts.append(str)
                }
            }
        }

        // 去重并拼接（例如微信/小红书分享同时带文案 + 链接）
        var seen = Set<String>()
        let unique = parts.filter { seen.insert($0).inserted }
        return unique.joined(separator: "\n")
    }

    private func loadURL(from provider: NSItemProvider) async -> URL? {
        await withCheckedContinuation { cont in
            provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) { item, _ in
                if let url = item as? URL {
                    cont.resume(returning: url)
                } else if let str = item as? String, let url = URL(string: str) {
                    cont.resume(returning: url)
                } else {
                    cont.resume(returning: nil)
                }
            }
        }
    }

    private func loadText(from provider: NSItemProvider) async -> String? {
        await withCheckedContinuation { cont in
            provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { item, _ in
                if let str = item as? String {
                    cont.resume(returning: str)
                } else {
                    cont.resume(returning: nil)
                }
            }
        }
    }
}
