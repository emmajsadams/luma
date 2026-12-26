import SwiftUI

struct RootView: View {
    @Environment(Store.self) private var store
    @State private var tab = "today"
    @State private var opened: LumaTask?

    var body: some View {
        @Bindable var store = store
        Group {
            if store.isConnected {
                TabView(selection: $tab) {
                    TodayView().tabItem { Label("Today", systemImage: "sun.max") }.tag("today")
                    BrowseView().tabItem { Label("Tasks", systemImage: "checklist") }.tag("tasks")
                    NotesView().tabItem { Label("Notes", systemImage: "note.text") }.tag("notes")
                    SettingsView().tabItem { Label("Settings", systemImage: "gearshape") }.tag("settings")
                }
            } else {
                NavigationStack { ConnectView() }
            }
        }
        .task { await store.syncReminders(); await store.refresh() }
        .onChange(of: store.openedTask, initial: true) { _, id in open(id) }
        .onChange(of: store.tasks) { open(store.openedTask) }
        .onChange(of: store.isEditing) { open(store.openedTask) }
        .onChange(of: opened) { open(store.openedTask) }
        .sheet(item: $opened) { TaskEditor(task: $0) }
        .modifier(FailureAlert(text: Binding { store.isEditing ? nil : store.failure } set: { store.failure = $0 }))
        .alert("Connect to this Luma?", isPresented: Binding { store.pendingConnection != nil && !store.isEditing } set: { if !$0 { store.pendingConnection = nil } }, presenting: store.pendingConnection) { new in
            Button("Connect") { Task { await store.attempt { try await store.connect(new) } } }
            Button("Cancel", role: .cancel) {}
        } message: { new in
            Text("\(new.url.host() ?? "")\n\nOnly continue if you just made this code yourself.\(store.connection == nil ? "" : " It replaces your current connection.")")
        }
    }

    private func open(_ id: String?) {
        if let id, opened?.id == id { store.openedTask = nil; return } // already on screen
        // Presenting anything over an open editor would close it and lose what was typed, so wait until it is done.
        guard !store.isEditing, opened == nil, let id, let task = store.tasks.first(where: { $0.id == id }) else { return }
        store.openedTask = nil
        opened = task
    }
}

/// Each screen shows its own message. Two alerts sharing one would both try to appear, and the one behind a sheet closes the sheet.
struct FailureAlert: ViewModifier {
    @Binding var text: String?
    func body(content: Content) -> some View {
        content.alert("That didn't work", isPresented: Binding { text != nil } set: { if !$0 { text = nil } }, presenting: text) { _ in
            Button("OK") {}
        } message: { Text($0) }
    }
}
/// For a form with unsaved text: holds back everything the main screen would present until the form closes.
struct Editing: ViewModifier {
    @Environment(Store.self) private var store
    @State private var id = UUID()
    func body(content: Content) -> some View { content.onAppear { store.editors.insert(id) }.onDisappear { store.editors.remove(id) } }
}

/// Says plainly when the list may be out of date.
struct SyncProblemRow: View {
    @Environment(Store.self) private var store
    var body: some View {
        if let problem = store.syncProblem {
            Label {
                VStack(alignment: .leading, spacing: 2) {
                    Text(problem)
                    if let at = store.lastSync { Text("Showing tasks from \(at.formatted(.relative(presentation: .named))).").foregroundStyle(.secondary) }
                }.font(.footnote)
            } icon: { Image(systemName: "wifi.exclamationmark").foregroundStyle(.orange) }
        }
    }
}
