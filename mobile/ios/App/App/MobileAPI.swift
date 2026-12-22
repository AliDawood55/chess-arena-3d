import Foundation
import CoreFoundation

enum WireError: Error { case invalid, disabled, status(Int), interrupted }

enum Route: String, Sendable {
    case login="auth/login", refresh="auth/refresh", logout="auth/logout"
    case create="games", redeem="invitations/redeem", snapshot="games/#"
    case move="games/#/moves", press="games/#/clock/press", resign="games/#/resign"
    case events="games/#/events", join="matchmaking/join", cancel="matchmaking/cancel", status="matchmaking/#"
    var auth: Bool { [.login,.refresh,.logout].contains(self) }
    var read: Bool { [.snapshot,.status,.events].contains(self) }
}

// Foundation collapses duplicate keys. Check nesting and keys before decoding.
func checkedObject(_ data: Data) throws -> [String:Any] {
    guard data.count <= 1048576, String(data:data,encoding:.utf8) != nil else { throw WireError.invalid }
    var levels = [Set<String>]()
    var opening: Data.Index?
    var escaped = false
    var key: String?
    for i in data.indices {
        let byte = data[i]
        if let start = opening {
            if escaped { escaped = false }
            else if byte == 92 { escaped = true }
            else if byte == 34 {
                opening = nil
                key = try? JSONDecoder().decode(String.self,from:data.subdata(in:start..<(i+1)))
            }
            continue
        }
        switch byte {
        case 34: opening = i
        case 123,91:
            guard levels.count < 24 else { throw WireError.invalid }
            levels.append([])
        case 125,93:
            guard levels.popLast() != nil else { throw WireError.invalid }
        case 58:
            let top = levels.count - 1
            guard top >= 0, let name = key, levels[top].insert(name).inserted else { throw WireError.invalid }
            key = nil
        default: break
        }
    }
    guard levels.isEmpty, opening == nil,
          let object = try? JSONSerialization.jsonObject(with:data) as? [String:Any] else { throw WireError.invalid }
    return object
}

private func valid(_ value: String?, _ pattern: String) -> Bool {
    guard let value else { return false }
    return value.range(of: "\\A(?:" + pattern + ")\\z", options: .regularExpression) != nil
}
private func uuid(_ value: String?) -> Bool {
    valid(value,"[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")
}
private func date(_ value: Any?) throws -> Date {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard let string = value as? String, let result = formatter.date(from: string) else { throw WireError.invalid }
    return result
}
func wireVersion(_ value: Any?) throws -> Int {
    guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
          let i = value as? Int, (0...2147483647).contains(i) else { throw WireError.invalid }
    return i
}

