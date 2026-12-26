import SwiftUI
import UserNotifications

struct SettingsView: View {
    @Environment(Store.self) private var store
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var phase
    @State private var access: UNAuthorizationStatus?
    @State private var testSent = false
    @State private var confirmDisconnect = false

    var body: some View {
        NavigationStack {
            Form {
                SyncProblemRow()
                Section {
                    if access == .denied {
                        Label("Notifications are off, so reminders won't appear.", systemImage: "bell.slash").foregroundStyle(.orange)
                        Button("Turn on in iPhone Settings") { openURL(URL(string: UIApplication.openNotificationSettingsURLString)!) }
                    } else if access == .notDetermined {
                        Button("Allow notifications") { Task { await Notifications.shared.requestAccess(); await store.syncReminders(); await check() } }
                    } else {
                        LabeledContent("Tasks with a reminder ahead", value: "\(store.reminderCount)")
                        Button(testSent ? "Sent. It arrives in 5 seconds" : "Send a test notification") { Task { testSent = await store.attempt { try await Notifications.shared.sendTest() } } }.disabled(testSent)
                    }
                } header: { Text("Reminders") } footer: {
                    Text("A reminder made on another device reaches this phone when Luma next syncs: when you open the app, or when iOS lets it refresh in the background. After that it goes off even without a connection.")
                }
                Section("Connection") {
                    LabeledContent("Server", value: store.isDemo ? "Sample data" : store.connection?.url.host() ?? "")
                    LabeledContent("Last synced", value: store.lastSync?.formatted(.relative(presentation: .named)) ?? "Never")
                    Button("Sync now") { Task { await store.refresh() } }
                    Button("Disconnect this phone", role: .destructive) { confirmDisconnect = true }
                }
            }
            .navigationTitle("Settings")
            .confirmationDialog("Disconnect this phone?", isPresented: $confirmDisconnect, titleVisibility: .visible) {
                Button("Disconnect", role: .destructive) { store.disconnect() }
            } message: { Text("This removes the saved tasks, reminders and access token from this phone. Your data on the Mac stays. To cancel the token itself, run pnpm luma:token revoke on the Mac.") }
            .task(id: phase) { await check(); await store.syncReminders() }
        }
    }
    private func check() async { access = await Notifications.shared.status() }
}

struct ConnectView: View {
    @Environment(Store.self) private var store
    @State private var address = ""
    @State private var token = ""
    @State private var connecting = false

    var body: some View {
        Form {
            Section {
                VStack(alignment: .leading, spacing: 14) {
                    Image(systemName: "moon.stars.fill").font(.largeTitle).foregroundStyle(.tint).accessibilityHidden(true)
                    Text("Connect to your Luma").font(.title2.bold())
                    step(1, "Install Tailscale on this phone and turn it on.")
                    step(2, "On the Mac that runs Luma, run:")
                    Text("pnpm luma:token pair iphone").font(.callout.monospaced()).textSelection(.enabled).padding(.leading, 28)
                    step(3, "Point this phone's Camera at the code it prints.")
                }.padding(.vertical, 8)
            }
            Section("Or enter it by hand") {
                TextField("https://…/mcp", text: $address).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                SecureField("Token (luma_…)", text: $token).textInputAutocapitalization(.never).autocorrectionDisabled()
                if connecting { ProgressView() } else { Button("Connect", action: connect).disabled(Connection(address: address, token: token) == nil) }
            }
        }
        .navigationTitle("Luma")
    }
    private func step(_ n: Int, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) { Text("\(n).").bold().frame(width: 20, alignment: .leading); Text(text) }
    }
    private func connect() {
        guard let new = Connection(address: address, token: token) else { return }
        connecting = true
        Task { await store.attempt { try await store.connect(new) }; connecting = false }
    }
}
