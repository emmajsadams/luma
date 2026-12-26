import Foundation

/// Decides which notifications the phone should have. Pure, so it can be tested without notifications.
struct ReminderPlan: Equatable {
    struct Item: Equatable, Sendable {
        var taskId: String
        var title: String
        /// When this one goes off. For a repeating task this can be a later occurrence than `remindAt`.
        var at: String
        /// Identifies the task's reminder as it was when scheduled, to recognise a notification that is out of date.
        var key: String
        var id: String { ReminderPlan.key(taskId, at) }
        /// The task may have reached this occurrence since it was scheduled, so either one makes it current.
        var keys: [String] { [key, id] }
    }
    /// Upcoming, soonest first. iOS keeps at most 64 pending notifications per app; the rest are added by later syncs.
    var upcoming: [Item] = []
    /// Came due before this phone heard about them, so they are shown right away.
    var late: [Item] = []
    /// Ids this phone has dealt with, to remember for next time.
    var known: Set<String> = []
    /// Keys that are still current. A snoozed or delivered notification with none of these is out of date.
    var current: Set<String> = []
    /// How many tasks have a reminder ahead.
    var tasksAhead = 0

    static let capacity = 56 // leaves room for snoozed reminders
    static let repeatsAhead = 7
    func isCurrent(_ keys: [String]) -> Bool { !current.isDisjoint(with: keys) }
    static func key(_ taskId: String, _ remindAt: String) -> String { "\(taskId)@\(remindAt)" }

    init(tasks: [LumaTask], known before: Set<String>, now: Date, zone: TimeZone = .current) {
        let present = Day.stamp(now, zone: zone), oldest = Day.stamp(now.addingTimeInterval(-86_400), zone: zone)
        var items: [Item] = []
        for task in tasks where !task.isDone {
            guard let remindAt = task.remindAt else { continue }
            let key = Self.key(task.id, remindAt)
            current.insert(key)
            items.append(Item(taskId: task.id, title: task.title, at: remindAt, key: key))
            // A repeating task moves on only when it is completed. Without these, one missed day would end its reminders.
            guard let rule = task.recurrence, let due = task.dueDate else { continue }
            var ahead = remindAt > present ? 1 : 0
            for n in 1...4000 where ahead < Self.repeatsAhead {
                let at = Day.shift(remindAt, from: due, to: Day.occurrence(n, after: due, rule))
                if at > present { ahead += 1 }
                if at >= oldest { items.append(Item(taskId: task.id, title: task.title, at: at, key: key)) }
            }
        }
        items.sort { ($0.at, $0.taskId) < ($1.at, $1.taskId) }
        let future = items.filter { $0.at > present }, past = items.filter { $0.at <= present }
        // Every task's next reminder comes before any task's later repeats, so daily tasks can't crowd out a one-off.
        var seen: Set<String> = []
        let next = future.filter { seen.insert($0.taskId).inserted }, chosen = Set(next.map(\.id))
        upcoming = (next + future.filter { !chosen.contains($0.id) }).prefix(Self.capacity).sorted { ($0.at, $0.taskId) < ($1.at, $1.taskId) }
        tasksAhead = Set(future.map(\.taskId)).count
        late = past.filter { $0.at >= oldest && !before.contains($0.id) }
        // Recent ones are kept even if their task closed, so undoing a completion does not repeat the reminder.
        let recent = before.filter { id in id.split(separator: "@").last.map { $0 >= oldest && $0 <= present } ?? false }
        known = Set(upcoming.map(\.id)).union(past.map(\.id)).union(recent)
    }
}