struct WireRequest: Sendable {
    let route: Route
    let path: String
    let bearer: String?
    let body: Data?
    init(_ route: Route, id: String? = nil, bearer: String? = nil, fields: [String:Any]? = nil) throws {
        guard (route.rawValue.contains("#") ? uuid(id) : id == nil),
              (route.auth ? bearer == nil : valid(bearer,"ma_[a-f0-9]{64}")),
              route.read == (fields == nil) else { throw WireError.invalid }
        self.route = route
        self.path = "/api/v1/mobile/" + route.rawValue.replacingOccurrences(of: "#", with: id ?? "")
        self.bearer = bearer
        if let fields {
            guard JSONSerialization.isValidJSONObject(fields) else { throw WireError.invalid }
            let keys = Set(fields.keys)
            func field(_ key: String) -> String? { fields[key] as? String }
            switch route {
            case .login:
                guard keys == ["email","password"], field("email")?.isEmpty == false,
                      field("password")?.isEmpty == false else { throw WireError.invalid }
            case .refresh,.logout:
                guard keys == ["refreshToken"], valid(field("refreshToken"),"mr_[a-f0-9]{64}") else { throw WireError.invalid }
            case .join:
                guard keys == ["requestId","competition","timeControl"], uuid(field("requestId")),
                      valid(field("competition"),"ranked|casual"), valid(field("timeControl"),"3[+]2|5[+]3|10[+]5|15[+]10") else { throw WireError.invalid }
            case .cancel:
                guard keys == ["requestId"], uuid(field("requestId")) else { throw WireError.invalid }
            case .redeem:
                guard keys == ["token"], valid(field("token"),"[a-f0-9]{64}") else { throw WireError.invalid }
            case .create:
                guard keys.isSubset(of:["clockMode","timeControl"]),
                      fields["clockMode"] == nil || valid(field("clockMode"),"manual|automatic"),
                      fields["timeControl"] == nil || valid(field("timeControl"),"untimed|(3|5|10|15)[+]0|3[+]2|5[+]3|10[+]5|15[+]10") else { throw WireError.invalid }
            case .move,.press,.resign:
                guard try wireVersion(fields["expectedVersion"]) < 2147483647 else { throw WireError.invalid }
                if route == .move {
                    guard keys.subtracting(["promotion"]) == ["clientMoveId","expectedVersion","from","to"],
                          uuid(field("clientMoveId")), valid(field("from"),"[a-h][1-8]"), valid(field("to"),"[a-h][1-8]"),
                          fields["promotion"] == nil || valid(field("promotion"),"[qrbn]") else { throw WireError.invalid }
                } else if keys != ["expectedVersion"] { throw WireError.invalid }
            default: throw WireError.invalid
            }
            let data = try JSONSerialization.data(withJSONObject: fields)
            guard data.count <= 16384 else { throw WireError.invalid }
            body = data
        } else { body = nil }
    }
}

