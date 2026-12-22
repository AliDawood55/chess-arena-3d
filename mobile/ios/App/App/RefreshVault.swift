import Foundation
import Security

// Keep the refresh credential entirely native. Call off the main thread.
actor RefreshVault {
    private let service: String
    private let marker: URL
    init(service: String = (Bundle.main.bundleIdentifier ?? "com.royalarena.chess") + ".refresh.v1",
         marker: URL? = nil) {
        self.service = service
        self.marker = marker ?? URL.applicationSupportDirectory.appendingPathComponent("arena-install.v1")
    }

    // Keychain items can outlive the app container. Purge stale items before
    // marking a new installation. A locked Keychain must fail closed.
    private func ensureInstallation() throws {
        let manager = FileManager.default
        if manager.fileExists(atPath: marker.path) {
            guard try Data(contentsOf: marker) == Data([1]) else { throw failure(errSecDecode) }
            return
        }
        try clear()
        try manager.createDirectory(at: marker.deletingLastPathComponent(), withIntermediateDirectories: true)
        var file = marker
        try Data([1]).write(to: file, options: .atomic)
        var flags = URLResourceValues()
        flags.isExcludedFromBackup = true
        do { try file.setResourceValues(flags) }
        catch {
            try manager.removeItem(at: file)
            throw error
        }
    }
    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: "refresh",
         kSecAttrSynchronizable as String: false]
    }

    func store(_ credential: Data) throws {
        guard (1...8192).contains(credential.count) else { throw failure(errSecParam) }
        try ensureInstallation()
        let attributes: [String: Any] = [
            kSecValueData as String: credential,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            let item = query.merging(attributes) { _, value in value }
            status = SecItemAdd(item as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw failure(status) }
    }

    func retrieve() throws -> Data? {
        try ensureInstallation()
        var lookup = query
        lookup[kSecReturnData as String] = true
        lookup[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(lookup as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else { throw failure(status) }
        guard (1...8192).contains(data.count) else { throw failure(errSecDecode) }
        return data
    }

    func clear() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw failure(status) }
    }

    private func failure(_ status: OSStatus) -> NSError {
        NSError(domain: NSOSStatusErrorDomain, code: Int(status))
    }
}
