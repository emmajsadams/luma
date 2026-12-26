import Foundation

/// Splits a note into blocks the app can draw. Anything it does not recognise is shown as plain text, never dropped.
enum MarkdownBlock: Equatable {
    case heading(Int, String), bullet(Int, String), numbered(Int, String, String), check(Bool, String), quote(String), code(String), paragraph(String), rule

    static func parse(_ text: String) -> [MarkdownBlock] {
        var blocks: [MarkdownBlock] = [], paragraph: [String] = [], code: [String]?
        func flush() { if !paragraph.isEmpty { blocks.append(.paragraph(paragraph.joined(separator: "\n"))); paragraph = [] } }
        for line in text.components(separatedBy: .newlines) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.wholeMatch(of: /```[^`]*/) != nil {
                if let lines = code { blocks.append(.code(lines.joined(separator: "\n"))); code = nil } else { flush(); code = [] }
                continue
            }
            if code != nil { code?.append(line); continue }
            let depth = line.prefix { $0 == " " || $0 == "\t" }.reduce(0) { $0 + ($1 == "\t" ? 2 : 1) } / 2
            if trimmed.isEmpty { flush() }
            else if let m = trimmed.wholeMatch(of: /(#{1,6})\s+(.*)/) { flush(); blocks.append(.heading(m.1.count, String(m.2))) }
            else if let m = trimmed.wholeMatch(of: /[-*+]\s+\[([ xX])\]\s+(.*)/) { flush(); blocks.append(.check(m.1 != " ", String(m.2))) }
            else if trimmed.wholeMatch(of: /(-{3,}|\*{3,}|_{3,})/) != nil { flush(); blocks.append(.rule) }
            else if let m = trimmed.wholeMatch(of: /[-*+]\s+(.*)/) { flush(); blocks.append(.bullet(depth, String(m.1))) }
            else if let m = trimmed.wholeMatch(of: /(\d+[.)])\s+(.*)/) { flush(); blocks.append(.numbered(depth, String(m.1), String(m.2))) }
            else if let m = trimmed.wholeMatch(of: />\s?(.*)/) { flush(); blocks.append(.quote(String(m.1))) }
            else { paragraph.append(line) }
        }
        if let lines = code { blocks.append(.code(lines.joined(separator: "\n"))) }
        flush()
        return blocks
    }
}
