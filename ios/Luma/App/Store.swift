import Foundation
import Observation

@MainActor @Observable
final class Store {
    static let shared = Store()

    private(set) var tasks: [LumaTask] = []
    private(set) var notes: [NoteSummary] = []
    private(set) var notesTotal = 0
    private(set) var lastSync: Date?
    private(set) var connection: Connection?
    private(set) var reminderCount = 0
    /// Set when showing saved data because the last refresh failed.
    private(set) var syncProblem: String?
    /// A change that did not go through. Shown as an alert.
    var failure: String?
    var undo: LumaTask?
    var pendingConnection: Connection?
    /// A task to show because its notification was tapped.
    var openedTask: String?

    let isDemo: Bool
    private var api: LumaAPI?
    private var writes = 0
    private var refreshing: Task<Void, Error>?

    var isConnected: Bool { api != nil }

    init() {
        isDemo = CommandLine.arguments.contains("-demo")
        if isDemo { api = DemoAPI(); return }
        connection = Keychain.load()
        api = connection.map { LiveAPI($0) }
        if api != nil, let cache = Cache.load() { tasks = cache.tasks; lastSync = cache.at }
    }

    // MARK: Connection

    /// Saves the connection only after it has worked once.
    func connect(_ new: Connection) async throws {
        let candidate = LiveAPI(new)
        let found = try await candidate.openTasks()
        try Keychain.save(new)
        Notifications.shared.clear()
        writes += 1
        connection = new; api = candidate; tasks = found; notes = []; undo = nil
        await Notifications.shared.requestAccess()
        await saved(at: Date())
    }
    func disconnect() {
        Keychain.clear(); Cache.clear(); Notifications.shared.clear()
        writes += 1
        connection = nil; api = nil; tasks = []; notes = []; notesTotal = 0; lastSync = nil; syncProblem = nil; undo = nil; reminderCount = 0
    }

    // MARK: Reading

    func refresh() async {
        guard isConnected else { return }
        do { try await reload() } catch is CancellationError {} catch { syncProblem = error.localizedDescription }
    }
    private func reload() async throws {
        if let refreshing { return try await refreshing.value }
        // Its own task, so leaving a screen mid-pull does not cancel a sync other screens are waiting on.
        let work = Task { [self] in
            defer { refreshing = nil }
            while true {
                guard let api else { throw LumaError.notConnected }
                let before = writes
                let found = try await api.openTasks()
                // A change made while this was loading would be overwritten by older data, so load again.
                guard before == writes else { continue }
                tasks = found
                syncProblem = nil
                await saved(at: Date())
                return
            }
        }
        refreshing = work
        try await work.value
    }
    private func saved(at date: Date) async {
        lastSync = date
        if !isDemo { Cache(tasks: tasks, at: date).save() }
        reminderCount = await Notifications.shared.sync(tasks)
    }

    func loadNotes(matching text: String = "") async {
        guard let api else { return }
        var arguments: [String: JSONValue] = ["limit": .int(100)]
        if !text.isEmpty { arguments["text"] = .string(text) }
        do {
            let page = try await api.call("find_notes", arguments, as: NotePage.self)
            guard !Task.isCancelled else { return }
            notes = page.notes; notesTotal = page.total; syncProblem = nil
        } catch is CancellationError {} catch { syncProblem = error.localizedDescription }
    }
    func note(_ id: String) async throws -> Note { try await live().call("get_note", ["id": .string(id)], as: Note.self) }

    // MARK: Changing

    private func live() throws -> LumaAPI { guard let api else { throw LumaError.notConnected }; return api }

    /// Runs a change and reports a failure instead of hiding it. True if it was saved.
    @discardableResult
    func attempt(_ change: () async throws -> Void) async -> Bool {
        do { try await change(); return true }
        catch LumaError.unreachable { failure = "Can't reach Luma, so this may not have been saved. Check that Tailscale is on and your Mac is awake, then try again."; return false }
        catch { failure = error.localizedDescription; await refresh(); return false }
    }

