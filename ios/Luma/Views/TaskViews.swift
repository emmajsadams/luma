import SwiftUI

struct TodayView: View {
    @Environment(Store.self) private var store
    @State private var showAllOverdue = false

    var body: some View {
        let today = Day.string(Date()), week = Day.add(7, to: today)
        let due = store.tasks.filter { $0.dueDate == today }.sorted(by: LumaTask.urgentFirst)
        let overdue = store.tasks.filter { ($0.dueDate ?? "9999") < today }.sorted(by: LumaTask.urgentFirst)
        let upcoming = store.tasks.filter { ($0.dueDate ?? "") > today && $0.dueDate! <= week }.sorted(by: LumaTask.dueFirst)
        TaskScreen(title: "Today", draft: TaskDraft(dueDate: today)) {
            SyncProblemRow()
            Section("Due today") {
                if due.isEmpty { Text("Nothing due today").foregroundStyle(.secondary) }
                ForEach(due) { TaskRow(task: $0, showsDue: false) }
            }
            if !overdue.isEmpty {
                Section("Overdue (\(overdue.count))") {
                    ForEach(showAllOverdue ? overdue : Array(overdue.prefix(5))) { TaskRow(task: $0) }
                    if overdue.count > 5 { Button(showAllOverdue ? "Show fewer" : "Show all \(overdue.count)") { withAnimation { showAllOverdue.toggle() } } }
                }
            }
            if !upcoming.isEmpty { Section("Next 7 days") { ForEach(upcoming) { TaskRow(task: $0) } } }
        }
    }
}

struct BrowseView: View {
    @Environment(Store.self) private var store
    @State private var search = ""

    var body: some View {
        let words = search.split(separator: " ")
        let found = store.tasks.filter { t in words.allSatisfy { "\(t.title) \(t.description) \(t.project ?? "") \(t.labels.joined(separator: " "))".localizedStandardContains($0) } }
        TaskScreen(title: "Tasks", draft: TaskDraft()) {
            SyncProblemRow()
            if words.isEmpty {
                Section {
                    link("All tasks", "tray.full", store.tasks.count) { _ in true }
                    link("With a reminder", "bell", store.tasks.filter { $0.remindAt != nil }.count) { $0.remindAt != nil }
                    link("No due date", "calendar.badge.minus", store.tasks.filter { $0.dueDate == nil }.count) { $0.dueDate == nil }
                }
                Section("Projects") {
                    ForEach(store.projects, id: \.name) { p in link(p.name, "folder", p.count, project: p.name) { $0.project == p.name } }
                    let loose = store.tasks.filter { $0.project == nil }.count
                    if loose > 0 { link("No project", "questionmark.folder", loose) { $0.project == nil } }
                }
            } else if found.isEmpty { ContentUnavailableView.search(text: search) }
            else { ForEach(found.sorted(by: LumaTask.dueFirst)) { TaskRow(task: $0) } }
        }
        .searchable(text: $search, prompt: "Search open tasks")
    }

    private func link(_ title: String, _ icon: String, _ count: Int, project: String = "", _ include: @escaping (LumaTask) -> Bool) -> some View {
        NavigationLink {
            TaskList(title: title, draft: TaskDraft(project: project), include: include)
        } label: { Label(title, systemImage: icon).badge(count) }
    }
}

private struct TaskList: View {
    @Environment(Store.self) private var store
    let title: String, draft: TaskDraft, include: (LumaTask) -> Bool
    var body: some View {
        let tasks = store.tasks.filter(include).sorted(by: LumaTask.dueFirst)
        TaskContent(title: title, draft: draft) {
            SyncProblemRow()
            if tasks.isEmpty { Text("No open tasks").foregroundStyle(.secondary) }
            ForEach(tasks) { TaskRow(task: $0) }
        }
    }
}

private struct TaskScreen<Rows: View>: View {
    let title: String, draft: TaskDraft
    @ViewBuilder let rows: Rows
    var body: some View { NavigationStack { TaskContent(title: title, draft: draft) { rows } } }
}

private struct TaskContent<Rows: View>: View {
    @Environment(Store.self) private var store
    let title: String, draft: TaskDraft
    @ViewBuilder let rows: Rows
    @State private var adding = false

