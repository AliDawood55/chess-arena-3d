import Foundation
import CoreFoundation

enum WireError: Error { case invalid, disabled, status(Int), interrupted }

enum Route: CaseIterable, Sendable {
    case login
    case register
    case logout
    case logoutAll
    case changePassword
    case resetRequest
    case resetConfirm
    case verifyRequest
    case verifyConfirm
    case deleteAccount
    case me
    case avatar
    case progression
    case boards
    case selectBoard
    case leaderboard
    case list
    case open
    case create
    case previewInvite
    case redeem
    case snapshot
    case players
    case move
    case press
    case resign
    case report
    case join
    case cancel
    case status
    case monthlyCurrent
    case monthlyView
    case monthlyStandings
    case monthlyOwn
    case monthlyAct
    case monthlyReady
    case monthlyAppeal
    case refresh
    case events
    var rawValue: String {
        switch self {
        case .login: return "auth/login"
        case .register: return "auth/register"
        case .logout: return "auth/logout"
        case .logoutAll: return "auth/logout-all"
        case .changePassword: return "auth/password/change"
        case .resetRequest: return "auth/password/reset/request"
        case .resetConfirm: return "auth/password/reset/confirm"
        case .verifyRequest: return "auth/email/request"
        case .verifyConfirm: return "auth/email/confirm"
        case .deleteAccount: return "auth/delete-account"
        case .me: return "me"
        case .avatar: return "me/avatar"
        case .progression: return "me/progression"
        case .boards: return "me/boards"
        case .selectBoard: return "me/boards"
        case .leaderboard: return "leaderboard"
        case .list: return "games"
        case .open: return "games/open"
        case .create: return "games"
        case .previewInvite: return "invitations/preview"
        case .redeem: return "invitations/redeem"
        case .snapshot: return "games/#"
        case .players: return "games/#/players"
        case .move: return "games/#/moves"
        case .press: return "games/#/clock/press"
        case .resign: return "games/#/resign"
        case .report: return "games/#/report"
        case .join: return "matchmaking/join"
        case .cancel: return "matchmaking/cancel"
        case .status: return "matchmaking/#"
        case .monthlyCurrent: return "competitions/monthly"
        case .monthlyView: return "competitions/monthly/#"
        case .monthlyStandings: return "competitions/monthly/#/standings"
        case .monthlyOwn,.monthlyAct: return "me/competitions/monthly/#"
        case .monthlyReady: return "me/competitions/monthly/#/ready"
        case .monthlyAppeal: return "me/competitions/monthly/#/appeal"
        case .refresh: return "auth/refresh"
        case .events: return "games/#/events"
        }
    }
    var operation: String? {
        switch self {
        case .login: return "auth.login"
        case .register: return "auth.register"
        case .logout: return "auth.logout"
        case .logoutAll: return "auth.logoutAll"
        case .changePassword: return "auth.changePassword"
        case .resetRequest: return "auth.resetRequest"
        case .resetConfirm: return "auth.resetConfirm"
        case .verifyRequest: return "auth.verifyRequest"
        case .verifyConfirm: return "auth.verifyConfirm"
        case .deleteAccount: return "auth.deleteAccount"
        case .me: return "account.me"
        case .avatar: return "account.avatar"
        case .progression: return "account.progression"
        case .boards: return "account.boards"
        case .selectBoard: return "account.selectBoard"
        case .leaderboard: return "account.leaderboard"
        case .list: return "games.list"
        case .open: return "games.open"
        case .create: return "games.create"
        case .previewInvite: return "games.previewInvite"
        case .redeem: return "games.redeemInvite"
        case .snapshot: return "games.snapshot"
        case .players: return "games.players"
        case .move: return "games.move"
        case .press: return "games.pressClock"
        case .resign: return "games.resign"
        case .report: return "games.report"
        case .join: return "queue.join"
        case .cancel: return "queue.cancel"
        case .status: return "queue.status"
        case .monthlyCurrent: return "monthly.current"
        case .monthlyView: return "monthly.view"
        case .monthlyStandings: return "monthly.standings"
        case .monthlyOwn: return "monthly.own"
        case .monthlyAct: return "monthly.act"
        case .monthlyReady: return "monthly.ready"
        case .monthlyAppeal: return "monthly.appeal"
        case .events,.refresh: return nil
        }
    }
    var auth: Bool { [.login,.register,.refresh,.logout,.resetRequest,.resetConfirm].contains(self) }
    var read: Bool { [.me,.progression,.boards,.leaderboard,.open,.list,.snapshot,.players,.status,.events,.monthlyCurrent,.monthlyView,.monthlyStandings,.monthlyOwn].contains(self) }
    var monthlyMonth: Bool { [.monthlyView,.monthlyStandings,.monthlyOwn,.monthlyAct,.monthlyReady,.monthlyAppeal].contains(self) }
    var success: Int {
        switch self {
        case .register,.create: return 201
        case .resetRequest,.verifyRequest,.report: return 202
        case .logout,.logoutAll,.changePassword,.deleteAccount,.resetConfirm: return 204
        default: return 200
        }
    }
}

