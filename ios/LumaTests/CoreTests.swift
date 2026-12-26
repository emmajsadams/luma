import XCTest
@testable import Luma

final class CoreTests: XCTestCase {
    private let secret = "luma_" + String(repeating: "a", count: 43)
    private let utc = TimeZone(identifier: "UTC")!

    func testPairingLink() {
        let good = Connection(link: URL(string: "luma://connect?url=https%3A%2F%2Fmac.example.ts.net%3A8447%2Fmcp&token=\(secret)")!)
        XCTAssertEqual(good?.url.absoluteString, "https://mac.example.ts.net:8447/mcp")
        XCTAssertEqual(good?.token, secret)
        for bad in ["luma://connect?url=http%3A%2F%2Fx%2Fmcp&token=\(secret)", "luma://connect?url=https%3A%2F%2Fx&token=nope", "luma://other?url=https%3A%2F%2Fx&token=\(secret)", "https://connect?url=https%3A%2F%2Fx&token=\(secret)"] {
            XCTAssertNil(Connection(link: URL(string: bad)!), bad)
        }
    }

    func testDraftSendsOnlyWhatChanged() {
        let task = LumaTask(id: "a", title: "Rent", dueDate: "2026-03-10", remindAt: "2026-03-10T09:00", project: "Home", version: 4)
        var draft = TaskDraft(task)
        XCTAssertEqual(draft.changes(from: task), [:])
        draft.setDue("2026-03-12")
        XCTAssertEqual(draft.changes(from: task), ["dueDate": .string("2026-03-12"), "remindAt": .string("2026-03-12T09:00")])
        draft = TaskDraft(task)
        draft.project = " "; draft.remindAt = nil
        XCTAssertEqual(draft.changes(from: task), ["project": .null, "remindAt": .null])
    }

    func testDaysCrossMonthsAndClockChanges() {
        XCTAssertEqual(Day.add(1, to: "2028-02-28"), "2028-02-29")
        XCTAssertEqual(Day.shift("2026-03-07T21:30", from: "2026-03-08", to: "2026-03-09"), "2026-03-08T21:30")
        XCTAssertNil(Day.components("tomorrow"))
    }

    func testReminderPlan() {
        let now = Day.date("2026-03-10T12:00", zone: utc)!
        func task(_ id: String, _ at: String?, status: String = "todo") -> LumaTask { LumaTask(id: id, title: id, status: status, remindAt: at) }
        let tasks = [task("later", "2026-03-12T09:00"), task("soon", "2026-03-10T12:01"), task("missed", "2026-03-10T09:00"), task("shown", "2026-03-10T08:00"), task("ancient", "2026-01-01T09:00"), task("done", "2026-03-11T09:00", status: "done"), task("none", nil)]
        let plan = ReminderPlan(tasks: tasks, known: ["shown@2026-03-10T08:00"], now: now, zone: utc)
        XCTAssertEqual(plan.upcoming.map(\.taskId), ["soon", "later"])
        XCTAssertEqual(plan.late.map(\.taskId), ["missed"])
        XCTAssertEqual(ReminderPlan(tasks: tasks, known: plan.known, now: now, zone: utc).late, [], "a late reminder is shown once")
    }

    func testReminderPlanKeepsTheSoonestWhenThereAreTooMany() {
        let now = Day.date("2026-03-10T12:00", zone: utc)!
        let tasks = (1...80).map { LumaTask(id: "\($0)", title: "t", remindAt: Day.add($0, to: "2026-03-10") + "T09:00") }
        let plan = ReminderPlan(tasks: tasks.shuffled(), known: [], now: now, zone: utc)
        XCTAssertEqual(plan.upcoming.map(\.taskId), (1...ReminderPlan.capacity).map(String.init))
        XCTAssertEqual(plan.waiting, 80 - ReminderPlan.capacity)
    }

    func testMarkdownKeepsEverything() {
        XCTAssertEqual(MarkdownBlock.parse("# Hi\nline one\nline two\n\n- a\n  - b\n- [x] c\n1. d\n> e\n---\n```\n# code\n"), [
            .heading(1, "Hi"), .paragraph("line one\nline two"), .bullet(0, "a"), .bullet(1, "b"), .check(true, "c"), .numbered(0, "1.", "d"), .quote("e"), .rule, .code("# code\n"),
        ])
    }

    // MARK: Client

    private func api(_ reply: @escaping (URLRequest, [String: Any]) -> (Int, String)) -> LiveAPI {
        StubProtocol.reply = reply
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        return LiveAPI(Connection(address: "https://luma.test/mcp", token: secret)!, configuration: configuration)
    }
    private func result(_ json: String, isError: Bool = false) -> String {
        let text = String(data: try! JSONEncoder().encode(json), encoding: .utf8)!
        return #"{"jsonrpc":"2.0","id":1,"result":{"isError":\#(isError),"content":[{"type":"text","text":\#(text)}]}}"#
    }

    func testReadsEveryPageAndAuthenticates() async throws {
        let secret = secret
        let api = api { request, body in
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer \(secret)")
            let arguments = (body["params"] as! [String: Any])["arguments"] as! [String: Any]
            let first = arguments["offset"] as! Int == 0
            let task = #"{"id":"\#(first ? "a" : "b")","title":"T","description":"","status":"todo","priority":4,"dueDate":null,"remindAt":null,"recurrence":null,"project":null,"labels":[],"parentId":null,"noteIds":[],"version":1,"trashed":false}"#
            return (200, self.result(#"{"tasks":[\#(task)],"total":2,"truncated":\#(first)}"#))
        }
        let tasks = try await api.openTasks()
        XCTAssertEqual(tasks.map(\.id).sorted(), ["a", "b"])
    }

    func testErrorsAreReported() async {
        for (status, body, expected) in [(401, "{}", LumaError.unauthorized), (502, "", .unreachable), (200, result("Conflict: read it again", isError: true), .rejected("Conflict: read it again")), (200, "<html>", .unexpected("status 200"))] {
            do { _ = try await api { _, _ in (status, body) }.call("get_overview", [:]); XCTFail("should fail") }
            catch { XCTAssertEqual(error as? LumaError, expected) }
        }
    }
}

final class StubProtocol: URLProtocol {
    nonisolated(unsafe) static var reply: ((URLRequest, [String: Any]) -> (Int, String))!
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        var data = Data()
        if let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 65_536)
            while case let n = stream.read(&buffer, maxLength: buffer.count), n > 0 { data.append(buffer, count: n) }
        }
        let (status, body) = Self.reply(request, (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:])
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}
