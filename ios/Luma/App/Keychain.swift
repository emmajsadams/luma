import Foundation
import Security

/// Holds the connection. Readable after the first unlock so background sync works, and never leaves this phone in a backup.
enum Keychain {
    private static let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "com.emmajsadams.luma", kSecAttrAccount: "connection"]

    static func load() -> Connection? {
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query.merging([kSecReturnData: true]) { $1 } as CFDictionary, &item)
        guard status == errSecSuccess, let data = item as? Data else { return nil }
        return try? JSONDecoder().decode(Connection.self, from: data)
    }
    static func save(_ connection: Connection) throws {
        SecItemDelete(query as CFDictionary)
        let item = query.merging([kSecValueData: try JSONEncoder().encode(connection), kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 }
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw LumaError.unexpected("keychain \(status)") }
    }
    static func clear() { SecItemDelete(query as CFDictionary) }
}
