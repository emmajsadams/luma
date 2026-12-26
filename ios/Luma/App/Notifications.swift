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

    /// Makes pending notifications match the tasks. Returns how many are scheduled.
    @discardableResult
    func sync(_ tasks: [LumaTask]) async -> Int {
        guard await allowed() else { return 0 }
        let plan = ReminderPlan(tasks: tasks, known: Set(defaults.stringArray(forKey: "knownReminders") ?? []), now: Date())
        let open = Set(tasks.filter { !$0.isDone }.map(\.id)), wanted = Set(plan.upcoming.map { Self.prefix + $0.key })
        let stale = await center.pendingNotificationRequests().filter { request in
            if request.identifier.hasPrefix(Self.snoozePrefix) { return !open.contains(request.content.userInfo["task"] as? String ?? "") }
            return request.identifier.hasPrefix(Self.prefix) && !wanted.contains(request.identifier)
        }
        center.removePendingNotificationRequests(withIdentifiers: stale.map(\.identifier))
        let finished = await center.deliveredNotifications().filter { !open.contains($0.request.content.userInfo["task"] as? String ?? "") && $0.request.content.categoryIdentifier == "task" }
        center.removeDeliveredNotifications(withIdentifiers: finished.map(\.request.identifier))

        var known = plan.known
        for item in plan.upcoming {
            guard let when = Day.components(item.remindAt) else { continue }
            let request = UNNotificationRequest(identifier: Self.prefix + item.key, content: content(item), trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: false))
            // Not remembered if iOS refused it, so it is shown late rather than lost.
            do { try await center.add(request) } catch { known.remove(item.key) }
        }
        for item in plan.late {
            let content = content(item)
            content.subtitle = "Was due \(Day.reminderLabel(item.remindAt, dueDate: Day.string(Date())))"
            do { try await center.add(UNNotificationRequest(identifier: Self.prefix + item.key, content: content, trigger: nil)) } catch { known.remove(item.key) }
        }
        defaults.set(Array(known), forKey: "knownReminders")
        return plan.upcoming.count + plan.waiting
    }

    private func content(_ item: ReminderPlan.Item) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = item.title
        content.sound = .default
        content.categoryIdentifier = "task"
        content.threadIdentifier = "reminders"
        content.interruptionLevel = .active
        content.userInfo = ["task": item.taskId, "key": item.key]
        return content
    }

    func sendTest() async throws {
        let content = UNMutableNotificationContent()
        content.title = "Luma reminders are working"
        content.sound = .default
        try await center.add(UNNotificationRequest(identifier: "test", content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 5, repeats: false)))
    }

    func clear() {
        center.removeAllPendingNotificationRequests()
        center.removeAllDeliveredNotifications()
        defaults.removeObject(forKey: "knownReminders")
    }

    // Show reminders even while the app is open.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions { [.banner, .list, .sound] }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let content = response.notification.request.content
        guard let task = content.userInfo["task"] as? String, let key = content.userInfo["key"] as? String else { return }
        let title = content.title
        switch response.actionIdentifier {
        case "done": await markDone(task: task, key: key, title: title)
        case "snooze": await snooze(task: task, key: key, title: title)
        case UNNotificationDefaultActionIdentifier: await MainActor.run { Store.shared.openedTask = task }
        default: break
        }
    }

    private func markDone(task: String, key: String, title: String) async {
        do { try await Store.shared.completeFromReminder(taskId: task, key: key) }
        catch {
            let content = UNMutableNotificationContent()
            content.title = "Not marked done: \(title)"
            content.body = error.localizedDescription
            content.categoryIdentifier = "task"
            content.userInfo = ["task": task, "key": key]
            try? await center.add(UNNotificationRequest(identifier: "failed:\(key)", content: content, trigger: nil))
        }
    }
    private func snooze(task: String, key: String, title: String) async {
        let item = ReminderPlan.Item(taskId: task, title: title, remindAt: "", key: key)
        try? await center.add(UNNotificationRequest(identifier: Self.snoozePrefix + key, content: content(item), trigger: UNTimeIntervalNotificationTrigger(timeInterval: 3600, repeats: false)))
    }
}
