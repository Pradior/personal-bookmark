import Foundation

struct QuickCaptureResponse: Decodable {
    let ok: Bool?
    let kind: String?
    let duplicate: Bool?
    let message: String?
}

enum QuickCaptureError: LocalizedError {
    case missingConfig
    case invalidResponse
    case serverError(String)

    var errorDescription: String? {
        switch self {
        case .missingConfig:
            return "请先配置服务器地址和访问令牌（PAT）"
        case .invalidResponse:
            return "服务器响应异常"
        case .serverError(let msg):
            return msg
        }
    }
}

/// 调用 `/api/v1/capture/quick` 一键保存链接或文本（Share Extension 与主 App 共用）
enum QuickCaptureClient {
    static func send(text: String, serverBaseURL: URL, token: String) async throws -> String {
        let cleanToken = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanToken.isEmpty else {
            throw QuickCaptureError.missingConfig
        }

        let endpoint = AppConfigStore.endpointURL(base: serverBaseURL, path: "/api/v1/capture/quick")
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.setValue("text/plain; charset=utf-8", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(cleanToken)", forHTTPHeaderField: "Authorization")
        request.httpBody = text.data(using: .utf8)

        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw QuickCaptureError.invalidResponse
        }

        if (200...299).contains(http.statusCode) {
            if let decoded = try? JSONDecoder().decode(QuickCaptureResponse.self, from: data),
               let msg = decoded.message, !msg.isEmpty {
                return msg
            }
            return "已保存，正在抓取正文"
        }

        if http.statusCode == 401 || http.statusCode == 403 {
            throw QuickCaptureError.serverError("访问令牌无效或已过期，请在主 App 重新填写 PAT")
        }

        let bodyText = String(data: data, encoding: .utf8) ?? ""
        if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let errObj = json["error"] as? [String: Any],
           let msg = errObj["message"] as? String {
            throw QuickCaptureError.serverError(msg)
        }
        throw QuickCaptureError.serverError("保存失败（HTTP \(http.statusCode)）\(bodyText.isEmpty ? "" : "：\(bodyText.prefix(80))")")
    }

    /// 探测 `/api/v1/health` 验证服务器连通性
    static func checkHealth(serverBaseURL: URL) async -> Result<String, Error> {
        let endpoint = AppConfigStore.endpointURL(base: serverBaseURL, path: "/api/v1/health")
        var request = URLRequest(url: endpoint)
        request.timeoutInterval = 8
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                let code = (response as? HTTPURLResponse)?.statusCode ?? 0
                return .failure(
                    QuickCaptureError.serverError("连接失败（HTTP \(code)）\n请求地址：\(endpoint.absoluteString)")
                )
            }
            if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let version = json["version"] as? String {
                return .success("连接成功 · 服务端 v\(version)")
            }
            return .success("连接成功")
        } catch {
            return .failure(error)
        }
    }
}
