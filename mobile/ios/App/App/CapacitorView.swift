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

#if DEBUG
// Intentionally unregistered. A dedicated document owner must invalidate this instance
// before every navigation, background transition and web content process replacement.
@MainActor
final class DocumentExchange: NSObject, WKScriptMessageHandlerWithReply {
    private weak var view:WKWebView?
    private let exchange:RendererExchange
    private var generation:String?
    private var tasks=[String:(UUID,Task<Void,Never>)]()
    private var stream:String?
    private let root="capacitor://localhost/"
    init(view:WKWebView, exchange:RendererExchange) {
        self.view=view
        self.exchange=exchange
    }

    func invalidate() {
        generation=nil
        view=nil
        for (_,task) in tasks.values { task.cancel() }
        tasks.removeAll()
        stream=nil
    }

    private func trusted(_ gen:String)->Bool {
        generation==gen && view?.url?.absoluteString==root && !Task.isCancelled
    }

    private func emit(_ gen:String,_ id:String,_ ticket:UUID,_ event:[String:Any]) async {
        guard trusted(gen),stream==id,tasks[id]?.0==ticket,let view else { return }
        do {
            _ = try await view.callAsyncJavaScript(
                "window.dispatchEvent(new CustomEvent('royal-native-event',{detail:payload}))",
                arguments:["payload":["generation":gen,"id":id,"event":event] as [String:Any]],
                in:nil,in:.page)
        } catch { invalidate() }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let source=message.frameInfo.securityOrigin
        guard let view, message.webView===view, message.frameInfo.isMainFrame,
              source.protocol=="capacitor",source.host=="localhost",source.port==0,
              message.frameInfo.request.url?.absoluteString==root,view.url?.absoluteString==root,
              message.name=="royalArenaV1",message.world == .page,
              let text=message.body as? String,text.utf8.count<=32768,
              let packet=try? checkedObject(Data(text.utf8)),
              Set(packet.keys)==["generation","id","kind","input"],
              let gen=packet["generation"] as? String,let id=packet["id"] as? String,
              UUID(uuidString:gen)?.uuidString.lowercased()==gen,UUID(uuidString:id)?.uuidString.lowercased()==id,
              let kind=packet["kind"] as? String else { return replyHandler(nil,"Rejected") }
        if kind=="hello", generation==nil, id==gen,packet["input"] is NSNull {
            generation=gen
            return replyHandler(["generation":gen,"id":id,"response":["contractVersion":1]] as [String:Any],nil)
        }
        guard trusted(gen) else { return replyHandler(nil,"Expired") }
        if kind=="cancel" || kind=="closeEvents" {
            if (kind=="closeEvents") == (stream==id) {
                tasks.removeValue(forKey:id)?.1.cancel()
                if stream==id { stream=nil }
            }
            return replyHandler([String:Any](),nil)
        }
        guard tasks.count<17,tasks[id]==nil,let input=packet["input"] as? [String:Any] else {
            return replyHandler(nil,"Invalid input")
        }
        let ticket=UUID()
        if kind=="openEvents",stream==nil,input.count==1,let game=input["gameId"] as? String,
           UUID(uuidString:game)?.uuidString.lowercased()==game {
            stream=id
            tasks[id]=(ticket,Task {
                do {
                    try await exchange.events(game:game) { [weak self] n in
                        await self?.emit(gen,id,ticket,n<0 ? ["type":"ready"] : ["type":"changed","version":n])
                    }
                } catch is CancellationError { return }
                catch { if Task.isCancelled { return } }
                await emit(gen,id,ticket,["type":"error"])
                if tasks[id]?.0==ticket { tasks[id]=nil;stream=nil }
            })
            return replyHandler([String:Any](),nil)
        }
        guard kind=="request",let name=input["operation"] as? String,
              Route.allCases.contains(where:{$0.operation==name}),
              let ms=try? wireVersion(input["deadlineMs"]),(1...60000).contains(ms),
              let data=try? JSONSerialization.data(withJSONObject:input) else {
            return replyHandler(nil,"Invalid operation")
        }
        tasks[id]=(ticket,Task {
            let deadline=Task {
                try await Task.sleep(nanoseconds:UInt64(ms)*1_000_000)
                if tasks[id]?.0==ticket { tasks[id]?.1.cancel() }
            }
            defer {
                deadline.cancel()
                if tasks[id]?.0==ticket { tasks[id]=nil }
            }
            do {
                let response=try await exchange.response(data)
                guard trusted(gen),tasks[id]?.0==ticket else { throw WireError.interrupted }
                let value=try JSONSerialization.jsonObject(with:response)
                replyHandler(["generation":gen,"id":id,"response":value] as [String:Any],nil)
            } catch { replyHandler(nil,"Unavailable") }
        })
    }
}
#endif
