import Foundation

/// 主 App 与 Share Extension 共用的轻量配置读写层。
///
/// 优先读写 App Group 共享容器（TrollStore / 带 App Group 的证书下自动互通）；
/// 若当前自签证书未授予 App Group，自动回落到进程内 UserDefaults，保证绝不崩溃。
final class AppConfigStore: ObservableObject {
    static let shared = AppConfigStore()

    static let appGroupId = "group.top.pradior.personalbookmark"
    private static let serverURLKey = "pb_server_url"
    private static let apiTokenKey = "pb_api_token"

    @Published var serverURL: String {
        didSet { persist(serverURL, forKey: Self.serverURLKey) }
    }

    @Published var apiToken: String {
        didSet { persist(apiToken, forKey: Self.apiTokenKey) }
    }

    private let groupDefaults: UserDefaults?
    private let localDefaults: UserDefaults

    init() {
        self.groupDefaults = UserDefaults(suiteName: Self.appGroupId)
        self.localDefaults = UserDefaults.standard

        let savedURL =
            groupDefaults?.string(forKey: Self.serverURLKey) ??
            localDefaults.string(forKey: Self.serverURLKey) ??
            ""
        let savedToken =
            groupDefaults?.string(forKey: Self.apiTokenKey) ??
            localDefaults.string(forKey: Self.apiTokenKey) ??
            ""

        self.serverURL = savedURL
        self.apiToken = savedToken
    }

    private func persist(_ value: String, forKey key: String) {
        localDefaults.set(value, forKey: key)
        groupDefaults?.set(value, forKey: key)
    }

    var normalizedBaseURL: URL? {
        Self.normalizeBaseURL(serverURL)
    }

    var isConfigured: Bool {
        normalizedBaseURL != nil
    }

    var startURL: URL? {
        guard let base = normalizedBaseURL else { return nil }
        return Self.endpointURL(base: base, path: "/all")
    }

    /// 构造接口/页面完整 URL（显式写 comps.path，避免任何 iOS 版本下把 `/` 编码成 `%2F`）
    static func endpointURL(base: URL, path: String) -> URL {
        guard var comps = URLComponents(url: base, resolvingAgainstBaseURL: false) else {
            return base
        }
        comps.path = path.hasPrefix("/") ? path : "/\(path)"
        comps.query = nil
        comps.fragment = nil
        return comps.url ?? base
    }

    /// 把用户输入的地址规整为标准 `scheme://lowercase-host[:port]`
    /// - 强制域名小写（Lucky 等反代对 Host 严格区分大小写，首字母大写会直接 404）
    /// - 自动容错中文冒号、多余空格及粘贴导致的 `https://https://` 重复前缀
    static func normalizeBaseURL(_ raw: String) -> URL? {
        var cleaned = raw
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "：", with: ":")
            .replacingOccurrences(of: "\u{200B}", with: "")
            .replacingOccurrences(of: " ", with: "")
        guard !cleaned.isEmpty else { return nil }

        // 防止粘贴完整链接时叠出 https://https:// 或 https://http://
        while let range = cleaned.range(of: #"^https?://(?=https?://)"#, options: [.regularExpression, .caseInsensitive]) {
            cleaned.removeSubrange(range)
        }

        let withScheme = cleaned.contains("://") ? cleaned : "https://\(cleaned)"
        guard var comps = URLComponents(string: withScheme),
              let scheme = comps.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let host = comps.host, !host.isEmpty
        else {
            return nil
        }
        comps.scheme = scheme
        comps.host = host.lowercased()
        comps.path = ""
        comps.query = nil
        comps.fragment = nil
        return comps.url
    }

    /// 从任意来源（URL Scheme 或设置页）同步配置
    func update(serverURL: String, apiToken: String) {
        if let clean = Self.normalizeBaseURL(serverURL) {
            self.serverURL = clean.absoluteString
        } else {
            self.serverURL = serverURL.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        self.apiToken = apiToken.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
