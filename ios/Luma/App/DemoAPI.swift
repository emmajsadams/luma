import Foundation

/// Made-up data kept in memory, for UI tests and screenshots. Used only when launched with `-demo`. Adding `-offline` makes every change fail.
actor DemoAPI: LumaAPI {
    private var tasks: [LumaTask]
    private var notes: [Note]
    private var made = 0

    init() {
        let today = Day.string(Date())
        func due(_ days: Int) -> String { Day.add(days, to: today) }
        tasks = [
            LumaTask(id: "1", title: "Water the ferns", dueDate: today, remindAt: today + "T23:58", recurrence: Recurrence(every: 1, unit: "week"), project: "Home"),
            LumaTask(id: "2", title: "Send the invoice", description: "Use the new template.", priority: 1, dueDate: today, project: "Studio"),
            LumaTask(id: "3", title: "Return library books", priority: 2, dueDate: due(-3), project: "Errands"),
            LumaTask(id: "4", title: "Pick paint samples", priority: 3, dueDate: due(2), project: "Home"),
            LumaTask(id: "5", title: "Book train tickets", priority: 2, dueDate: due(4), remindAt: due(3) + "T09:00", project: "Errands"),
            LumaTask(id: "6", title: "Learn three constellations"),
        ]
        notes = [
            Note(id: "n1", title: "Trip ideas", folder: "Travel", body: "# Coast weekend\n\nTake the **early** train.\n\n- Lighthouse walk\n- Tide pools\n  - Check tide times\n- [x] Ask about bikes\n- [ ] Book a room\n\n> Bring a warm coat.", version: 1),
            Note(id: "n2", title: "Paint colors", folder: "Home", body: "Sage for the kitchen, chalk white for the hall.", version: 1),
        ]
    }

    func call(_ tool: String, _ arguments: [String: JSONValue]) async throws -> Data {
        if CommandLine.arguments.contains("-offline"), !tool.hasPrefix("find"), !tool.hasPrefix("get") { throw LumaError.unreachable }
        let encoder = JSONEncoder()
        switch tool {
        case "find_tasks": return try encoder.encode(TaskPage(tasks: tasks.filter { !$0.isDone }, truncated: false))
        case "create_tasks", "update_tasks":
            guard case .array(let items)? = arguments[tool == "create_tasks" ? "tasks" : "updates"] else { throw LumaError.rejected("Bad arguments") }
            return try encoder.encode(try items.map(change))
        case "trash_item":
            tasks.removeAll { arguments["id"] == .string($0.id) }
            return Data("{}".utf8)
        case "find_notes":
            var found = notes
            if case .string(let text)? = arguments["text"] { found = found.filter { "\($0.title) \($0.body)".localizedCaseInsensitiveContains(text) } }
            let stamp = Date().ISO8601Format()
            return try encoder.encode(NotePage(notes: found.map { NoteSummary(id: $0.id, title: $0.title, folder: $0.folder, preview: $0.body, updatedAt: stamp, version: $0.version) }, total: found.count))
        case "get_note":
            guard let note = notes.first(where: { arguments["id"] == .string($0.id) }) else { throw LumaError.rejected("Not found") }
            return try encoder.encode(note)
        case "create_note", "update_note":
            var i = notes.firstIndex { arguments["id"] == .string($0.id) }
            if i == nil { made += 1; notes.insert(Note(id: "new-note\(made)", title: "", body: "", version: 0), at: 0); i = 0 }
            if case .string(let title)? = arguments["title"] { notes[i!].title = title }
            if case .string(let body)? = arguments["body"] { notes[i!].body = body }
            notes[i!].version += 1
            return try encoder.encode(Saved(id: notes[i!].id, title: notes[i!].title, version: notes[i!].version))
        default: throw LumaError.rejected("Not in the demo")
        }
    }

    private func change(_ item: JSONValue) throws -> LumaTask {
        guard case .object(let fields) = item else { throw LumaError.rejected("Bad arguments") }
        var i = tasks.firstIndex { fields["id"] == .string($0.id) }
        if i == nil { made += 1; tasks.append(LumaTask(id: "new\(made)", title: "")); i = tasks.count - 1 }
        var task = tasks[i!]
        let old = task
        for (key, value) in fields {
            let text: String? = if case .string(let s) = value { s } else { nil }
            switch key {
            case "title": task.title = text ?? ""
            case "description": task.description = text ?? ""
            case "status": task.status = text ?? "todo"
            case "dueDate": task.dueDate = text
            case "remindAt": task.remindAt = text
            case "project": task.project = text
            case "priority": if case .int(let n) = value { task.priority = n }
            case "recurrence":
                if case .object(let r) = value, case .int(let every)? = r["every"], case .string(let unit)? = r["unit"] { task.recurrence = Recurrence(every: every, unit: unit) } else { task.recurrence = nil }
            default: break
            }
        }
        if task.isDone, task.recurrence != nil, let due = task.dueDate { task.status = "todo"; task.dueDate = Day.add(7, to: due) }
        if fields["remindAt"] == nil, let remind = old.remindAt, let from = old.dueDate, let to = task.dueDate { task.remindAt = Day.shift(remind, from: from, to: to) }
        task.version += 1
        tasks[i!] = task
        return task
    }
}
