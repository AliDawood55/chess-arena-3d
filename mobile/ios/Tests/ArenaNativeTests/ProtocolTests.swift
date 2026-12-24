import XCTest
import Foundation
@testable import ArenaNative

private let sampleID = "afe01234-1234-1234-1234-123456789abc"
private let part = String(repeating:"b",count:64)
private let deadline = "2099-02-02T10:00:00.000Z"

private actor Store: SessionVault {
    var data: Data?
    var locked = false
    var writeFailure = false
    func failWrites() { writeFailure = true }
    func lock() { locked = true }
    func retrieve() throws -> Data? {
        if locked { throw SessionFailure.unavailable }
        return data
    }
    func store(_ credential: Data) throws {
        if writeFailure { throw SessionFailure.unavailable }
        data = credential
    }
    func clear() { data = nil }
}

private actor Fixture: WireTransport {
    var calls: [Route] = []
    var interrupted = false
    func interrupt() { interrupted = true }

    func send(_ request: WireRequest, receive: (Data) async throws -> Void) async throws {
        calls.append(request.route)
        if interrupted { throw WireError.interrupted }
        var reply: [String:Any] = ["sessionId":sampleID,"accessToken":"ma_"+part,
            "accessExpiresAt":deadline,"refreshExpiresAt":deadline,"absoluteExpiresAt":deadline]
        switch request.route {
        case .login:
            reply["user"] = ["id":sampleID,"email":"test@example.invalid","username":"fixture"]
            reply["refreshToken"] = "mr_"+part
        case .refresh: reply["refreshToken"] = "mr_"+String(repeating:"c",count:64)
        case .logout: return
        case .events:
            try await receive(Data("event: ready\ndata: {}\n\nevent: changed\ndata: {\"version\":4}\n\n".utf8))
            return
        case .snapshot:
            reply = ["id":sampleID,"version":4,"state":"active","myColor":"w",
                     "fen":"fixture","initialFen":"fixture","moves":[]]
        case .join,.status,.cancel:
            guard request.bearer == "ma_"+part else { throw WireError.status(401) }
            reply = ["state": request.route == .cancel ? "cancelled" : "waiting",
                     "gameId": NSNull(), "requestId":sampleID,"expiresAt":deadline,
                     "competition":"casual","timeControl":"3+2"]
        default: throw WireError.invalid
        }
        let bytes = try JSONSerialization.data(withJSONObject:reply)
        try await receive(Data(bytes.prefix(5)))
        try await receive(Data(bytes.dropFirst(5)))
    }
}

final class ProtocolTests: XCTestCase {
    func testBridgeContract() throws {
        let names=Route.allCases.compactMap { $0.operation }
        XCTAssertEqual(Set(names).count,37)
        XCTAssertNil(Route.refresh.operation)
        XCTAssertEqual(Route.deleteAccount.success,204)
        XCTAssertEqual(Route.report.success,202)
        XCTAssertEqual(Route.register.success,201)
        let access="ma_"+part
        let page=try WireRequest(.leaderboard,bearer:access,params:["limit":50,"offset":10000])
        XCTAssertEqual(page.path,"/api/v1/mobile/leaderboard?limit=50&offset=10000")
        XCTAssertThrowsError(try WireRequest(.leaderboard,bearer:access,params:["limit":51,"offset":0]))
        XCTAssertThrowsError(try WireRequest(.me,bearer:access,params:["url":"arbitrary"]))
        XCTAssertThrowsError(try WireRequest(.deleteAccount,bearer:access,fields:["confirm":"DELETE"]))
        let known=try WireRequest(.snapshot,id:sampleID,bearer:access,params:["knownVersion":0])
        XCTAssertEqual(known.knownVersion,0)
    }

    func testMonthlyParticipantRoutes() throws {
        let access="ma_"+part, month="2030-01"
        XCTAssertEqual(try WireRequest(.monthlyCurrent,bearer:access).path,"/api/v1/mobile/competitions/monthly")
        XCTAssertEqual(try WireRequest(.monthlyStandings,id:month,bearer:access).path,"/api/v1/mobile/competitions/monthly/"+month+"/standings")
        XCTAssertEqual(try WireRequest(.monthlyReady,id:month,bearer:access,fields:["fixtureId":"G10-R9-B5"]).path,"/api/v1/mobile/me/competitions/monthly/"+month+"/ready")
        _ = try WireRequest(.monthlyAct,id:month,bearer:access,fields:["action":"register","rulesVersion":"royal-monthly-v2"])
        _ = try WireRequest(.monthlyAppeal,id:month,bearer:access,fields:["fixtureId":"Tgroup-10-first-G3","reason":"Please review this result."])
        for invalid in ["../me","2030-13","2025-01"] {
            XCTAssertThrowsError(try WireRequest(.monthlyView,id:invalid,bearer:access))
        }
        XCTAssertThrowsError(try WireRequest(.monthlyReady,id:month,bearer:access,fields:["fixtureId":"../games"]))
        XCTAssertThrowsError(try WireRequest(.monthlyAct,id:month,bearer:access,fields:["action":"publish","rulesVersion":"royal-monthly-v2"]))
        XCTAssertThrowsError(try WireRequest(.monthlyAppeal,id:month,bearer:access,fields:["fixtureId":"G1-R1-B1","reason":"short"]))
        XCTAssertThrowsError(try WireRequest(.monthlyOwn,id:month))
        XCTAssertFalse(Route.allCases.contains(where:{$0.operation=="staff.monthly"}))
    }

