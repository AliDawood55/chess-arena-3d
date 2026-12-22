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

// One actor per account. Wait for logout to complete before a new owner uses the vault.
actor NativeSession {
    typealias Pair = (Data, NativeAccess)
    typealias Exchange = @Sendable (Data) async throws -> Pair
    typealias Login = @Sendable (String, String) async throws -> Pair
    typealias Revoke = @Sendable (Data) async throws -> Void
    private let vault: any SessionVault
    private let exchange: Exchange
    private let signIn: Login?
    private let revoke: Revoke?
    private var pending: Task<NativeAccess, Error>?
    private var rotating: Data?
    private var lateProof: Data?
    private var cached: NativeAccess?
    private var active = false
    private var online = false
    private var closed = false

    init(vault: any SessionVault, login: Login? = nil, revoke: Revoke? = nil,
         exchange: @escaping Exchange) {
        self.vault = vault
        self.signIn = login
        self.revoke = revoke
        self.exchange = exchange
    }

    func restore(_ access:NativeAccess) {
        guard !closed, pending == nil, cached == nil else { return }
        active = true
        online = true
        cached = access
    }

    func availability(active: Bool, online: Bool) {
        self.active = active
        self.online = online
    }

    func access() async throws -> NativeAccess {
        guard active && online && !closed else { throw SessionFailure.unavailable }
        if pending == nil, let cached, cached.expiresAt.timeIntervalSinceNow > 15 { return cached }
        return try await refresh()
    }

    func login(email: String, password: String) async throws -> NativeAccess {
        guard signIn != nil, pending == nil, cached == nil else { throw SessionFailure.unavailable }
        return try await begin((email,password))
    }

    func refresh() async throws -> NativeAccess { try await begin(nil) }

    private func begin(_ input: (String,String)?) async throws -> NativeAccess {
        guard active && online && !closed else { throw SessionFailure.unavailable }
        if pending == nil { pending = Task { try await self.issue(input) } }
        guard let flight = pending else { throw SessionFailure.unavailable }
        let result = try await flight.value
        guard active && online && !closed else { throw SessionFailure.unavailable }
        return result
    }

    private func issue(_ input: (String,String)?) async throws -> NativeAccess {
        defer { pending = nil; rotating = nil }
        guard !closed && active && online else { throw SessionFailure.unavailable }
        let current = try await vault.retrieve()
        guard !closed && active && online else { throw SessionFailure.unavailable }
        if input != nil && current != nil { throw SessionFailure.unavailable }
        cached = nil
        var issued: Data?
        do {
            let pair: Pair
            if let input, let signIn {
                pair = try await signIn(input.0, input.1)
            } else {
                guard let current else { throw SessionFailure.rejected }
                // Crash or unknown server outcome must never allow replay of this proof.
                rotating = current
                try await vault.clear()
                guard !closed else { throw SessionFailure.unavailable }
                pair = try await exchange(current)
            }
            issued = pair.0
            guard !closed else { throw SessionFailure.unavailable }
            try await vault.store(pair.0)
            guard !closed else { throw SessionFailure.unavailable }
            cached = pair.1
            return pair.1
        } catch {
            if !closed {
                closed = true
                var failed = false
                do { try await vault.clear() } catch { failed = true }
                if let issued, let revoke {
                    do { try await revoke(issued) } catch { throw SessionFailure.unavailable }
                }
                if failed { throw SessionFailure.clearFailed }
            } else if let issued { lateProof = issued }
            if case SessionFailure.rejected = error { throw SessionFailure.rejected }
            throw SessionFailure.unavailable
        }
    }

    func logout() async throws { try await finish(revokeServer: true) }
    func accountDeleted() async throws { try await finish(revokeServer: false) }

    private func finish(revokeServer: Bool) async throws {
        guard !closed else { return }
        closed = true
        defer { lateProof = nil }
        cached = nil
        let original = rotating
        if let flight = pending { _ = await flight.result }
        var proof = lateProof ?? original
        var unavailable = false
        if revokeServer && proof == nil {
            do { proof = try await vault.retrieve() } catch { unavailable = true }
        }
        var clearFailed = false
        do { try await vault.clear() } catch { clearFailed = true }
        if revokeServer, let proof, let revoke {
            do { try await revoke(proof) } catch { unavailable = true }
        }
        if clearFailed { throw SessionFailure.clearFailed }
        if unavailable { throw SessionFailure.unavailable }
    }
}
