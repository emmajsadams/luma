import Foundation

struct Connection: Codable, Equatable, Sendable {
    var url: URL
    var token: String

    /// Reads the link in the QR code from `pnpm luma:token pair <name>`.
    init?(link: URL) {
        guard link.scheme == "luma", link.host() == "connect",
              let items = URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
        self.init(address: items.first { $0.name == "url" }?.value ?? "", token: items.first { $0.name == "token" }?.value ?? "")
    }
    init?(address: String, token: String) {
        let address = address.trimmingCharacters(in: .whitespacesAndNewlines), token = token.trimmingCharacters(in: .whitespacesAndNewlines)
        // HTTPS only: the token gives full access to everything in Luma.
        guard let url = URL(string: address), url.scheme == "https", url.host() != nil, url.user() == nil,
              token.wholeMatch(of: /luma_[A-Za-z0-9_-]{43}/) != nil else { return nil }
        self.url = url
        self.token = token
    }
}

enum LumaError: LocalizedError, Equatable {
    case notConnected, unreachable, unauthorized, conflict, rejected(String), unexpected(String)

    var errorDescription: String? {
        switch self {
        case .notConnected: "Connect to Luma in Settings first."
        case .unreachable: "Can't reach Luma. Check that Tailscale is on and your Mac is awake."
        case .unauthorized: "This phone's access was revoked or is wrong. Pair it again in Settings."
        case .conflict: "This was changed somewhere else, so nothing was saved. You're now seeing the latest version. Try again."
        case .rejected(let message): message
        case .unexpected(let detail): "Luma gave an unexpected answer (\(detail))."
        }
    }
}

protocol LumaAPI: Sendable {
    /// Calls one MCP tool and returns the JSON it answered with.
    func call(_ tool: String, _ arguments: [String: JSONValue]) async throws -> Data
}

extension LumaAPI {
    func call<T: Decodable>(_ tool: String, _ arguments: [String: JSONValue] = [:], as type: T.Type) async throws -> T {
        let data = try await call(tool, arguments)
        do { return try JSONDecoder().decode(T.self, from: data) } catch { throw LumaError.unexpected("\(tool) result") }
    }

    /// Every open task, page by page. Pages overlap by one task: if that task is not where it was, the list moved while
    /// it was being read and something may have been skipped, so start again.
    func openTasks() async throws -> [LumaTask] {
        attempts: for _ in 0..<4 {
            var found: [LumaTask] = []
            while true {
                let page = try await call("find_tasks", ["limit": .int(200), "offset": .int(max(0, found.count - 1))], as: TaskPage.self)
                if let last = found.last {
                    guard page.tasks.first?.id == last.id else { continue attempts }
                    found.removeLast()
                }
                let before = found.count
                found += page.tasks
                guard Set(found.map(\.id)).count == found.count, !page.truncated || found.count > before + 1 else { continue attempts }
                if !page.truncated { return found }
            }
        }
        throw LumaError.unexpected("tasks kept changing while loading")
    }
}

/// Talks to the same MCP endpoint as every other client, so the phone needs no API of its own.
final class LiveAPI: NSObject, LumaAPI, URLSessionTaskDelegate {
    private let connection: Connection
    private let session: URLSession

    init(_ connection: Connection, configuration: URLSessionConfiguration = .ephemeral) {
        self.connection = connection
        configuration.timeoutIntervalForRequest = 20
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: configuration)
    }

    private struct Request: Encodable {
        struct Params: Encodable { var name: String; var arguments: [String: JSONValue] }
        var jsonrpc = "2.0", id = 1, method = "tools/call"
        var params: Params
    }
    private struct Response: Decodable {
        struct Result: Decodable { struct Content: Decodable { var text: String? }; var content: [Content]; var isError: Bool? }
        struct Failure: Decodable { var message: String }
        var result: Result?
        var error: Failure?
    }

    func call(_ tool: String, _ arguments: [String: JSONValue]) async throws -> Data {
        var request = URLRequest(url: connection.url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(connection.token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json, text/event-stream", forHTTPHeaderField: "Accept")
        request.httpBody = try JSONEncoder().encode(Request(params: .init(name: tool, arguments: arguments)))
        let data: Data, response: URLResponse
        do { (data, response) = try await session.data(for: request, delegate: self) }
        catch let error as URLError where error.code == .cancelled { throw CancellationError() }
        catch { throw LumaError.unreachable }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 { throw LumaError.unauthorized }
        if status >= 502 { throw LumaError.unreachable }
        guard let answer = try? JSONDecoder().decode(Response.self, from: data) else { throw LumaError.unexpected("status \(status)") }
        if let error = answer.error { throw LumaError.rejected(error.message) }
        guard let result = answer.result, let text = result.content.first?.text else { throw LumaError.unexpected("status \(status)") }
        if result.isError == true { throw text.hasPrefix("Conflict:") ? LumaError.conflict : LumaError.rejected(text) }
        return Data(text.utf8)
    }

    /// Never follow a redirect: it could carry the token to another server.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? { nil }
}
