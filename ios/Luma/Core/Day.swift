import Foundation

/// Luma stores calendar dates (YYYY-MM-DD) and wall-clock reminders (YYYY-MM-DDTHH:MM) without a time zone.
enum Day {
    static func calendar(_ zone: TimeZone = .current) -> Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = zone
        return c
    }

    static func string(_ date: Date, zone: TimeZone = .current) -> String {
        let p = calendar(zone).dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", p.year!, p.month!, p.day!)
    }
    static func stamp(_ date: Date, zone: TimeZone = .current) -> String {
        let p = calendar(zone).dateComponents([.hour, .minute], from: date)
        return string(date, zone: zone) + String(format: "T%02d:%02d", p.hour!, p.minute!)
    }

    /// Reads a date or a reminder; nil if malformed.
    static func components(_ text: String) -> DateComponents? {
        let numbers = text.split(whereSeparator: { "-T:".contains($0) }).map { Int($0) }
        guard numbers.count == 3 || numbers.count == 5, !numbers.contains(nil) else { return nil }
        let n = numbers.compactMap { $0 }
        var c = DateComponents(year: n[0], month: n[1], day: n[2])
        if n.count == 5 { c.hour = n[3]; c.minute = n[4] }
        return c
    }
    static func date(_ text: String, zone: TimeZone = .current) -> Date? {
        components(text).flatMap { calendar(zone).date(from: $0) }
    }

    static func add(_ days: Int, to day: String) -> String {
        let utc = TimeZone(identifier: "UTC")!
        guard let start = date(day, zone: utc), let end = calendar(utc).date(byAdding: .day, value: days, to: start) else { return day }
        return string(end, zone: utc)
    }
    /// The nth date after `day` in a repeating series, by the same rules as `nextDue` in convex/model.ts.
    static func occurrence(_ n: Int, after day: String, _ rule: Recurrence) -> String {
        switch rule.unit {
        case "weekday":
            var next = day, left = n
            while left > 0 {
                next = add(1, to: next)
                let utc = TimeZone(identifier: "UTC")!
                if let date = date(next, zone: utc), ![1, 7].contains(calendar(utc).component(.weekday, from: date)) { left -= 1 }
            }
            return next
        case "month":
            let utc = TimeZone(identifier: "UTC")!
            guard let start = date(day, zone: utc), let next = calendar(utc).date(byAdding: .month, value: n * rule.every, to: start) else { return day }
            return string(next, zone: utc)
        default: return add(n * rule.every * (rule.unit == "week" ? 7 : 1), to: day)
        }
    }
    static func shift(_ remindAt: String, from: String, to: String) -> String {
        let utc = TimeZone(identifier: "UTC")!
        guard let a = date(from, zone: utc), let b = date(to, zone: utc) else { return remindAt }
        let days = calendar(utc).dateComponents([.day], from: a, to: b).day ?? 0
        return add(days, to: String(remindAt.prefix(10))) + remindAt.dropFirst(10)
    }

    static func label(_ day: String, today: String = string(Date())) -> String {
        if day == today { return "Today" }
        if day == add(1, to: today) { return "Tomorrow" }
        if day == add(-1, to: today) { return "Yesterday" }
        guard let date = date(day) else { return day }
        if day > today, day < add(7, to: today) { return date.formatted(.dateTime.weekday(.wide)) }
        return day.prefix(4) == today.prefix(4) ? date.formatted(.dateTime.month(.abbreviated).day()) : date.formatted(.dateTime.month(.abbreviated).day().year())
    }
    static func reminderLabel(_ remindAt: String, dueDate: String?, today: String = string(Date())) -> String {
        guard let date = date(remindAt) else { return remindAt }
        let time = date.formatted(date: .omitted, time: .shortened)
        let day = String(remindAt.prefix(10))
        return day == dueDate ? time : "\(label(day, today: today)) \(time)"
    }
}
