import Foundation
import CryptoKit

// PR #70 emits only ASCII invalidations. No move or clock state comes from SSE.
struct EventDecoder {
    enum Event: Equatable { case ready, changed(Int), heartbeat }
    private var line = Data()
    private var fields = [String]()
    private var ready = false

    mutating func feed(_ bytes: Data) throws -> [Event] {
        guard bytes.count <= 4096 else { throw WireError.invalid }
        var events = [Event]()
        for byte in bytes {
            if byte != 10 {
                guard line.count < 1024, byte < 128 else { throw WireError.invalid }
                line.append(byte)
                continue
            }
            if line.last == 13 { line.removeLast() }
            let text = String(decoding:line, as:UTF8.self)
            line.removeAll(keepingCapacity:true)
            if !text.isEmpty {
                guard fields.count < 2 else { throw WireError.invalid }
                fields.append(text)
                continue
            }
            if fields.isEmpty { continue }
            if fields == ["event: ready","data: {}"] && !ready {
                ready = true
                events.append(.ready)
            } else if ready && fields == [": heartbeat"] {
                events.append(.heartbeat)
            } else {
                guard ready, fields.count == 2, fields[0] == "event: changed",
                      fields[1].hasPrefix("data: {\"version\":"), fields[1].hasSuffix("}"),
                      let v = Int(fields[1].dropFirst("data: {\"version\":".count).dropLast()),
                      (0...2147483647).contains(v), fields[1] == "data: {\"version\":\(v)}" else { throw WireError.invalid }
                events.append(.changed(v))
            }
            fields.removeAll(keepingCapacity:true)
        }
        return events
    }
}

actor LiveGame {
    private let api: MobileAPI
    private let session: NativeSession
    private let publish: @Sendable (Data) -> Void
    private var game: String?
    private var job: Task<Void,Never>?
    private var epoch = 0
    private var publishedVersion = -1
    private var last = ContinuousClock.now

    init(api: MobileAPI, session: NativeSession, publish: @escaping @Sendable (Data) -> Void) {
        self.api = api
        self.session = session
        self.publish = publish
    }
    func follow(_ id: String) {
        if id == game && job != nil { return }
        if id != game { publishedVersion = -1 }
        game = id
        restart()
    }
    func availability(active: Bool, online: Bool) async {
        pause()
        let stamp = epoch
        await session.availability(active:active,online:online)
        if stamp == epoch && active && online { restart() }
    }
    func stop() { pause(); game = nil; publishedVersion = -1 }
    private func pause() {
        epoch += 1
        job?.cancel()
        job = nil
    }
    func restart() {
        pause()
        guard let id = game else { return }
        let stamp = epoch
        job = Task { await self.run(id,stamp) }
    }
    private func run(_ id:String, _ stamp:Int) async {
        defer { if stamp == epoch { job = nil } }
        var rotate = false
        var failures = 0
        while stamp == epoch && !Task.isCancelled && failures < 6 {
            let access: NativeAccess
            do {
                if rotate { access = try await session.refresh() }
                else { access = try await session.access() }
            } catch { return }
            guard stamp == epoch else { return }
            rotate = false
            last = .now
            let start = last
            let attempt = Task { try await self.stream(id,access,stamp) }
            let watchdog = Task {
                while !Task.isCancelled {
                    try await Task.sleep(for:.seconds(1))
                    if self.last.duration(to:.now) > .seconds(22) || access.expiresAt.timeIntervalSinceNow <= 15 {
                        attempt.cancel()
                        return
                    }
                }
            }
            let result = await withTaskCancellationHandler(operation:{ await attempt.result },
                                                           onCancel:{ attempt.cancel() })
            watchdog.cancel()
            if case .failure(let error) = result, case WireError.status(let status) = error {
                if status == 403 || status == 404 { return }
                rotate = status == 401
            }
            guard stamp == epoch && !Task.isCancelled else { return }
            if start.duration(to:last) > .seconds(30) { failures = 0 }
            do { try await Task.sleep(for:.seconds(1 << failures)) } catch { return }
            failures += 1
        }
    }
    private func stream(_ id:String, _ access:NativeAccess, _ stamp:Int) async throws {
        var decoder = EventDecoder()
        var latest = -1
        let spec = try WireRequest(.events,id:id,bearer:access.token)
        try await api.transport.send(spec) { bytes in
            for event in try decoder.feed(bytes) {
                try Task.checkCancellation()
                guard stamp == self.epoch else { throw WireError.interrupted }
                self.last = .now
                var required = 0
                switch event {
                case .heartbeat: continue
                case .ready: break
                case .changed(let version):
                    if version <= latest { continue }
                    required = version
                }
                let snapshot = try await self.api.game(.snapshot,id:id,access:access.token)
                latest = try wireVersion(snapshot["version"])
                try Task.checkCancellation()
                guard stamp == self.epoch && latest >= required && latest >= self.publishedVersion else { throw WireError.interrupted }
                self.publishedVersion = latest
                self.publish(try JSONSerialization.data(withJSONObject:snapshot))
            }
        }
    }
}