protocol WireTransport: Sendable {
    func send(_ request: WireRequest, receive: (Data) async throws -> Void) async throws
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct NativeHTTPS: WireTransport {
    private static let origin = "" // No runtime selection or authorized domain.
    func send(_ spec: WireRequest, receive: (Data) async throws -> Void) async throws {
        guard valid(Self.origin,"https://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}"),
              !Self.origin.hasSuffix(".local"), !Self.origin.hasSuffix(".localhost"),
              let url = URL(string: Self.origin + spec.path) else { throw WireError.disabled }
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForRequest = spec.route == .events ? 20 : 12
        config.timeoutIntervalForResource = spec.route == .events ? 600 : 15
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        var request = URLRequest(url: url)
        request.httpMethod = spec.route.read ? "GET" : "POST"
        request.httpShouldHandleCookies = false
        request.httpBody = spec.body
        let mime = spec.route == .events ? "text/event-stream" : "application/json"
        request.setValue(mime, forHTTPHeaderField: "Accept")
        if let bearer = spec.bearer { request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization") }
        if spec.body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        let outbound = request
        try await withTaskCancellationHandler(operation: {
            try Task.checkCancellation()
            do {
                let (bytes, raw) = try await session.bytes(for: outbound, delegate: NoRedirects())
                guard let reply = raw as? HTTPURLResponse, reply.url == url,
                      reply.value(forHTTPHeaderField:"Set-Cookie") == nil else { throw WireError.invalid }
                let expected = spec.route == .create ? 201 : spec.route == .logout ? 204 : 200
                guard reply.statusCode == expected else { throw WireError.status(reply.statusCode) }
                if expected == 204 { return }
                guard reply.mimeType == mime else { throw WireError.invalid }
                var buffer = Data()
                for try await byte in bytes {
                    try Task.checkCancellation()
                    buffer.append(byte)
                    if buffer.count == 4096 || (spec.route == .events && byte == 10) {
                        try await receive(buffer)
                        buffer.removeAll(keepingCapacity:true)
                    }
                }
                if !buffer.isEmpty { try await receive(buffer) }
            } catch let e as WireError { throw e }
            catch { throw WireError.interrupted }
        }, onCancel: { session.invalidateAndCancel() })
    }
}

struct MobileAPI: Sendable {
    let transport: any WireTransport
    private func send(_ request: WireRequest) async throws -> [String:Any] {
        var data = Data()
        try await transport.send(request) { bytes in
            guard bytes.count <= 1048576 - data.count else { throw WireError.invalid }
            data.append(bytes)
        }
        try Task.checkCancellation()
        if request.route == .logout {
            guard data.isEmpty else { throw WireError.invalid }
            return [:]
        }
        return try checkedObject(data)
    }

    func session(vault: any SessionVault) -> NativeSession {
        NativeSession(vault: vault, login: { email,password in
            try await issue(.login, ["email":email,"password":password])
        }, revoke: { proof in
            _ = try await send(WireRequest(.logout, fields:["refreshToken":String(decoding:proof,as:UTF8.self)]))
        }, exchange: { proof in
            try await issue(.refresh, ["refreshToken":String(decoding:proof,as:UTF8.self)])
        })
    }

    private func issue(_ op: Route, _ fields: [String:String]) async throws -> NativeSession.Pair {
        var o = try await send(WireRequest(op,fields:fields))
        if op == .login {
            guard let user=o.removeValue(forKey:"user") as? [String:Any], uuid(user["id"] as? String),
                  user["email"] is String, user["username"] is String else { throw WireError.invalid }
        }
        let expires = try date(o["accessExpiresAt"]), refresh = try date(o["refreshExpiresAt"])
        guard Set(o.keys) == ["sessionId","refreshToken","accessToken","accessExpiresAt","refreshExpiresAt","absoluteExpiresAt"],
              uuid(o["sessionId"] as? String), let proof=o["refreshToken"] as? String,
              let access=o["accessToken"] as? String, valid(access,"ma_[a-f0-9]{64}"),valid(proof,"mr_[a-f0-9]{64}"),
              expires > Date(), expires <= refresh, refresh <= (try date(o["absoluteExpiresAt"])) else { throw WireError.invalid }
        return (Data(proof.utf8), NativeAccess(token:access,expiresAt:expires))
    }

    func game(_ op: Route, id:String? = nil, access:String, fields:[String:Any]? = nil) async throws -> [String:Any] {
        guard !op.auth && op != .events else { throw WireError.invalid }
        let o = try await send(WireRequest(op,id:id,bearer:access,fields:fields))
        if [.join,.cancel,.status].contains(op) {
            guard Set(o.keys) == ["requestId","competition","timeControl","expiresAt","gameId","state"],
                  o["requestId"] as? String == (id ?? fields?["requestId"] as? String),
                  valid(o["state"] as? String,"waiting|matched|cancelled|expired"),
                  valid(o["competition"] as? String,"casual|ranked"),
                  valid(o["timeControl"] as? String,"3[+]2|5[+]3|10[+]5|15[+]10"),
                  (o["state"] as? String == "matched" ? uuid(o["gameId"] as? String) : o["gameId"] is NSNull)
                  else { throw WireError.invalid }
            _ = try date(o["expiresAt"])
        } else {
            if op == .create {
                guard let invitation=o["invitation"] as? [String:Any], valid(invitation["token"] as? String,"[a-f0-9]{64}") else { throw WireError.invalid }
                _ = try date(invitation["expiresAt"])
            }
            let game = op == .create ? o["game"] as? [String:Any] : o
            guard let game, let gid=game["id"] as? String, uuid(gid), id == nil || id == gid,
                  valid(game["state"] as? String,"waiting|active|finished"),valid(game["myColor"] as? String,"w|b"),
                  game["fen"] is String,game["initialFen"] is String,
                  let moves=game["moves"] as? [[String:Any]] else { throw WireError.invalid }
            _ = try wireVersion(game["version"])
            for move in moves {
                guard valid(move["from"] as? String,"[a-h][1-8]"),valid(move["to"] as? String,"[a-h][1-8]"),
                      move["san"] is String,move["promotion"] == nil || valid(move["promotion"] as? String,"[qrbn]") else { throw WireError.invalid }
            }
        }
        return o
    }
}
