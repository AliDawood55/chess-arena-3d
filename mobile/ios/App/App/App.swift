import SwiftUI
import WebKit
import Capacitor

#if !DEBUG
#error("Release disabled pending API, authentication, privacy and engine licensing review")
#endif

private struct Profile: Decodable {
    let mode: String
    let origin: String?

    static func load() -> Profile? {
        guard let file = Bundle.main.url(forResource: "native-profile", withExtension: "json", subdirectory: "public"),
              let bytes = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(Self.self, from: bytes)
    }
}

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    private let profile = Profile.load()

    var body: some Scene {
        WindowGroup {
            Group {
                if profile?.mode == "bundled" {
                    CapacitorView()
                } else if profile?.mode == "remote", let raw = profile?.origin,
                          let url = URL(string: raw), let host = url.host,
                          raw == "https://" + host,
                          host.range(of: #"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$"#,
                                     options: .regularExpression) != nil,
                          !host.hasSuffix(".localhost"), !host.hasSuffix(".local") {
                    StagingView(origin: url)
                } else {
                    Text("Invalid native profile")
                }
            }
            .preferredColorScheme(.light)
            .background(Color(red: 1, green: 0.977, blue: 0.937).ignoresSafeArea())
        }
    }
}

// No Capacitor configuration or message handlers on the staging WebView.
private struct StagingView: UIViewRepresentable {
    let origin: URL
    func makeCoordinator() -> Coordinator { Coordinator(origin) }
    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = context.coordinator
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.load(URLRequest(url: origin))
        return web
    }
    func updateUIView(_ web: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate {
        let origin: URL
        init(_ url: URL) { origin = url }
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url, url.scheme == "https", url.user == nil,
                  url.password == nil, (url.port ?? 443) == 443 else {
                decisionHandler(.cancel)
                return
            }
            if url.host == origin.host && action.targetFrame?.isMainFrame == true {
                decisionHandler(.allow)
                return
            }
            if url.fragment == nil && url.query == nil && action.request.httpMethod == "GET" &&
               action.navigationType == .linkActivated && action.sourceFrame.isMainFrame {
                UIApplication.shared.open(url)
            }
            decisionHandler(.cancel)
        }
        func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                     decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
            let url = response.response.url
            decisionHandler(url?.scheme == "https" && url?.host == origin.host &&
                (url?.port ?? 443) == 443 ? .allow : .cancel)
        }
    }
}
