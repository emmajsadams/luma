import Foundation
import UserNotifications

/// Local notifications: once scheduled they fire even with no network and the Mac off.
@MainActor
final class Notifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifications()
    private let center = UNUserNotificationCenter.current()
    private let defaults = UserDefaults.standard
    private static let prefix = "reminder:", snoozePrefix = "snooze:"

    func start() {
        center.delegate = self
        center.setNotificationCategories([UNNotificationCategory(identifier: "task", actions: [
            UNNotificationAction(identifier: "done", title: "Mark done", options: .authenticationRequired),
            UNNotificationAction(identifier: "snooze", title: "Remind me in 1 hour"),
        ], intentIdentifiers: [])])
    }

    func status() async -> UNAuthorizationStatus { await center.notificationSettings().authorizationStatus }
    func requestAccess() async { _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge]) }
    private func allowed() async -> Bool { [.authorized, .provisional, .ephemeral].contains(await status()) }

    private var queue: Task<Int, Never>?
    private var latest: [LumaTask]?

    /// Makes notifications match the tasks and returns how many tasks have a reminder ahead.
    /// Runs one at a time, always with the newest tasks, so a slow older run cannot bring back a finished reminder.
    @discardableResult
    func sync(_ tasks: [LumaTask]) async -> Int {
        latest = tasks
        return await enqueue()
    }
    /// Forgets everything, including whatever a sync already running is about to add.
    func clear() {
        latest = nil
        removeAll()
        Task { await enqueue() }
    }
    private func enqueue() async -> Int {
        let previous = queue
        let job = Task {
            _ = await previous?.value
            guard let latest else { removeAll(); return 0 }
            return await run(latest)
        }
        queue = job
        return await job.value
    }
    private func removeAll() {
        center.removeAllPendingNotificationRequests()
        center.removeAllDeliveredNotifications()
        defaults.removeObject(forKey: "knownReminders")
    }

    private func run(_ tasks: [LumaTask]) async -> Int {
        guard await allowed() else { return 0 }
        let plan = ReminderPlan(tasks: tasks, known: Set(defaults.stringArray(forKey: "knownReminders") ?? []), now: Date())
        let wanted = Set(plan.upcoming.map { Self.prefix + $0.id })
        func outdated(_ request: UNNotificationRequest) -> Bool { (request.content.userInfo["keys"] as? [String]).map { !plan.isCurrent($0) } ?? false }
        let stale = await center.pendingNotificationRequests().filter { outdated($0) || ($0.identifier.hasPrefix(Self.prefix) && !wanted.contains($0.identifier)) }
        center.removePendingNotificationRequests(withIdentifiers: stale.map(\.identifier))
        let finished = await center.deliveredNotifications().map(\.request).filter(outdated)
        center.removeDeliveredNotifications(withIdentifiers: finished.map(\.identifier))

        var known = plan.known
        for item in plan.upcoming {
            guard let when = Day.components(item.at) else { continue }
            let request = UNNotificationRequest(identifier: Self.prefix + item.id, content: content(title: item.title, task: item.taskId, keys: item.keys), trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: false))
            // Not remembered if iOS refused it, so it is shown late rather than lost.
            do { try await center.add(request) } catch { known.remove(item.id) }
        }
        for item in plan.late {
            let content = content(title: item.title, task: item.taskId, keys: item.keys)
            content.subtitle = "Was due \(Day.reminderLabel(item.at, dueDate: Day.string(Date())))"
            do { try await center.add(UNNotificationRequest(identifier: Self.prefix + item.id, content: content, trigger: nil)) } catch { known.remove(item.id) }
        }
        defaults.set(Array(known), forKey: "knownReminders")
        return plan.tasksAhead
    }

    private func content(title: String, task: String, keys: [String]) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = title
        content.sound = .default
        content.categoryIdentifier = "task"
        content.threadIdentifier = "reminders"
        content.interruptionLevel = .active
        content.userInfo = ["task": task, "keys": keys]
        return content
    }

    func sendTest() async throws {
        let content = UNMutableNotificationContent()
        content.title = "Luma reminders are working"
        content.sound = .default
        try await center.add(UNNotificationRequest(identifier: "test", content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 5, repeats: false)))
    }

    // These use completion handlers, not the async versions: Swift calls UIKit back from a background thread for those, which crashes.

    // Show reminders even while the app is open.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        DispatchQueue.main.async { done([.banner, .list, .sound]) }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let content = response.notification.request.content, action = response.actionIdentifier
        let task = content.userInfo["task"] as? String, keys = content.userInfo["keys"] as? [String], title = content.title
        Task { @MainActor in
            if action == UNNotificationDefaultActionIdentifier { Store.shared.openedTask = task }
            if let task, let keys {
                if action == "done" { await markDone(task: task, keys: keys, title: title) }
                if action == "snooze" { await snooze(task: task, keys: keys, title: title) }
            }
            done()
        }
    }

    func clearFailure(task: String) { center.removeDeliveredNotifications(withIdentifiers: ["failed:\(task)"]) }
    private func markDone(task: String, keys: [String], title: String) async {
        do { try await Store.shared.completeFromReminder(taskId: task, keys: keys) }
        catch {
            let content = UNMutableNotificationContent()
            content.title = "Not marked done: \(title)"
            content.body = error.localizedDescription
            content.userInfo = ["task": task]
            try? await center.add(UNNotificationRequest(identifier: "failed:\(task)", content: content, trigger: nil))
        }
    }
    private func snooze(task: String, keys: [String], title: String) async {
        try? await center.add(UNNotificationRequest(identifier: Self.snoozePrefix + (keys.last ?? task), content: content(title: title, task: task, keys: keys), trigger: UNTimeIntervalNotificationTrigger(timeInterval: 3600, repeats: false)))
    }
}