// Foundation collapses duplicate keys. Check nesting and keys before decoding.
func checkedObject(_ data: Data) throws -> [String:Any] {
    guard let value = try checkedJSON(data) as? [String:Any] else { throw WireError.invalid }
    return value
}
private func checkedJSON(_ data: Data) throws -> Any {
    guard data.count <= 2097152, String(data:data,encoding:.utf8) != nil else { throw WireError.invalid }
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
          let object = try? JSONSerialization.jsonObject(with:data) else { throw WireError.invalid }
    return object
}

private func valid(_ value: String?, _ pattern: String) -> Bool {
    guard let value else { return false }
    return value.range(of: "\\A(?:" + pattern + ")\\z", options: .regularExpression) != nil
}
private func month(_ value: String?) -> Bool {
    valid(value,"(?:202[6-9]|20[3-9][0-9])-(?:0[1-9]|1[0-2])")
}
private func fixture(_ value: String?) -> Bool {
    valid(value,"(?:G(?:[1-9]|10)-R[1-9]-B[1-5]|K[1-4]-[1-8]-G(?:[1-9][0-9]{0,2}|1000)|T(?:group-(?:[1-9]|10)-(?:first|second)|best-runners-up)-G[1-9][0-9]{0,2})")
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
    let knownVersion: Int?
    init(_ route: Route, id: String? = nil, bearer: String? = nil, fields: [String:Any]? = nil, params: [String:Any] = [:]) throws {
        guard (route.monthlyMonth ? month(id) : route.rawValue.contains("#") ? uuid(id) : id == nil),
              (route.auth ? bearer == nil : valid(bearer,"ma_[a-f0-9]{64}")),
              route.read == (fields == nil) else { throw WireError.invalid }
        self.route = route
        var suffix = ""
        if route == .leaderboard {
            let limit = try wireVersion(params["limit"]), offset = try wireVersion(params["offset"])
            guard params.count == 2, (1...50).contains(limit), offset <= 10000 else { throw WireError.invalid }
            suffix = "?limit=\(limit)&offset=\(offset)"
        } else if !params.isEmpty && !(route == .snapshot && Set(params.keys) == ["knownVersion"]) {
            throw WireError.invalid
        }
        knownVersion = try params["knownVersion"].map { try wireVersion($0) }
        self.path = "/api/v1/mobile/" + route.rawValue.replacingOccurrences(of: "#", with: id ?? "") + suffix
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
            case .register:
                guard keys == ["username","email","password"], keys.allSatisfy({field($0)?.isEmpty == false}) else { throw WireError.invalid }
            case .logoutAll,.verifyRequest:
                guard keys.isEmpty else { throw WireError.invalid }
            case .resetRequest:
                guard keys == ["email"], field("email")?.isEmpty == false else { throw WireError.invalid }
            case .resetConfirm:
                guard keys == ["token","newPassword"],valid(field("token"),"[a-f0-9]{64}"),field("newPassword")?.isEmpty == false else { throw WireError.invalid }
            case .changePassword:
                guard keys == ["currentPassword","newPassword"],keys.allSatisfy({field($0)?.isEmpty == false}) else { throw WireError.invalid }
            case .deleteAccount:
                guard keys == ["currentPassword","confirm"],field("confirm") == "DELETE",field("currentPassword")?.isEmpty == false else { throw WireError.invalid }
            case .avatar:
                guard keys == ["avatar"],fields["avatar"] is NSNull || valid(field("avatar"),"data:image/jpeg;base64,[a-zA-Z0-9+/]{1,10975}={0,2}") else { throw WireError.invalid }
            case .monthlyAct:
                guard keys == ["action","rulesVersion"],valid(field("action"),"register|check-in|withdraw"),valid(field("rulesVersion"),"royal-monthly-v[12]") else { throw WireError.invalid }
            case .monthlyReady:
                guard keys == ["fixtureId"],fixture(field("fixtureId")) else { throw WireError.invalid }
            case .monthlyAppeal:
                guard keys == ["fixtureId","reason"],fixture(field("fixtureId")),let reason=field("reason"),
                      reason.trimmingCharacters(in:.whitespacesAndNewlines).utf16.count >= 12,reason.utf16.count <= 500 else { throw WireError.invalid }
            case .report:
                guard keys == ["reason"],valid(field("reason"),"engine_assistance|rating_manipulation|other_fair_play") else { throw WireError.invalid }
            case .selectBoard:
                guard keys == ["boardId"],valid(field("boardId"),"[a-z-]{1,64}") else { throw WireError.invalid }
            case .verifyConfirm,.previewInvite,.redeem:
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
        if let known = spec.knownVersion { request.setValue(String(known), forHTTPHeaderField:"X-Game-Version") }
        let outbound = request
        try await withTaskCancellationHandler(operation: {
            try Task.checkCancellation()
            do {
                let (bytes, raw) = try await session.bytes(for: outbound, delegate: NoRedirects())
                guard let reply = raw as? HTTPURLResponse, reply.url == url,
                      reply.value(forHTTPHeaderField:"Set-Cookie") == nil else { throw WireError.invalid }
                let expected = spec.route.success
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
    fileprivate func send(_ request: WireRequest) async throws -> [String:Any] {
        var data = Data()
        try await transport.send(request) { bytes in
            guard bytes.count <= 2097152 - data.count else { throw WireError.invalid }
            data.append(bytes)
        }
        try Task.checkCancellation()
        if request.route.success == 204 {
            guard data.isEmpty else { throw WireError.invalid }
            return [:]
        }
        if [.list,.open].contains(request.route) {
            guard let games = try checkedJSON(data) as? [[String:Any]], games.allSatisfy({uuid($0["id"] as? String)}) else { throw WireError.invalid }
            return ["items":games]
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
        let issuedPair = try await issued(op,fields)
        return issuedPair.0
    }
    fileprivate func issued(_ op: Route,_ fields:[String:String]) async throws -> (NativeSession.Pair,[String:Any]) {
        var o = try await send(WireRequest(op,fields:fields))
        var profile = [String:Any]()
        if op == .login || op == .register {
            guard let user=o.removeValue(forKey:"user") as? [String:Any], uuid(user["id"] as? String),
                  user["email"] is String, user["username"] is String else { throw WireError.invalid }
            profile = user
        }
        let expires = try date(o["accessExpiresAt"]), refresh = try date(o["refreshExpiresAt"])
        guard Set(o.keys) == ["sessionId","refreshToken","accessToken","accessExpiresAt","refreshExpiresAt","absoluteExpiresAt"],
              uuid(o["sessionId"] as? String), let proof=o["refreshToken"] as? String,
              let access=o["accessToken"] as? String, valid(access,"ma_[a-f0-9]{64}"),valid(proof,"mr_[a-f0-9]{64}"),
              expires > Date(), expires <= refresh, refresh <= (try date(o["absoluteExpiresAt"])) else { throw WireError.invalid }
        return ((Data(proof.utf8), NativeAccess(token:access,expiresAt:expires)),profile)
    }

    func game(_ op: Route, id:String? = nil, access:String, fields:[String:Any]? = nil, params:[String:Any] = [:]) async throws -> [String:Any] {
        guard !op.auth && op != .events else { throw WireError.invalid }
        let spec = try WireRequest(op,id:id,bearer:access,fields:fields,params:params)
        let o = try await send(spec)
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
                  game["fen"] is String else { throw WireError.invalid }
            if game["unchanged"] != nil {
                guard op == .snapshot,game["unchanged"] as? Bool == true,
                      try wireVersion(game["version"]) == spec.knownVersion else { throw WireError.invalid }
                return o
            }
            guard game["initialFen"] is String,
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

private func validateProfile(_ p:[String:Any]) throws {
    guard Set(p.keys)==["id","username","email","avatar","createdAt","emailVerified"],
          uuid(p["id"] as? String),p["username"] is String,p["email"] is String,
          p["avatar"] is NSNull || p["avatar"] is String,
          let verified=p["emailVerified"] as? NSNumber,CFGetTypeID(verified)==CFBooleanGetTypeID()
          else { throw WireError.invalid }
    _ = try date(p["createdAt"])
}

private func safePayload(_ value: Any) throws {
    let forbidden = ["accesstoken","refreshtoken","sessionid","familyid","accesshash","tokenhash","passwordhash",
                     "authorization","cookie","setcookie","password","currentpassword","newpassword"]
    if let object = value as? [String:Any] {
        for (key,item) in object {
            let normalized = key.lowercased().filter { $0 != "_" && $0 != "-" }
            guard !forbidden.contains(normalized) else { throw WireError.invalid }
            try safePayload(key)
            try safePayload(item)
        }
    } else if let list = value as? [Any] {
        for item in list { try safePayload(item) }
    } else if let text = value as? String, text.range(of:"m[ar]_[a-f0-9]{64}", options:[.regularExpression,.caseInsensitive]) != nil {
        throw WireError.invalid
    }
}

// No WKScriptMessageHandler registration in App. One owner per Keychain namespace.
actor RendererExchange {
    private let api: MobileAPI
    private let vault: any SessionVault
    private var current: NativeSession
    private var epoch = 0
    private var changing = false
    init(api: MobileAPI, vault: any SessionVault) {
        self.api = api
        self.vault = vault
        self.current = api.session(vault:vault)
    }
    private func replace() {
        epoch += 1
        current = api.session(vault:vault)
    }
    private func execute(_ input: [String:Any]) async throws -> (Int,Any) {
        guard !changing, Set(input.keys) == ["operation","body","params","deadlineMs"],
              let name=input["operation"] as? String,
              let op=Route.allCases.first(where: { $0.operation == name }),
              var params=input["params"] as? [String:Any],
              (1...60000).contains(try wireVersion(input["deadlineMs"])) else { throw WireError.invalid }
        let fields=input["body"] as? [String:Any]
        guard (op.read ? input["body"] is NSNull : fields != nil) else { throw WireError.invalid }
        var id: String?
        if op.rawValue.contains("#") {
            id=params.removeValue(forKey:op.monthlyMonth ? "month" : op == .status ? "requestId" : "gameId") as? String
            guard op.monthlyMonth ? month(id) : uuid(id) else { throw WireError.invalid }
        }
        guard params.isEmpty || [.snapshot,.leaderboard].contains(op) else { throw WireError.invalid }
        let exclusive = op == .login || op == .register || op.success == 204
        if exclusive { changing=true;epoch += 1 }
        defer { if exclusive { changing=false } }
        let stamp=epoch, owner=current
        await owner.availability(active:true,online:true)
        try Task.checkCancellation()
        if op == .register || op == .login {
            guard let credentials=fields as? [String:String], try await vault.retrieve() == nil else { throw WireError.invalid }
            let (pair,profile)=try await api.issued(op,credentials)
            do {
                try validateProfile(profile)
                try safePayload(profile)
                try Task.checkCancellation()
                try await vault.store(pair.0)
                try Task.checkCancellation()
                replace()
                await current.restore(pair.1)
                return (op.success,profile)
            } catch {
                replace()
                try await vault.clear()
                throw error
            }
        }
        if op == .logout {
            guard fields?.isEmpty == true else { throw WireError.invalid }
            defer { replace() }
            guard try await vault.retrieve() != nil else { throw WireError.status(401) }
            try await owner.logout()
            return (204,NSNull())
        }
        let bearer: String?
        if op.auth { bearer=nil }
        else {
            do { bearer=try await owner.access().token }
            catch { throw WireError.status(401) }
        }
        guard stamp == epoch else { throw WireError.interrupted }
        let result:[String:Any]
        do {
            if [.create,.redeem,.move,.press,.resign,.snapshot,.join,.status,.cancel].contains(op), let bearer {
                result=try await api.game(op,id:id,access:bearer,fields:fields,params:params)
            } else {
                let request=try WireRequest(op,id:id,bearer:bearer,fields:fields,params:params)
                result=try await api.send(request)
            }
        } catch {
            let uncertain:Bool
            if case WireError.status(let status)=error { uncertain=status >= 500 }
            else { uncertain=true }
            let unauthorized:Bool
            if case WireError.status(401)=error { unauthorized=bearer != nil }
            else { unauthorized=false }
            if (op.success == 204 && uncertain || unauthorized) && stamp == epoch {
                try await owner.accountDeleted()
                replace()
            }
            throw error
        }
        guard stamp == epoch else { throw WireError.interrupted }
        if op.success == 204 {
            try await owner.accountDeleted()
            replace()
            return (204,NSNull())
        }
        if op.success == 202 {
            guard result.count == 1, let accepted=result["accepted"] as? NSNumber,
                  CFGetTypeID(accepted)==CFBooleanGetTypeID(), accepted.boolValue else { throw WireError.invalid }
        }
        if op == .list || op == .open {
            guard let list=result["items"] as? [[String:Any]] else { throw WireError.invalid }
            return (200,list)
        }
        switch op {
        case .me,.avatar,.verifyConfirm:
            try validateProfile(result)
        case .leaderboard:
            guard result["players"] is [Any], try wireVersion(result["limit"]) == wireVersion(params["limit"]),
                  try wireVersion(result["offset"]) == wireVersion(params["offset"]) else { throw WireError.invalid }
        case .boards,.selectBoard:
            guard result["boards"] is [Any], result["selectedId"] is String else { throw WireError.invalid }
        case .progression:
            guard result["achievements"] is [Any],result["rewards"] is [String:Any] else { throw WireError.invalid }
        case .players:
            guard result["white"] is [String:Any],result["black"] != nil else { throw WireError.invalid }
        case .previewInvite:
            guard result["username"] is String,result["timeControl"] is String else { throw WireError.invalid }
        case .monthlyCurrent:
            guard Set(result.keys)==["month"],result["month"] is NSNull || month(result["month"] as? String) else { throw WireError.invalid }
        case .monthlyView,.monthlyOwn,.monthlyAct,.monthlyReady,.monthlyAppeal:
            guard result["month"] as? String == id,result["phase"] is String,result["rulesVersion"] is String else { throw WireError.invalid }
            if op != .monthlyView {
                guard result["fixtures"] is [Any],result["entry"] != nil else { throw WireError.invalid }
            }
        case .monthlyStandings:
            guard result["groups"] is [Any] else { throw WireError.invalid }
        default: break
        }
        return (op.success,result)
    }

    func response(_ input:Data) async throws -> Data {
        let status:Int, body:Any
        do {
            let (code,value)=try await execute(checkedObject(input))
            try Task.checkCancellation()
            try safePayload(value)
            status=code
            if code==204 { body=NSNull() }
            else {
                let json=try JSONSerialization.data(withJSONObject:value,options:.withoutEscapingSlashes)
                guard json.count<=2097152 else { throw WireError.invalid }
                body=String(decoding:json,as:UTF8.self)
            }
        } catch WireError.status(let code) {
            guard [400,401,403,404,405,409,413,415,429,500,502,503,504].contains(code) else { throw WireError.invalid }
            return try JSONSerialization.data(withJSONObject:["status":code,"body":"{\"message\":\"Mobile request failed\"}"] as [String:Any])
        }
        return try JSONSerialization.data(withJSONObject:["status":status,"body":body])
    }

    // One stream attempt only. The shared room owns reconnection and snapshot reconciliation.
    func events(game:String, notify:@escaping @Sendable (Int) async -> Void) async throws {
        guard !changing,uuid(game) else { throw WireError.invalid }
        let stamp=epoch, owner=current
        await owner.availability(active:true,online:true)
        let access=try await owner.access()
        let request=try WireRequest(.events,id:game,bearer:access.token)
        var parser=EventDecoder()
        try await api.transport.send(request) { bytes in
            try Task.checkCancellation()
            guard stamp == self.epoch, access.expiresAt.timeIntervalSinceNow>15 else { throw WireError.interrupted }
            for event in try parser.feed(bytes) {
                switch event {
                case .ready: await notify(-1)
                case .changed(let version): await notify(version)
                case .heartbeat: break
                }
            }
        }
    }
}