    func testAllowlistAndDisabledOrigin() async throws {
        XCTAssertThrowsError(try checkedObject(Data(#"{"v":1,"v":2}"#.utf8)))
        XCTAssertThrowsError(try WireRequest(.snapshot,id:"../me",bearer:"ma_"+part))
        XCTAssertThrowsError(try WireRequest(.events,id:sampleID,bearer:"mr_"+part))
        XCTAssertThrowsError(try WireRequest(.press,id:sampleID,bearer:"ma_"+part,fields:["expectedVersion":true]))
        let req = try WireRequest(.snapshot,id:sampleID,bearer:"ma_"+part)
        XCTAssertEqual(req.path,"/api/v1/mobile/games/"+sampleID)
        do { try await NativeHTTPS().send(req) { _ in }; XCTFail("Host enabled") }
        catch WireError.disabled {}
    }

    func testRestoreSearchAndRevoke() async throws {
        let wire = Fixture(), vault = Store()
        let api = MobileAPI(transport:wire)
        let first = api.session(vault:vault)
        await first.availability(active:true,online:true)
        _ = try await first.login(email:"test@example.invalid",password:"fixture")
        let restored = api.session(vault:vault)
        await restored.availability(active:true,online:true)
        let ticket = SearchTicket(api:api,session:restored,id:sampleID,competition:"casual",control:"3+2")
        for route in [Route.join,.status,.cancel] { _ = try await ticket.request(route) }
        try await restored.logout()
        let remaining = try await vault.retrieve()
        let calls = await wire.calls
        XCTAssertNil(remaining)
        XCTAssertEqual(calls,[.login,.refresh,.join,.status,.cancel,.logout])
    }

    func testUnknownOutcomeAndLock() async throws {
        for locked in [false,true] {
            let wire = Fixture(), vault = Store()
            try await vault.store(Data(("mr_"+part).utf8))
            let session = MobileAPI(transport:wire).session(vault:vault)
            await session.availability(active:true,online:true)
            if locked { await vault.lock() }
            await wire.interrupt()
            for _ in 0..<2 {
                do { _ = try await session.refresh(); XCTFail("Unexpected access") }
                catch SessionFailure.unavailable {}
            }
            let calls = await wire.calls
            XCTAssertEqual(calls,locked ? [] : [.refresh])
            if !locked {
                let remaining = try await vault.retrieve()
                XCTAssertNil(remaining)
            }
        }
    }

    func testLostVaultWriteRevokesIssuedPair() async throws {
        let wire = Fixture(), vault = Store()
        await vault.failWrites()
        let session = MobileAPI(transport:wire).session(vault:vault)
        await session.availability(active:true,online:true)
        do {
            _ = try await session.login(email:"test@example.invalid",password:"fixture")
            XCTFail("Access without storage")
        } catch SessionFailure.unavailable {}
        let calls = await wire.calls
        XCTAssertEqual(calls,[.login,.logout])
    }

    func testReadyRequiresSnapshotAndStopRetiresStream() async throws {
        let wire = Fixture(), vault = Store()
        let api = MobileAPI(transport:wire)
        let session = api.session(vault:vault)
        try await vault.store(Data(("mr_"+part).utf8))
        await session.availability(active:true,online:true)
        let ready = expectation(description:"received authoritative snapshot")
        let live = LiveGame(api:api,session:session) { data in
            guard let object = try? checkedObject(data), object["version"] as? Int == 4 else {
                XCTFail("Invalid snapshot")
                return
            }
            ready.fulfill()
        }
        await live.follow(sampleID)
        await live.follow(sampleID)
        await fulfillment(of:[ready],timeout:3)
        await live.stop()
        let calls = await wire.calls
        XCTAssertEqual(calls,[.refresh,.events,.snapshot])
    }

    func testFragmentsAndLimits() throws {
        var parser = EventDecoder()
        let sample = "event: ready\r\ndata: {}\r\n\r\n: heartbeat\n\nevent: changed\ndata: {\"version\":3}\n\n"
        let events = try sample.utf8.flatMap { try parser.feed(Data([$0])) }
        XCTAssertEqual(events,[.ready,.heartbeat,.changed(3)])
        XCTAssertThrowsError(try parser.feed(Data(repeating:65,count:1025)))
    }

    func testVerifiedColdAndWarmDeliveryAndDeletion() async throws {
        var disabled = VerifiedLinks(), inbox = VerifiedLinks(fixture:())
        for kind in ["invite","verify-email","reset-password"] {
            let link = "https://links.invalid/#"+kind+"="+part
            XCTAssertFalse(disabled.offer(link,verified:true))
            XCTAssertFalse(inbox.offer(link,verified:false))
            XCTAssertFalse(inbox.offer(link+"&x=1",verified:true))
            XCTAssertTrue(inbox.offer(link,verified:true))
            XCTAssertEqual(inbox.consume()?.0,kind)
            XCTAssertFalse(inbox.offer(link,verified:true))
        }
        let vault = Store()
        try await vault.store(Data([1]))
        try await MobileAPI(transport:Fixture()).session(vault:vault).accountDeleted()
        let remaining = try await vault.retrieve()
        XCTAssertNil(remaining)
    }
}
