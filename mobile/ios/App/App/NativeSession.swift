import Foundation

protocol SessionVault: Sendable {
    func retrieve() async throws -> Data?
    func store(_ credential: Data) async throws
    func clear() async throws
}

extension RefreshVault: SessionVault {}

struct NativeAccess: Sendable {
    let token: String
    let expiresAt: Date
}

enum SessionFailure: Error { case rejected, unavailable, clearFailed }

// A single instance represents one login. No HTTP implementation or JS entry point.
actor NativeSession {
    typealias Exchange = @Sendable (Data) async throws -> (Data, NativeAccess)
    private let vault: any SessionVault
    private let exchange: Exchange
    private var pending: Task<NativeAccess, Error>?
    private var active = false
    private var online = false
    private var closed = false

    init(vault: any SessionVault, exchange: @escaping Exchange) {
        self.vault = vault
        self.exchange = exchange
    }

    func availability(active: Bool, online: Bool) {
        self.active = active
        self.online = online
    }

    func refresh() async throws -> NativeAccess {
        guard active && online && !closed else { throw SessionFailure.unavailable }
        if pending == nil {
            pending = Task { try await self.rotate() }
        }
        guard let flight = pending else { throw SessionFailure.unavailable }
        let result = try await flight.value
        guard active && online && !closed else { throw SessionFailure.unavailable }
        return result
    }

    private func rotate() async throws -> NativeAccess {
        defer { pending = nil }
        do {
            guard !closed && active && online else { throw SessionFailure.unavailable }
            guard let current = try await vault.retrieve() else { throw SessionFailure.rejected }
            guard !closed && active && online else { throw SessionFailure.unavailable }
            let (next, access) = try await exchange(current)
            guard !closed else { throw SessionFailure.unavailable }
            try await vault.store(next)
            return access
        } catch SessionFailure.rejected {
            closed = true
            do { try await vault.clear() } catch { throw SessionFailure.clearFailed }
            throw SessionFailure.rejected
        } catch {
            throw SessionFailure.unavailable
        }
    }

    func logout() async throws {
        closed = true
        pending?.cancel()
        // A write already executing on the vault must settle before the final clear.
        if let flight = pending { _ = await flight.result }
        do { try await vault.clear() } catch { throw SessionFailure.clearFailed }
    }
}
