import Foundation

/// Decides which notifications the phone should have pending. Pure, so it can be tested without notifications.
struct ReminderPlan: Equatable {
    struct Item: Equatable, Sendable { var taskId: String; var title: String; var remindAt: String; var key: String }
    /// Upcoming, soonest first. iOS keeps at most 64 pending notifications per app; the rest are added by later syncs.
    var upcoming: [Item] = []
    /// Came due before this phone heard about them, so they are shown right away.
    var late: [Item] = []
    /// Every reminder this phone has dealt with, to remember for next time.
    var known: Set<String> = []
    var waiting = 0

    static let capacity = 56 // leaves room for snoozed reminders
    static func key(_ taskId: String, _ remindAt: String) -> String { "\(taskId)@\(remindAt)" }

    init(tasks: [LumaTask], known before: Set<String>, now: Date, zone: TimeZone = .current) {
        let current = Day.stamp(now, zone: zone), oldest = Day.stamp(now.addingTimeInterval(-86_400), zone: zone)
        let items = tasks.filter { !$0.isDone }.compactMap { t in t.remindAt.map { Item(taskId: t.id, title: t.title, remindAt: $0, key: Self.key(t.id, $0)) } }
            .sorted { ($0.remindAt, $0.taskId) < ($1.remindAt, $1.taskId) }
        let future = items.filter { $0.remindAt > current }
        upcoming = Array(future.prefix(Self.capacity))
        waiting = future.count - upcoming.count
        let past = items.filter { $0.remindAt <= current }
        late = past.filter { $0.remindAt >= oldest && !before.contains($0.key) }
        known = Set(upcoming.map(\.key)).union(past.map(\.key))
    }
}
