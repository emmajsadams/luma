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
    private(set) var notesProblem: String?
    /// A change that did not go through. Shown as an alert.
    var failure: String?
    /// The task as it was before completing it, and the version completing gave it.
    struct Undo: Equatable { var task: LumaTask; var version: Int }
    private(set) var undo: Undo?
    var pendingConnection: Connection?
    /// A task to show because its notification was tapped.
    var openedTask: String?
    /// How many forms with unsaved text are open.
    var editors: Set<UUID> = []
    var isEditing: Bool { !editors.isEmpty }

    let isDemo: Bool
    private var api: LumaAPI?
    private var writes = 0
    private var session = 0 // changes on connect and disconnect, so replies from an old connection are ignored
    private var refreshing: Task<Void, Error>?

    var isConnected: Bool { api != nil }

    init(api: LumaAPI) { isDemo = true; self.api = api }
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
        writes += 1; session += 1
        connection = new; api = candidate; tasks = found; notes = []; undo = nil; syncProblem = nil; notesProblem = nil
        await Notifications.shared.requestAccess()
        await saved(at: Date())
    }
    func disconnect() {
        Keychain.clear(); Cache.clear(); Notifications.shared.clear()
        writes += 1; session += 1
        connection = nil; api = nil; tasks = []; notes = []; notesTotal = 0; lastSync = nil; syncProblem = nil; notesProblem = nil; undo = nil; openedTask = nil; reminderCount = 0
    }
    /// Schedules from the tasks already on the phone, for when Luma can't be reached.
    func syncReminders() async { if isConnected { reminderCount = await Notifications.shared.sync(tasks) } }

    // MARK: Reading

    func refresh() async {
        guard isConnected else { return }
        do { try await reload() } catch is CancellationError {} catch { if isConnected { syncProblem = error.localizedDescription } }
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
                if let id = openedTask, !found.contains(where: { $0.id == id }) { openedTask = nil }
                await saved(at: Date())
                return
            }
        }
        refreshing = work
        try await work.value
    }
    private func saved(at date: Date) async {
        guard isConnected else { return }
        lastSync = date
        if !isDemo { Cache(tasks: tasks, at: date).save() }
        reminderCount = await Notifications.shared.sync(tasks)
    }

    func loadNotes(matching text: String = "") async {
        guard let api else { return }
        let started = session
        var arguments: [String: JSONValue] = ["limit": .int(100)]
        if !text.isEmpty { arguments["text"] = .string(text) }
        do {
            let page = try await api.call("find_notes", arguments, as: NotePage.self)
            guard !Task.isCancelled, started == session else { return }
            notes = page.notes; notesTotal = page.total; notesProblem = nil
        } catch is CancellationError {} catch { if started == session { notesProblem = error.localizedDescription } }
    }
    func note(_ id: String) async throws -> Note { try await send("get_note", ["id": .string(id)], as: Note.self) }

    // MARK: Changing

    private func send<T: Decodable>(_ tool: String, _ arguments: [String: JSONValue], as type: T.Type) async throws -> T {
        guard let api else { throw LumaError.notConnected }
        let started = session
        let answer = try await api.call(tool, arguments, as: type)
        guard started == session else { throw CancellationError() }
        return answer
    }

    /// Runs a change and reports a failure instead of hiding it. True if it was saved.
    /// A form passes `report` to show the message itself.
    @discardableResult
    func attempt(report: ((String) -> Void)? = nil, _ change: () async throws -> Void) async -> Bool {
        let report = report ?? { self.failure = $0 }
        do { try await change(); return true }
        catch is CancellationError { return false }
        catch LumaError.unreachable { report("Can't reach Luma, so this may not have been saved. Check that Tailscale is on and your Mac is awake, then try again."); return false }
        catch { report(error.localizedDescription); await refresh(); return false }
    }

    private func apply(_ changed: [LumaTask]) async {
        writes += 1
        for task in changed {
            tasks.removeAll { $0.id == task.id }
            if !task.isDone { tasks.append(task) }
        }
        await saved(at: lastSync ?? Date())
    }
    @discardableResult
    private func update(_ id: String, version: Int, _ changes: [String: JSONValue]) async throws -> LumaTask {
        let item = changes.merging(["id": .string(id), "expectedVersion": .int(version)]) { $1 }
        let changed = try await send("update_tasks", ["updates": .array([.object(item)])], as: [LumaTask].self)
        await apply(changed)
        guard let task = changed.first else { throw LumaError.unexpected("update_tasks result") }
        return task
    }

    /// `requestId` stays the same across retries of one form, so trying again never creates a duplicate. If an earlier try did
    /// get through, Luma answers with that task, and anything typed since is then saved to it.
    func create(_ draft: TaskDraft, requestId: String, isRetry: Bool) async throws {
        let made = try await send("create_tasks", ["tasks": .array([.object(draft.creation)]), "requestId": .string(requestId)], as: [LumaTask].self)
        await apply(made)
        if isRetry, let task = made.first { try await save(draft, to: task) }
    }
    func save(_ draft: TaskDraft, to task: LumaTask) async throws {
        let changes = draft.changes(from: task)
        if !changes.isEmpty { try await update(task.id, version: task.version, changes) }
    }
    func complete(_ task: LumaTask) async throws {
        let after = try await update(task.id, version: task.version, ["status": .string("done")])
        Notifications.shared.clearFailure(task: task.id)
        offerUndo(Undo(task: task, version: after.version))
    }
    private func offerUndo(_ offer: Undo) {
        undo = offer
        Task {
            try? await Task.sleep(for: .seconds(6))
            if undo == offer { undo = nil }
        }
    }
    func undoComplete(_ offer: Undo) async throws {
        undo = nil
        do { try await update(offer.task.id, version: offer.version, ["status": .string(offer.task.status), "dueDate": .optional(offer.task.dueDate), "remindAt": .optional(offer.task.remindAt)]) }
        catch LumaError.unreachable { offerUndo(offer); throw LumaError.unreachable }
    }
    func reschedule(_ task: LumaTask, to day: String) async throws { try await update(task.id, version: task.version, ["dueDate": .string(day)]) }
    func trash(_ task: LumaTask) async throws {
        _ = try await send("trash_item", ["type": .string("task"), "id": .string(task.id)], as: JSONValue.self)
        writes += 1
        tasks.removeAll { $0.id == task.id }
        await saved(at: lastSync ?? Date())
    }

    /// A reminder may be old. If the task moved since, say so rather than complete the wrong occurrence.
    func completeFromReminder(taskId: String, keys: [String]) async throws {
        try await reload()
        guard let task = tasks.first(where: { $0.id == taskId }) else { return } // already finished or deleted
        guard let remindAt = task.remindAt, keys.contains(ReminderPlan.key(taskId, remindAt)) else {
            throw LumaError.rejected("The task was changed or already done after this reminder. Open it to check.")
        }
        try await complete(task)
    }

    func createNote(title: String, body: String, requestId: String, isRetry: Bool) async throws {
        let made = try await send("create_note", ["title": .string(title), "body": .string(body), "requestId": .string(requestId)], as: Saved.self)
        if isRetry { _ = try await saveNote(try await note(made.id), title: title, body: body) } else { await loadNotes() }
    }
    func saveNote(_ note: Note, title: String, body: String) async throws -> Note {
        var changes: [String: JSONValue] = [:]
        if title != note.title { changes["title"] = .string(title) }
        if body != note.body { changes["body"] = .string(body) }
        if changes.isEmpty { return note }
        changes["id"] = .string(note.id)
        changes["expectedVersion"] = .int(note.version)
        let saved = try await send("update_note", changes, as: Saved.self)
        await loadNotes()
        return Note(id: note.id, title: saved.title, folder: note.folder, body: body, version: saved.version)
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
