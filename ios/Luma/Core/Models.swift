import Foundation

struct Recurrence: Codable, Hashable, Sendable {
    var every: Int
    var unit: String

    var label: String {
        if unit == "weekday" { return "Every weekday" }
        if every == 1 { return ["day": "Daily", "week": "Weekly", "month": "Monthly"][unit] ?? "Repeats" }
        return "Every \(every) \(unit)s"
    }
    var json: JSONValue { .object(["every": .int(every), "unit": .string(unit)]) }
}

struct LumaTask: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var title: String
    var description: String = ""
    var status: String = "todo"
    var priority: Int = 4
    var dueDate: String?
    var remindAt: String?
    var recurrence: Recurrence?
    var project: String?
    var labels: [String] = []
    var parentId: String?
    var version: Int = 1

    var isDone: Bool { status == "done" }

    static func dueFirst(_ a: LumaTask, _ b: LumaTask) -> Bool {
        (a.dueDate ?? "9999", a.priority, a.title, a.id) < (b.dueDate ?? "9999", b.priority, b.title, b.id)
    }
    static func urgentFirst(_ a: LumaTask, _ b: LumaTask) -> Bool {
        (a.priority, a.dueDate ?? "9999", a.title, a.id) < (b.priority, b.dueDate ?? "9999", b.title, b.id)
    }
}

struct NoteSummary: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var title: String
    var folder: String?
    var preview: String?
    var updatedAt: String
    var version: Int
}

struct Note: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var title: String
    var folder: String?
    var body: String
    var version: Int
}

struct TaskPage: Codable, Sendable { var tasks: [LumaTask]; var truncated: Bool }
struct Saved: Codable, Sendable { var id: String; var title: String; var version: Int }
struct NotePage: Codable, Sendable { var notes: [NoteSummary]; var total: Int }

/// What the edit form holds. `changes` sends only what the person changed, so it cannot overwrite an edit made elsewhere to another field.
struct TaskDraft: Equatable, Sendable {
    var title = ""
    var description = ""
    var priority = 4
    var dueDate: String?
    var remindAt: String?
    var recurrence: Recurrence?
    var project = ""

    init(project: String = "", dueDate: String? = nil) { self.project = project; self.dueDate = dueDate }
    init(_ task: LumaTask) {
        title = task.title; description = task.description; priority = task.priority; dueDate = task.dueDate
        remindAt = task.remindAt; recurrence = task.recurrence; project = task.project ?? ""
    }

    var trimmedTitle: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var projectName: String? {
        let name = project.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? nil : name
    }

    /// Moves the reminder along with the due date, as the server does.
    mutating func setDue(_ day: String?) {
        if let day, let old = dueDate, let remind = remindAt { remindAt = Day.shift(remind, from: old, to: day) }
        dueDate = day
        if day == nil { recurrence = nil }
    }

    /// The task changed elsewhere while this form was open: keep what the person edited and take the rest from the newer version.
    func rebased(from old: LumaTask, onto new: LumaTask) -> TaskDraft {
        let before = TaskDraft(old)
        var out = TaskDraft(new)
        func keep<T: Equatable>(_ field: WritableKeyPath<TaskDraft, T>) { if self[keyPath: field] != before[keyPath: field] { out[keyPath: field] = self[keyPath: field] } }
        keep(\.title); keep(\.description); keep(\.priority); keep(\.dueDate); keep(\.remindAt); keep(\.recurrence); keep(\.project)
        if out.dueDate == nil { out.recurrence = nil }
        return out
    }

    func changes(from task: LumaTask) -> [String: JSONValue] {
        let old = TaskDraft(task)
        var out: [String: JSONValue] = [:]
        if trimmedTitle != old.title { out["title"] = .string(trimmedTitle) }
        if description != old.description { out["description"] = .string(description) }
        if priority != old.priority { out["priority"] = .int(priority) }
        if dueDate != old.dueDate { out["dueDate"] = .optional(dueDate) }
        // Sent with any date change too, so the server keeps exactly what the form showed.
        if remindAt != old.remindAt || (dueDate != old.dueDate && remindAt != nil) { out["remindAt"] = .optional(remindAt) }
        if recurrence != old.recurrence { out["recurrence"] = recurrence?.json ?? .null }
        if projectName != task.project { out["project"] = .optional(projectName) }
        return out
    }

    var creation: [String: JSONValue] {
        var out: [String: JSONValue] = ["title": .string(trimmedTitle), "priority": .int(priority)]
        if !description.isEmpty { out["description"] = .string(description) }
        if let dueDate { out["dueDate"] = .string(dueDate) }
        if let remindAt { out["remindAt"] = .string(remindAt) }
        if let recurrence { out["recurrence"] = recurrence.json }
        if let projectName { out["project"] = .string(projectName) }
        return out
    }
}
