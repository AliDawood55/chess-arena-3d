import XCTest
import Foundation
@testable import ArenaNative

private let sampleID = "afe01234-1234-1234-1234-123456789abc"
private let part = String(repeating:"b",count:64)
private let deadline = "2099-02-02T10:00:00.000Z"

private actor Store: SessionVault {
    var data: Data?
    var locked = false
    func lock() { locked = true }
    func retrieve() throws -> Data? {
        if locked { throw SessionFailure.unavailable }
        return data
    }
    func store(_ credential: Data) { data = credential }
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
            await vault.store(Data(("mr_"+part).utf8))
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
        await vault.store(Data([1]))
        try await MobileAPI(transport:Fixture()).session(vault:vault).accountDeleted()
        let remaining = try await vault.retrieve()
        XCTAssertNil(remaining)
    }
}
