import Foundation

@main struct VaultSmoke {
    static func main() async throws {
        let vault = RefreshVault(service: "test.royal." + UUID().uuidString)
        do {
            let mock = Data("disposable".utf8)
            try await vault.store(mock)
            let value = try await vault.retrieve()
            try await vault.clear()
            let cleared = try await vault.retrieve()
            guard value == mock && cleared == nil else { throw CocoaError(.fileReadCorruptFile) }
        } catch {
            try await vault.clear()
            throw error
        }
    }
}
