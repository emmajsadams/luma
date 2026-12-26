import SwiftUI

struct NotesView: View {
    @Environment(Store.self) private var store
    @State private var search = ""
    @State private var adding = false

    var body: some View {
        NavigationStack {
            List {
                if let problem = store.notesProblem { Label(problem, systemImage: "wifi.exclamationmark").font(.footnote) }
                ForEach(store.notes) { note in
                    NavigationLink(value: note) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(note.title).font(.headline)
                            if let preview = note.preview, !preview.isEmpty { Text(preview.replacingOccurrences(of: "\n", with: " ")).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                            if let folder = note.folder { Label(folder, systemImage: "folder").font(.caption).foregroundStyle(.secondary) }
                        }
                    }
                }
                if store.notesTotal > store.notes.count { Text("Showing \(store.notes.count) of \(store.notesTotal). Search to find the rest.").font(.footnote).foregroundStyle(.secondary) }
            }
            .overlay {
                if store.notes.isEmpty, store.notesProblem == nil {
                    if search.isEmpty { ContentUnavailableView("No notes yet", systemImage: "note.text", description: Text("Add one here, or ask any AI connected to Luma.")) } else { ContentUnavailableView.search(text: search) }
                }
            }
            .navigationTitle("Notes")
            .navigationDestination(for: NoteSummary.self) { NoteView(summary: $0) }
            .searchable(text: $search, prompt: "Search notes")
            .task(id: search) {
                if !search.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
                if !Task.isCancelled { await store.loadNotes(matching: search) }
            }
            .refreshable { await store.loadNotes(matching: search) }
            .toolbar { Button("Add note", systemImage: "plus") { adding = true } }
            .sheet(isPresented: $adding) { NoteEditor(note: nil) { _ in } }
        }
    }
}

private struct NoteView: View {
    @Environment(Store.self) private var store
    let summary: NoteSummary
    @State private var note: Note?
    @State private var problem: String?
    @State private var editing = false

    var body: some View {
        ScrollView {
            if let note { MarkdownView(text: note.body).padding().frame(maxWidth: .infinity, alignment: .leading) }
            else if let problem { ContentUnavailableView("Couldn't open this note", systemImage: "wifi.exclamationmark", description: Text(problem)) }
            else { ProgressView().padding(.top, 60) }
        }
        .navigationTitle(note?.title ?? summary.title)
        .toolbar { Button("Edit") { editing = true }.disabled(note == nil) }
        .sheet(isPresented: $editing) { NoteEditor(note: note) { note = $0 } }
        .task(load).refreshable(action: load)
    }
    @Sendable private func load() async {
        do { note = try await store.note(summary.id); problem = nil } catch is CancellationError {} catch { if note == nil { problem = error.localizedDescription } else { store.failure = error.localizedDescription } }
    }
}

private struct NoteEditor: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var note: Note?
    @State private var theirs: Note?
    @State private var tried = false
    let onSave: (Note) -> Void
    @State private var title: String
    @State private var text: String
    @State private var saving = false
    @State private var confirmDiscard = false
    @State private var problem: String?
    @State private var requestId = UUID().uuidString

    init(note: Note?, onSave: @escaping (Note) -> Void) {
        _note = State(initialValue: note); self.onSave = onSave
        _title = State(initialValue: note?.title ?? ""); _text = State(initialValue: note?.body ?? "")
    }
    private var changed: Bool { title != (note?.title ?? "") || text != (note?.body ?? "") }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                TextField("Title", text: $title).font(.title2.bold()).padding(.horizontal).padding(.vertical, 10)
                Divider()
                TextEditor(text: $text).padding(.horizontal, 11).accessibilityLabel("Note text")
            }
            .navigationTitle(note == nil ? "New note" : "Edit note").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { if changed { confirmDiscard = true } else { dismiss() } } }
                ToolbarItem(placement: .confirmationAction) {
                    if saving { ProgressView() } else { Button("Save", action: save).disabled(!changed || title.trimmingCharacters(in: .whitespaces).isEmpty) }
                }
            }
            .confirmationDialog("Discard your changes?", isPresented: $confirmDiscard) { Button("Discard", role: .destructive) { dismiss() } }
            .interactiveDismissDisabled(changed || saving)
            .alert("This note was also changed somewhere else", isPresented: Binding { theirs != nil } set: { if !$0 { theirs = nil } }, presenting: theirs) { latest in
                Button("Replace it with mine", role: .destructive) { note = latest; save() }
                Button("Use the other version") { onSave(latest); dismiss() }
                Button("Keep editing", role: .cancel) {}
            } message: { _ in Text("Nothing has been saved. Replacing it discards the other change. Using the other version discards what you typed.") }
        }
        .modifier(FailureAlert(text: $problem))
        .modifier(Editing())
    }
    private func save() {
        saving = true
        Task {
            let saved = await store.attempt(report: { problem = $0 }) {
                if let note {
                    do { onSave(try await store.saveNote(note, title: title, body: text)) }
                    catch LumaError.conflict { theirs = try await store.note(note.id); throw CancellationError() }
                } else {
                    let retry = tried
                    tried = true
                    try await store.createNote(title: title, body: text, requestId: requestId, isRetry: retry)
                }
            }
            saving = false
            if saved { dismiss() }
        }
    }
}

private struct MarkdownView: View {
    let text: String
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(MarkdownBlock.parse(text).enumerated()), id: \.offset) { _, block in
                switch block {
                case .heading(let level, let t): inline(t).font(level == 1 ? .title2.bold() : level == 2 ? .title3.bold() : .headline).padding(.top, 6).accessibilityAddTraits(.isHeader)
                case .bullet(let depth, let t): row(depth) { Text("•") } text: { inline(t) }
                case .numbered(let depth, let n, let t): row(depth) { Text(n) } text: { inline(t) }
                case .check(let done, let t): row(0) { Image(systemName: done ? "checkmark.square" : "square").accessibilityLabel(done ? "Done" : "Not done") } text: { inline(t) }
                case .quote(let t): inline(t).foregroundStyle(.secondary).padding(.leading, 12).overlay(alignment: .leading) { Rectangle().fill(.tertiary).frame(width: 3) }
                case .code(let t): Text(t).font(.callout.monospaced()).padding(10).frame(maxWidth: .infinity, alignment: .leading).background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 8))
                case .paragraph(let t): inline(t)
                case .rule: Divider()
                }
            }
        }.textSelection(.enabled)
    }
    private func inline(_ t: String) -> Text {
        Text((try? AttributedString(markdown: t, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(t))
    }
    private func row(_ depth: Int, @ViewBuilder marker: () -> some View, text: () -> Text) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) { marker().foregroundStyle(.secondary); text() }.padding(.leading, CGFloat(depth) * 18)
    }
}