    var body: some View {
        List { rows }
            .navigationTitle(title)
            .refreshable { await store.refresh() }
            .toolbar { Button("Add task", systemImage: "plus") { adding = true } }
            .sheet(isPresented: $adding) { TaskEditor(draft: draft) }
            .safeAreaInset(edge: .bottom) { UndoBar() }
            .animation(.default, value: store.tasks)
    }
}

private struct UndoBar: View {
    @Environment(Store.self) private var store
    var body: some View {
        if let task = store.undo {
            HStack {
                Text(task.recurrence == nil ? "Done: \(task.title)" : "Done until next time: \(task.title)").lineLimit(1)
                Spacer()
                Button("Undo") { Task { await store.attempt { try await store.undoComplete(task) } } }.fontWeight(.semibold)
            }
            .font(.subheadline).padding(.horizontal, 16).padding(.vertical, 12)
            .background(.regularMaterial, in: .capsule).padding(.horizontal).padding(.bottom, 8)
            .transition(.move(edge: .bottom).combined(with: .opacity))
            .task(id: task) {
                try? await Task.sleep(for: .seconds(6))
                if !Task.isCancelled, store.undo == task { withAnimation { store.undo = nil } }
            }
        }
    }
}

struct TaskRow: View {
    @Environment(Store.self) private var store
    let task: LumaTask
    var showsDue = true
    @State private var editing = false
    @State private var working = false

    var body: some View {
        let today = Day.string(Date())
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Button { run { try await store.complete(task) } } label: {
                Image(systemName: working ? "circle.dotted" : "circle").font(.title3).foregroundStyle(Self.color(task.priority))
                    .frame(minWidth: 28, minHeight: 32).contentShape(.rect)
            }
            .buttonStyle(.plain).disabled(working).accessibilityLabel("Complete \(task.title)")
            Button { editing = true } label: {
                VStack(alignment: .leading, spacing: 4) {
                    Text(task.title).foregroundStyle(.primary).multilineTextAlignment(.leading)
                    FlowText(parts: details(today)).font(.caption)
                }.frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
            }.buttonStyle(.plain).accessibilityHint("Opens the task")
        }
        .sheet(isPresented: $editing) { TaskEditor(task: task) }
        .swipeActions(edge: .leading) { Button("Tomorrow", systemImage: "sunrise") { run { try await store.reschedule(task, to: Day.add(1, to: today)) } }.tint(.orange) }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) { Button("Trash", systemImage: "trash", role: .destructive) { run { try await store.trash(task) } } }
    }

    private func run(_ change: @escaping () async throws -> Void) {
        guard !working else { return }
        working = true
        Task { await store.attempt(change); working = false }
    }

    private func details(_ today: String) -> [FlowText.Part] {
        var parts: [FlowText.Part] = []
        if showsDue, let due = task.dueDate { parts.append(.init(icon: "calendar", text: Day.label(due, today: today), color: due < today ? .red : .secondary)) }
        if let remind = task.remindAt { parts.append(.init(icon: "bell", text: Day.reminderLabel(remind, dueDate: task.dueDate, today: today))) }
        if let repeats = task.recurrence { parts.append(.init(icon: "repeat", text: repeats.label)) }
        if let parent = task.parentId.flatMap({ id in store.tasks.first { $0.id == id } }) { parts.append(.init(icon: "arrow.turn.down.right", text: parent.title)) }
        if let project = task.project { parts.append(.init(icon: "folder", text: project)) }
        return parts
    }

    static func color(_ priority: Int) -> Color { [1: .red, 2: .orange, 3: .blue][priority] ?? .secondary }
}

/// Icon and text pairs joined into one Text, so they wrap at any text size.
private struct FlowText: View {
    struct Part { var icon: String; var text: String; var color: Color = .secondary }
    let parts: [Part]
    var body: some View {
        if !parts.isEmpty {
            parts.enumerated().reduce(Text("")) { line, item in
                line + Text(item.offset == 0 ? "" : "   ") + (Text(Image(systemName: item.element.icon)) + Text("\u{00A0}\(item.element.text)")).foregroundStyle(item.element.color)
            }.multilineTextAlignment(.leading)
        }
    }
}