    private func apply(_ changed: [LumaTask]) async {
        writes += 1
        for task in changed {
            tasks.removeAll { $0.id == task.id }
            if !task.isDone { tasks.append(task) }
        }
        await saved(at: lastSync ?? Date())
    }
    private func update(_ id: String, _ changes: [String: JSONValue]) async throws {
        await apply(try await live().call("update_tasks", ["updates": .array([.object(changes.merging(["id": .string(id)]) { $1 })])], as: [LumaTask].self))
    }

    /// `requestId` stays the same across retries of one form, so trying again never creates a duplicate.
    func create(_ draft: TaskDraft, requestId: String) async throws {
        await apply(try await live().call("create_tasks", ["tasks": .array([.object(draft.creation)]), "requestId": .string(requestId)], as: [LumaTask].self))
    }
    func save(_ draft: TaskDraft, to task: LumaTask) async throws {
        let changes = draft.changes(from: task)
        if !changes.isEmpty { try await update(task.id, changes.merging(["expectedVersion": .int(task.version)]) { $1 }) }
    }
    func complete(_ task: LumaTask) async throws {
        try await update(task.id, ["status": .string("done"), "expectedVersion": .int(task.version)])
        undo = task
    }
    func undoComplete(_ task: LumaTask) async throws {
        undo = nil
        try await update(task.id, ["status": .string(task.status), "dueDate": .optional(task.dueDate), "remindAt": .optional(task.remindAt)])
    }
    func reschedule(_ task: LumaTask, to day: String) async throws {
        try await update(task.id, ["dueDate": .string(day), "expectedVersion": .int(task.version)])
    }
    func trash(_ task: LumaTask) async throws {
        _ = try await live().call("trash_item", ["type": .string("task"), "id": .string(task.id)])
        writes += 1
        tasks.removeAll { $0.id == task.id }
        await saved(at: lastSync ?? Date())
    }

    /// A reminder may be old: if the task was finished or moved since, do nothing rather than complete the next occurrence.
    func completeFromReminder(taskId: String, key: String) async throws {
        try await reload()
        guard let task = tasks.first(where: { $0.id == taskId }), let remindAt = task.remindAt, ReminderPlan.key(taskId, remindAt) == key else { return }
        try await complete(task)
    }

    func createNote(title: String, body: String, requestId: String) async throws {
        _ = try await live().call("create_note", ["title": .string(title), "body": .string(body), "requestId": .string(requestId)])
        await loadNotes()
    }
    func saveNote(_ note: Note, title: String, body: String) async throws -> Note {
        var changes: [String: JSONValue] = [:]
        if title != note.title { changes["title"] = .string(title) }
        if body != note.body { changes["body"] = .string(body) }
        if changes.isEmpty { return note }
        changes["id"] = .string(note.id)
        changes["expectedVersion"] = .int(note.version)
        _ = try await live().call("update_note", changes)
        let fresh = try await self.note(note.id)
        await loadNotes()
        return fresh
    }

    var projects: [(name: String, count: Int)] {
        Dictionary(grouping: tasks.compactMap(\.project)) { $0 }.map { ($0.key, $0.value.count) }.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }
}

/// The last synced tasks, so the app opens with something to read when the Mac is unreachable.
private struct Cache: Codable {
    var tasks: [LumaTask]
    var at: Date
    private static var file: URL { .applicationSupportDirectory.appending(path: "tasks.json") }

    static func load() -> Cache? { (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Cache.self, from: $0) } }
    func save() {
        try? FileManager.default.createDirectory(at: .applicationSupportDirectory, withIntermediateDirectories: true)
        guard let data = try? JSONEncoder().encode(self) else { return }
        try? data.write(to: Self.file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        var file = Self.file, values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? file.setResourceValues(values)
    }
    static func clear() { try? FileManager.default.removeItem(at: file) }
}
