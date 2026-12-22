import SwiftUI
import WebKit
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        ArenaController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

private final class ArenaController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(NavigationPolicy())
    }
}

// No callable methods. Let Capacitor handle its own origin, and only send
// deliberate HTTPS link taps to the external browser.
@objc(ArenaNavigationPolicy)
final class NavigationPolicy: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ArenaNavigationPolicy"
    let jsName = "ArenaNavigationPolicy"
    let pluginMethods: [CAPPluginMethod] = []

    override func shouldOverrideLoad(_ action: WKNavigationAction) -> NSNumber? {
        guard let url = action.request.url, url.user == nil, url.password == nil else { return true }
        if url.scheme == "capacitor" && url.host == "localhost" && url.port == nil { return nil }
        if url.fragment == nil && url.query == nil && action.request.httpMethod == "GET" &&
               action.navigationType == .linkActivated && action.sourceFrame.isMainFrame &&
           url.scheme == "https" && url.host != nil && (url.port ?? 443) == 443 {
            DispatchQueue.main.async { UIApplication.shared.open(url) }
        }
        return true
    }
}
