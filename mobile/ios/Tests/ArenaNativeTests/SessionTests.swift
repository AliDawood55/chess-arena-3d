import Foundation
import XCTest
@testable import ArenaNative

private actor MemoryVault: SessionVault {
    var value: Data? = Data([1])
    var writes = 0
    func retrieve() -> Data? { value }
    func store(_ credential: Data) { value = credential; writes += 1 }
    func clear() { value = nil }
}

final class SessionTests: XCTestCase {
    func testAvailabilityAndLogout() async throws {
        let vault = MemoryVault()
        let session = NativeSession(vault: vault) { _ in
            (Data([2]), NativeAccess(token: "mock", expiresAt: Date().addingTimeInterval(30)))
        }
        for (active, online) in [(true,false),(false,true)] {
            await session.availability(active: active, online: online)
            do { _ = try await session.refresh(); XCTFail("Unavailable session") }
            catch SessionFailure.unavailable {}
        }
        await session.availability(active: true, online: true)
        _ = try await session.refresh()
        let writes = await vault.writes
        XCTAssertEqual(writes, 1)
        try await session.logout()
        let remaining = await vault.retrieve()
        XCTAssertNil(remaining)
        do { _ = try await session.refresh(); XCTFail("Terminal session") }
        catch SessionFailure.unavailable {}
    }

    func testInvalidation() async throws {
        let vault = MemoryVault()
        let session = NativeSession(vault: vault) { _ in throw SessionFailure.rejected }
        await session.availability(active: true, online: true)
        do { _ = try await session.refresh(); XCTFail("Invalid credential") }
        catch SessionFailure.rejected {}
        let remaining = await vault.retrieve()
        XCTAssertNil(remaining)
    }

    func testKeychainDoesNotSurviveMissingInstallMarker() async throws {
        let id = "test.royal." + UUID().uuidString
        let marker = FileManager.default.temporaryDirectory.appendingPathComponent(id)
        defer { try? FileManager.default.removeItem(at: marker) }
        let vault = RefreshVault(service: id, marker: marker)
        try await vault.store(Data([1]))
        let value = try await vault.retrieve()
        XCTAssertTrue(value == Data([1]))
        try FileManager.default.removeItem(at: marker)
        let fresh = RefreshVault(service: id, marker: marker)
        let remaining = try await fresh.retrieve()
        XCTAssertNil(remaining)
        try await fresh.clear()
    }
    func testConcurrentRefreshAndLateLogout() async throws {
        let vault = MemoryVault()
        let started = expectation(description: "transport entered")
        let session = NativeSession(vault: vault) { _ in
            started.fulfill()
            try await Task.sleep(nanoseconds: 10_000_000_000)
            return (Data([2]), NativeAccess(token: "mock", expiresAt: Date()))
        }
        await session.availability(active: true, online: true)
        let first = Task { try await session.refresh() }
        await fulfillment(of: [started], timeout: 2)
        let second = Task { try await session.refresh() }
        try await session.logout()
        for request in [first, second] {
            do { _ = try await request.value; XCTFail("Late access after logout") }
            catch SessionFailure.unavailable {}
        }
        let remaining = await vault.retrieve()
        XCTAssertNil(remaining)
        let writes = await vault.writes
        XCTAssertEqual(writes, 0)
    }
}