actor SearchTicket {
    private let api: MobileAPI
    private let session: NativeSession
    private let id, competition, control: String
    private var pending: Task<Data,Error>?
    private var joined = false, cancelling = false, closed = false
    private var generation = 0
    init(api:MobileAPI,session:NativeSession,id:String,competition:String,control:String) {
        self.api = api
        self.session = session
        self.id = id
        self.competition = competition
        self.control = control
    }
    func stop() { closed = true; generation += 1; pending?.cancel(); pending = nil }
    func request(_ op:Route) async throws -> Data {
        guard !closed, [.join,.cancel,.status].contains(op),
              pending == nil || op == .cancel, op != .join || !joined,
              op != .cancel || !cancelling else { throw WireError.invalid }
        if op == .join { joined = true }
        if op == .cancel { cancelling = true; pending?.cancel() }
        generation += 1
        let stamp = generation
        defer { if stamp == generation { pending = nil } }
        let next = Task {
            let access = try await session.access()
            try Task.checkCancellation()
            var fields: [String:Any]?
            if op == .join { fields = ["requestId":id,"competition":competition,"timeControl":control] }
            if op == .cancel { fields = ["requestId":id] }
            let reply = try await api.game(op,id:op == .status ? id : nil,access:access.token,fields:fields)
            try Task.checkCancellation()
            guard reply["competition"] as? String == competition,
                  reply["timeControl"] as? String == control else { throw WireError.invalid }
            return try JSONSerialization.data(withJSONObject:reply)
        }
        pending = next
        let data = try await withTaskCancellationHandler(operation:{ try await next.value },
                                                         onCancel:{ next.cancel() })
        guard stamp == generation, let o = try JSONSerialization.jsonObject(with:data) as? [String:Any]
            else { throw WireError.interrupted }
        closed = o["state"] as? String != "waiting"
        return data
    }
}

struct VerifiedLinks {
    private let host: String
    private var seen = [Data]()
    private var pending: (String,String)?
    init() { host = "" }
    #if DEBUG
    init(fixture: Void) { host = "links.invalid" }
    #endif

    mutating func offer(_ raw:String, verified:Bool) -> Bool {
        let prefix = "https://" + host + "/#"
        guard verified, !host.isEmpty, pending == nil, raw.utf8.count <= 400, raw.hasPrefix(prefix) else { return false }
        let fields = raw.dropFirst(prefix.count).split(separator:"=",omittingEmptySubsequences:false).map(String.init)
        guard fields.count == 2, ["invite","reset-password","verify-email"].contains(fields[0]),
              fields[1].utf8.count == 64, fields[1].utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
              else { return false }
        let hash = Data(SHA256.hash(data:Data(raw.utf8)))
        guard !seen.contains(hash) else { return false }
        seen.append(hash)
        if seen.count > 32 { seen.removeFirst() }
        pending = (fields[0],fields[1])
        return true
    }
    mutating func consume() -> (String,String)? { defer { pending = nil }; return pending }
}
