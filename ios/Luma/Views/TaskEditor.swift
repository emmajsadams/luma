import SwiftUI

struct TaskEditor: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    private let task: LumaTask?
    @State private var draft: TaskDraft
    @State private var original: TaskDraft
    @State private var saving = false
    @State private var confirmDiscard = false
    @State private var requestId = UUID().uuidString
    @FocusState private var titleFocused: Bool

    init(task: LumaTask) { self.task = task; let d = TaskDraft(task); _draft = State(initialValue: d); _original = State(initialValue: d) }
    init(draft: TaskDraft) { task = nil; _draft = State(initialValue: draft); _original = State(initialValue: draft) }

    private static let repeats: [Recurrence] = [.init(every: 1, unit: "day"), .init(every: 1, unit: "weekday"), .init(every: 1, unit: "week"), .init(every: 2, unit: "week"), .init(every: 1, unit: "month")]

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("What needs doing?", text: $draft.title, axis: .vertical).font(.headline).focused($titleFocused).accessibilityIdentifier("title")
                    TextField("Details", text: $draft.description, axis: .vertical).lineLimit(2...12)
                }
                Section {
                    Toggle("Due date", systemImage: "calendar", isOn: Binding { draft.dueDate != nil } set: { draft.setDue($0 ? Day.string(Date()) : nil) })
                    if draft.dueDate != nil {
                        DatePicker("Due", selection: date($draft.dueDate) { draft.setDue(Day.string($0)) }, displayedComponents: .date)
                        Picker("Repeats", systemImage: "repeat", selection: $draft.recurrence) {
                            Text("Never").tag(Recurrence?.none)
                            ForEach(Self.repeats + (original.recurrence.map { Self.repeats.contains($0) ? [] : [$0] } ?? []), id: \.self) { Text($0.label).tag(Recurrence?.some($0)) }
                        }
                    }
                }
                Section {
                    Toggle("Remind me", systemImage: "bell", isOn: Binding { draft.remindAt != nil } set: { draft.remindAt = $0 ? suggestedReminder : nil })
                    if draft.remindAt != nil { DatePicker("When", selection: date($draft.remindAt) { draft.remindAt = Day.stamp($0) }) }
                } footer: {
                    if let remind = draft.remindAt, remind <= Day.stamp(Date()) { Text("This time has already passed.").foregroundStyle(.orange) }
                }
                Section {
                    Picker("Priority", systemImage: "flag", selection: $draft.priority) {
                        Text("Urgent").tag(1); Text("High").tag(2); Text("Medium").tag(3); Text("None").tag(4)
                    }
                    HStack {
                        Label("Project", systemImage: "folder")
                        TextField("None", text: $draft.project).multilineTextAlignment(.trailing)
                        Menu("Choose project", systemImage: "chevron.up.chevron.down") {
                            Button("None") { draft.project = "" }
                            ForEach(store.projects, id: \.name) { p in Button(p.name) { draft.project = p.name } }
                        }.labelStyle(.iconOnly)
                    }
                }
                if let labels = task?.labels, !labels.isEmpty { Section("Labels") { Text(labels.joined(separator: ", ")) } }
            }
            .navigationTitle(task == nil ? "New task" : "Edit task").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { if draft == original { dismiss() } else { confirmDiscard = true } } }
                ToolbarItem(placement: .confirmationAction) {
                    if saving { ProgressView() } else { Button("Save", action: save).disabled(draft.trimmedTitle.isEmpty || (task != nil && draft == original)) }
                }
            }
            .confirmationDialog("Discard your changes?", isPresented: $confirmDiscard) { Button("Discard", role: .destructive) { dismiss() } }
            .interactiveDismissDisabled(draft != original || saving)
            .onAppear { if task == nil { titleFocused = true } }
        }
        .modifier(FailureAlert())
    }

    private var suggestedReminder: String {
        let now = Date(), today = Day.string(now)
        if let due = draft.dueDate, due > today { return due + "T09:00" }
        let hour = Day.calendar().dateInterval(of: .hour, for: now)!.end
        return Day.stamp(hour)
    }
    private func date(_ value: Binding<String?>, set: @escaping (Date) -> Void) -> Binding<Date> {
        Binding { value.wrappedValue.flatMap { Day.date($0) } ?? Date() } set: { set($0) }
    }
    private func save() {
        saving = true
        Task {
            let saved = await store.attempt {
                if let task { try await store.save(draft, to: task) } else { try await store.create(draft, requestId: requestId) }
            }
            saving = false
            if saved { dismiss() }
        }
    }
}
