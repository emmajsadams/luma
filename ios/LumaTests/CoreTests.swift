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
        XCTAssertFalse(plan.current.contains("done@2026-03-11T09:00"))
        XCTAssertEqual(ReminderPlan(tasks: tasks, known: plan.known, now: now, zone: utc).late, [], "a late reminder is shown once")
        let closed = ReminderPlan(tasks: [], known: plan.known, now: now, zone: utc)
        XCTAssertEqual(ReminderPlan(tasks: tasks, known: closed.known, now: now, zone: utc).late, [], "undoing a completion does not repeat it")
    }

    func testReminderPlanKeepsTheSoonestWhenThereAreTooMany() {
        let now = Day.date("2026-03-10T12:00", zone: utc)!
        let tasks = (1...80).map { LumaTask(id: "\($0)", title: "t", remindAt: Day.add($0, to: "2026-03-10") + "T09:00") }
        let plan = ReminderPlan(tasks: tasks.shuffled(), known: [], now: now, zone: utc)
        XCTAssertEqual(plan.upcoming.map(\.taskId), (1...ReminderPlan.capacity).map(String.init))
        XCTAssertEqual(plan.tasksAhead, 80)
    }

    func testASkippedDayDoesNotEndDailyReminders() {
        let now = Day.date("2026-03-10T12:00", zone: utc)!
        let pills = LumaTask(id: "p", title: "Pills", dueDate: "2026-03-08", remindAt: "2026-03-08T21:00", recurrence: Recurrence(every: 1, unit: "day"))
        let plan = ReminderPlan(tasks: [pills], known: ["p@2026-03-09T21:00"], now: now, zone: utc)
        XCTAssertEqual(plan.upcoming.map(\.at), (10...16).map { "2026-03-\($0)T21:00" })
        XCTAssertEqual(Set(plan.upcoming.map(\.key)), ["p@2026-03-08T21:00"])
        XCTAssertEqual(plan.late, [])
    }

    func testAReminderStaysCurrentWhenItsTaskCatchesUpToIt() {
        let daily = Recurrence(every: 1, unit: "day"), monday = Day.date("2026-03-09T12:00", zone: utc)!, tuesday = Day.date("2026-03-10T09:20", zone: utc)!
        func pills(_ day: String) -> LumaTask { LumaTask(id: "p", title: "Pills", dueDate: day, remindAt: day + "T09:00", recurrence: daily) }
        let fired = ReminderPlan(tasks: [pills("2026-03-09")], known: [], now: monday, zone: utc).upcoming[0]
        XCTAssertEqual(fired.at, "2026-03-10T09:00")
        XCTAssertTrue(ReminderPlan(tasks: [pills("2026-03-10")], known: [], now: tuesday, zone: utc).isCurrent(fired.keys), "Monday was done elsewhere; Tuesday still needs doing")
        XCTAssertFalse(ReminderPlan(tasks: [pills("2026-03-11")], known: [], now: tuesday, zone: utc).isCurrent(fired.keys), "Tuesday is done too")
    }

    func testDailyTasksDoNotCrowdOutAOneOff() {
        let now = Day.date("2026-03-10T12:00", zone: utc)!
        var tasks = (1...20).map { LumaTask(id: "d\($0)", title: "Daily", dueDate: "2026-03-11", remindAt: "2026-03-11T09:00", recurrence: Recurrence(every: 1, unit: "day")) }
        tasks.append(LumaTask(id: "once", title: "Once", remindAt: "2026-03-25T09:00"))
        let plan = ReminderPlan(tasks: tasks, known: [], now: now, zone: utc)
        XCTAssertEqual(plan.upcoming.count, ReminderPlan.capacity)
        XCTAssertTrue(plan.upcoming.contains { $0.taskId == "once" })
        XCTAssertEqual(plan.upcoming.map(\.at), plan.upcoming.map(\.at).sorted())
    }

    func testOccurrencesMatchTheServer() {
        XCTAssertEqual(Day.occurrence(1, after: "2026-01-31", Recurrence(every: 1, unit: "month")), "2026-02-28")
        XCTAssertEqual(Day.occurrence(2, after: "2026-01-31", Recurrence(every: 1, unit: "month")), "2026-03-31")
        XCTAssertEqual(Day.occurrence(1, after: "2026-03-13", Recurrence(every: 1, unit: "weekday")), "2026-03-16")
        XCTAssertEqual(Day.occurrence(2, after: "2026-03-10", Recurrence(every: 2, unit: "week")), "2026-04-07")
    }

    func testAnEditKeepsChangesMadeElsewhere() {
        let old = LumaTask(id: "a", title: "Rent", dueDate: "2026-03-10", remindAt: "2026-03-10T09:00", version: 1)
        let new = LumaTask(id: "a", title: "Rent", description: "Pay online", dueDate: "2026-03-20", remindAt: "2026-03-20T09:00", version: 2)
        var draft = TaskDraft(old)
        draft.priority = 1
        XCTAssertEqual(draft.rebased(from: old, onto: new).changes(from: new), ["priority": .int(1)])
    }

    // MARK: Store

    @MainActor func testARetriedCreateSavesWhatWasTypedSince() async throws {
        let store = Store(api: LostReply())
        var draft = TaskDraft()
        draft.title = "Buy stamps"
        do { try await store.create(draft, requestId: "r", isRetry: false); XCTFail("should fail") } catch { XCTAssertEqual(error as? LumaError, .unreachable) }
        draft.description = "The large ones"
        try await store.create(draft, requestId: "r", isRetry: true)
        XCTAssertEqual(store.tasks.map(\.description), ["The large ones"])
    }

    @MainActor func testAnOldReminderDoesNotCompleteTheNextOccurrence() async throws {
        let store = Store(api: DemoAPI())
        await store.refresh()
        let ferns = store.tasks.first { $0.id == "1" }!
        let key = ReminderPlan.key("1", ferns.remindAt!)
        try await store.completeFromReminder(taskId: "1", keys: [key])
        let next = store.tasks.first { $0.id == "1" }!
        XCTAssertEqual(next.dueDate, Day.add(7, to: ferns.dueDate!))
        do { try await store.completeFromReminder(taskId: "1", keys: [key]); XCTFail("should say it changed") } catch {}
        XCTAssertEqual(store.tasks.first { $0.id == "1" }, next)
        try await store.undoComplete(store.undo!)
        XCTAssertEqual(store.tasks.first { $0.id == "1" }?.remindAt, ferns.remindAt)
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

    private func page(_ ids: [Int], truncated: Bool) -> String {
        let tasks = ids.map { #"{"id":"\#($0)","title":"T","description":"","status":"todo","priority":4,"dueDate":null,"remindAt":null,"recurrence":null,"project":null,"labels":[],"parentId":null,"noteIds":[],"version":1,"trashed":false}"# }
        return result(#"{"tasks":[\#(tasks.joined(separator: ","))],"total":0,"truncated":\#(truncated)}"#)
    }

    func testReadsEveryPageEvenIfTheListMoves() async throws {
        let secret = secret
        var all = Array(0..<500), calls = 0
        let api = api { request, body in
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer \(secret)")
            let offset = ((body["params"] as! [String: Any])["arguments"] as! [String: Any])["offset"] as! Int
            calls += 1
            if calls == 2 { all.removeFirst() } // finished elsewhere between pages
            return (200, self.page(Array(all.dropFirst(offset).prefix(200)), truncated: all.count > offset + 200))
        }
        let tasks = try await api.openTasks()
        XCTAssertEqual(tasks.compactMap { Int($0.id) }, Array(1..<500))
    }

    func testErrorsAreReported() async {
        for (status, body, expected) in [(401, "{}", LumaError.unauthorized), (502, "", .unreachable), (200, result("Conflict: read it again", isError: true), .conflict), (200, "<html>", .unexpected("status 200"))] {
            do { _ = try await api { _, _ in (status, body) }.call("get_overview", [:]); XCTFail("should fail") }
            catch { XCTAssertEqual(error as? LumaError, expected) }
        }
    }
}

/// Creates the task, but the first answer never arrives.
private actor LostReply: LumaAPI {
    private let demo = DemoAPI()
    private var made: Data?
    func call(_ tool: String, _ arguments: [String: JSONValue]) async throws -> Data {
        guard tool == "create_tasks" else { return try await demo.call(tool, arguments) }
        if let made { return made }
        made = try await demo.call(tool, arguments)
        throw LumaError.unreachable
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
