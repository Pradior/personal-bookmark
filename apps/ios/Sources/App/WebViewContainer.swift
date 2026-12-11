import SwiftUI
import WebKit
import UIKit

/// 原生 WKWebView 容器：
/// - 持久化 Cookie/Session（不触发 Safari PWA 7 天清理）
/// - 追加 `PersonalBookmarkIOS/1.0` UA，让 Web 侧自动隐藏 PWA 安装引导
/// - 原生右滑返回手势 + 线性马达触觉反馈桥 + 外链自动弹出 SFSafariViewController
struct WebViewContainer: UIViewRepresentable {
    let initialURL: URL
    @Binding var pendingPath: String?
    let reloadToken: UUID
    @Binding var isLoading: Bool
    @Binding var loadError: String?

    let onOpenSettings: () -> Void
    let onOpenExternal: (URL) -> Void
    let onShare: (String?, URL?) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeUIView(context: Context) -> WKWebView {
        let controller = WKUserContentController()
        controller.add(context.coordinator, name: "pbNative")

        let config = WKWebViewConfiguration()
        config.userContentController = controller
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear

        // 保留系统原生 Safari UA，并在末尾追加标识以便 Web 侧识别
        webView.evaluateJavaScript("navigator.userAgent") { result, _ in
            if let baseUA = result as? String, !baseUA.contains("PersonalBookmarkIOS") {
                webView.customUserAgent = "\(baseUA) PersonalBookmarkIOS/1.0"
            }
            context.coordinator.loadInitial(in: webView, url: initialURL)
        }

        context.coordinator.lastReloadToken = reloadToken
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        context.coordinator.parent = self

        if context.coordinator.lastReloadToken != reloadToken {
            context.coordinator.lastReloadToken = reloadToken
            context.coordinator.loadInitial(in: webView, url: initialURL)
        }

        if let path = pendingPath,
           let base = AppConfigStore.shared.normalizedBaseURL,
           let target = URL(string: path, relativeTo: base) {
            DispatchQueue.main.async {
                pendingPath = nil
            }
            webView.load(URLRequest(url: target))
        }
    }

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "pbNative")
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        var parent: WebViewContainer
        var lastReloadToken: UUID = UUID()
        private var hasLoadedOnce = false

        init(parent: WebViewContainer) {
            self.parent = parent
        }

        func loadInitial(in webView: WKWebView, url: URL) {
            hasLoadedOnce = true
            let req = URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 20)
            webView.load(req)
        }

        private func isSameOrigin(_ url: URL) -> Bool {
            guard let base = AppConfigStore.shared.normalizedBaseURL else { return false }
            return url.scheme?.lowercased() == base.scheme?.lowercased()
                && url.host?.lowercased() == base.host?.lowercased()
                && url.port == base.port
        }

        // MARK: - WKNavigationDelegate

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            DispatchQueue.main.async {
                self.parent.isLoading = true
                self.parent.loadError = nil
            }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            DispatchQueue.main.async {
                self.parent.isLoading = false
                self.parent.loadError = nil
            }
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            let nsErr = error as NSError
            // 忽略用户快速切页取消的上一次加载
            if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled { return }
            DispatchQueue.main.async {
                self.parent.isLoading = false
                self.parent.loadError = error.localizedDescription
            }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            let nsErr = error as NSError
            if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled { return }
            DispatchQueue.main.async {
                self.parent.isLoading = false
            }
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard let url = navigationAction.request.url else {
                decisionHandler(.allow)
                return
            }

            // iframe srcdoc / about:blank 放行（文章正文阅读器依赖它）
            if url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" {
                decisionHandler(.allow)
                return
            }

            // 同源页面留在 WebView 内；外链（原文跳转）弹原生 SFSafariViewController
            if navigationAction.navigationType == .linkActivated && !isSameOrigin(url) {
                if url.scheme == "http" || url.scheme == "https" {
                    DispatchQueue.main.async {
                        self.parent.onOpenExternal(url)
                    }
                    decisionHandler(.cancel)
                    return
                }
            }

            decisionHandler(.allow)
        }

        // MARK: - WKUIDelegate (处理 target="_blank")

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if let url = navigationAction.request.url {
                if isSameOrigin(url) {
                    webView.load(navigationAction.request)
                } else if url.scheme == "http" || url.scheme == "https" {
                    DispatchQueue.main.async {
                        self.parent.onOpenExternal(url)
                    }
                }
            }
            return nil
        }

        // MARK: - WKScriptMessageHandler (JS → 原生桥)

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any],
                  let type = body["type"] as? String else { return }

            switch type {
            case "haptic":
                let style = (body["style"] as? String) ?? "light"
                triggerHaptic(style: style)

            case "openSettings":
                DispatchQueue.main.async {
                    self.parent.onOpenSettings()
                }

            case "openExternal":
                if let raw = body["url"] as? String, let url = URL(string: raw) {
                    DispatchQueue.main.async {
                        self.parent.onOpenExternal(url)
                    }
                }

            case "share":
                let title = body["title"] as? String
                let url = (body["url"] as? String).flatMap(URL.init(string:))
                DispatchQueue.main.async {
                    self.parent.onShare(title, url)
                }

            default:
                break
            }
        }

        private func triggerHaptic(style: String) {
            DispatchQueue.main.async {
                switch style {
                case "success":
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                case "warning":
                    UINotificationFeedbackGenerator().notificationOccurred(.warning)
                case "error":
                    UINotificationFeedbackGenerator().notificationOccurred(.error)
                case "medium":
                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                default:
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                }
            }
        }
    }
}
