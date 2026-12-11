import SwiftUI

struct SetupView: View {
    @EnvironmentObject private var config: AppConfigStore
    @Environment(\.dismiss) private var dismiss

    let isInitialSetup: Bool
    let onSaved: () -> Void

    @State private var urlInput = ""
    @State private var tokenInput = ""
    @State private var testing = false
    @State private var testStatus: String? = nil
    @State private var testSuccess = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("服务器地址")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        TextField("https://your-nas.example.com:3081", text: $urlInput)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled(true)
                    }

                    Button {
                        Task { await testConnection() }
                    } label: {
                        HStack {
                            Text(testing ? "正在测试连接…" : "测试服务器连接")
                            Spacer()
                            if testing {
                                ProgressView()
                            } else if testStatus != nil {
                                Image(systemName: testSuccess ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                                    .foregroundStyle(testSuccess ? .green : .orange)
                            }
                        }
                    }
                    .disabled(testing || AppConfigStore.normalizeBaseURL(urlInput) == nil)

                    if let status = testStatus {
                        Text(status)
                            .font(.footnote)
                            .foregroundStyle(testSuccess ? .green : .red)
                    }
                } header: {
                    Text("NAS / 私有服务地址")
                } footer: {
                    Text("填写你部署的个人Bookmark 地址（支持 HTTPS 公网域名或局域网 http://IP:3081）。")
                }

                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("访问令牌（PAT，可选）")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        SecureField("pb_xxxxxxxxxxxxxxxx", text: $tokenInput)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled(true)
                    }
                } header: {
                    Text("系统分享扩展（Share Extension）")
                } footer: {
                    Text("填写后可在微信、B站、小红书、Safari 的系统分享菜单中一键静默收藏。在网页「设置 → 访问令牌」即可生成。")
                }

                Section {
                    Button {
                        save()
                    } label: {
                        Text(isInitialSetup ? "保存并进入" : "保存配置")
                            .frame(maxWidth: .infinity)
                            .fontWeight(.semibold)
                    }
                    .disabled(AppConfigStore.normalizeBaseURL(urlInput) == nil)
                }
            }
            .navigationTitle(isInitialSetup ? "连接个人Bookmark" : "客户端设置")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if !isInitialSetup {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("取消") { dismiss() }
                    }
                }
            }
            .onAppear {
                urlInput = config.serverURL.isEmpty ? "https://" : config.serverURL
                tokenInput = config.apiToken
            }
        }
    }

    private func testConnection() async {
        guard let url = AppConfigStore.normalizeBaseURL(urlInput) else { return }
        testing = true
        testStatus = nil
        let result = await QuickCaptureClient.checkHealth(serverBaseURL: url)
        testing = false
        switch result {
        case .success(let msg):
            testSuccess = true
            testStatus = msg
        case .failure(let err):
            testSuccess = false
            testStatus = err.localizedDescription
        }
    }

    private func save() {
        config.update(serverURL: urlInput, apiToken: tokenInput)
        onSaved()
        if !isInitialSetup {
            dismiss()
        }
    }
}
