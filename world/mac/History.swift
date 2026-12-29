import Foundation
import CryptoKit
import SQLite3

enum HistoryError: Error { case unavailable, incomplete }

enum History {
    // Only this path is supported. The page cannot supply SQL or a filesystem location.
    static func location() throws -> URL {
        let override = ProcessInfo.processInfo.environment["CODEPAL_USER_DATA_DIR"] ?? ""
        let base = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                               appropriateFor: nil, create: false)
        let folders = override.isEmpty
            ? ["CodePal", "codepal"].map { base.appendingPathComponent($0) }
            : [URL(fileURLWithPath: override)]
        guard let file = folders.map({ $0.appendingPathComponent("history.sqlite") })
            .first(where: { FileManager.default.fileExists(atPath: $0.path) })
        else { throw HistoryError.unavailable }
        return file
    }

    static func snapshot() throws -> [String: Any] {
        let path = try location().path
        var db: OpaquePointer?
        defer { sqlite3_close(db) }
        guard sqlite3_open_v2(path, &db, SQLITE_OPEN_READONLY | SQLITE_OPEN_NOMUTEX, nil) == SQLITE_OK
        else { throw HistoryError.unavailable }
        sqlite3_busy_timeout(db, 120)
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        func rows(_ sql: String, _ process: (OpaquePointer) -> Void) throws {
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK, let statement
            else { throw HistoryError.incomplete }
            sqlite3_bind_int64(statement, 1, now - 86_400_000)
            var rc = sqlite3_step(statement)
            while rc == SQLITE_ROW {
                process(statement)
                rc = sqlite3_step(statement)
            }
            if rc != SQLITE_DONE { throw HistoryError.incomplete }
        }
        func text(_ row: OpaquePointer, _ col: Int32) -> String {
            guard let value = sqlite3_column_text(row, col) else { return "" }
            return String(cString: value)
        }
        func fingerprint(_ value: String) -> String {
            SHA256.hash(data: Data(value.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined()
        }
        var sessions: [[String: Any]] = []
        try rows("""
          SELECT id, project_path, project_name, tool, status, has_pending_actions, updated_at
            FROM sessions WHERE updated_at >= ?
           ORDER BY updated_at DESC LIMIT 121
          """) { row in
            let folder = text(row, 1), project = text(row, 2)
            let name = project.isEmpty ? (folder as NSString).lastPathComponent : project
            sessions.append([
                "id": fingerprint(text(row, 0)), "project": fingerprint(folder.isEmpty ? name : folder),
                "name": name.isEmpty ? "—" : String(name.prefix(64)), "tool": text(row, 3),
                "status": text(row, 4), "pending": sqlite3_column_int(row, 5) != 0,
                "at": sqlite3_column_int64(row, 6)
            ])
        }
        var samples: [[String: Any]] = []
        try rows("""
          SELECT provider, window_id, label, remaining_percent, reset_at, sampled_at
            FROM quota_samples WHERE sampled_at >= ?
           ORDER BY sampled_at DESC LIMIT 4096
          """) { row in
            var item: [String: Any] = [
                "provider": text(row, 0), "windowId": text(row, 1), "label": text(row, 2),
                "remainingPercent": sqlite3_column_double(row, 3), "sampledAt": sqlite3_column_int64(row, 5)
            ]
            if sqlite3_column_type(row, 4) != SQLITE_NULL { item["resetAt"] = sqlite3_column_int64(row, 4) }
            samples.append(item)
        }
        return ["now": now, "sessions": Array(sessions.prefix(120)), "samples": samples, "truncated": sessions.count > 120]
    }
}
