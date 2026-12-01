import ApplicationServices
import AppKit
import Foundation
import SQLite3
import SwiftUI

// MARK: - Data Models

struct LiveRunStats: Codable {
    let providerTurnId: String
    let threadId: String
    let threadTitle: String
    let projectId: String
    let projectTitle: String
    let provider: String
    let model: String
    let startedAt: String?
    let elapsedSeconds: Double
    let activeSeconds: Double
    let waitSeconds: Double
    let contextUsedTokens: Int
    let contextMaxTokens: Int?
    let inputTokens: Int
    let cachedInputTokens: Int
    let outputTokens: Int
    let cacheHitRate: Double?
    let liveActiveTokPerSec: Double?
    let liveE2eTokPerSec: Double?
}

struct TurnStats: Codable {
    let providerTurnId: String
    let threadId: String
    let threadTitle: String
    let projectId: String
    let projectTitle: String
    let provider: String
    let model: String
    let status: String
    let usageSource: String
    let startedAt: String?
    let completedAt: String?
    let totalSeconds: Double
    let waitSeconds: Double
    let activeSeconds: Double
    let inputTokens: Int
    let cachedInputTokens: Int
    let cacheCreationTokens: Int
    let uncachedInputTokens: Int
    let outputTokens: Int
    let reasoningTokens: Int
    let usedTokens: Int
    let maxTokens: Int?
    let cacheHitRate: Double?
    let e2eTokPerSec: Double?
    let activeTokPerSec: Double?
    let isSpeedMeasured: Bool
}

struct ModelStats: Codable {
    let provider: String
    let model: String
    let totalTurns: Int
    let measuredTurns: Int
    let unavailableTurns: Int
    let runningTurns: Int
    let totalInputTokens: Int
    let cachedInputTokens: Int
    let cacheCreationTokens: Int
    let uncachedInputTokens: Int
    let totalOutputTokens: Int
    let reasoningTokens: Int
    let activeSeconds: Double
    let wallSeconds: Double
    let waitSeconds: Double
    let weightedActiveTokPerSec: Double?
    let weightedE2eTokPerSec: Double?
    let medianActiveTokPerSec: Double?
    let p90ActiveTokPerSec: Double?
    let weightedCacheHitRate: Double?
}

struct ThreadStats: Codable {
    let threadId: String
    let threadTitle: String
    let projectTitle: String
    let totalTurns: Int
    let measuredTurns: Int
    let totalInputTokens: Int
    let cachedInputTokens: Int
    let totalOutputTokens: Int
    let weightedActiveTokPerSec: Double?
    let weightedE2eTokPerSec: Double?
    let weightedCacheHitRate: Double?
    let lastActivityAt: String?
}

struct SummaryStats: Codable {
    let totalTurns: Int
    let measuredTurns: Int
    let unavailableTurns: Int
    let runningTurns: Int
    let totalInputTokens: Int
    let cachedInputTokens: Int
    let cacheCreationTokens: Int
    let uncachedInputTokens: Int
    let totalOutputTokens: Int
    let reasoningTokens: Int
    let activeSeconds: Double
    let wallSeconds: Double
    let waitSeconds: Double
    let weightedActiveTokPerSec: Double?
    let weightedE2eTokPerSec: Double?
    let medianActiveTokPerSec: Double?
    let p90ActiveTokPerSec: Double?
    let weightedCacheHitRate: Double?
}

struct StatsPayload: Codable {
    let generatedAt: String
    let dataDir: String
    let dbPath: String
    let dbExists: Bool
    let range: String
    let summary: SummaryStats
    let liveRuns: [LiveRunStats]
    let byModel: [ModelStats]
    let latestTurn: TurnStats?
    let activeThread: ThreadStats?
    let recentTurns: [TurnStats]
}

// MARK: - Read-Only SQLite Engine

enum StatsReader {
    static let waitItemTypes: Set<String> = [
        "command_execution",
        "dynamic_tool",
        "web_search",
        "file_search",
        "file_change",
        "user_input_request",
    ]

    static func resolveDataDir(_ overrideDir: String? = nil) -> String {
        if let overrideDir, !overrideDir.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return (overrideDir as NSString).standardizingPath
        }
        if let envDir = ProcessInfo.processInfo.environment["T3_DATA_DIR"],
           !envDir.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return (envDir as NSString).standardizingPath
        }
        return (NSHomeDirectory() as NSString).appendingPathComponent(".t3/userdata")
    }

    static func fileStatSignature(_ path: String) -> String {
        var st = stat()
        if stat(path, &st) == 0 {
            return "\(st.st_mtimespec.tv_sec).\(st.st_mtimespec.tv_nsec):\(st.st_size)"
        }
        return "missing"
    }

    static func getDbFingerprint(dataDir: String) -> String {
        let mainPath = (dataDir as NSString).appendingPathComponent("statev2.sqlite")
        let walPath = (dataDir as NSString).appendingPathComponent("statev2.sqlite-wal")
        return "\(fileStatSignature(mainPath))|\(fileStatSignature(walPath))"
    }

    static func mergeIntervals(_ intervals: [(Double, Double)]) -> Double {
        let valid = intervals
            .filter { $0.0.isFinite && $0.1.isFinite && $0.1 > $0.0 }
            .sorted { $0.0 == $1.0 ? $0.1 < $1.1 : $0.0 < $1.0 }
        guard let first = valid.first else { return 0 }
        var total = 0.0
        var curStart = first.0
        var curEnd = first.1
        for iv in valid.dropFirst() {
            if iv.0 <= curEnd {
                if iv.1 > curEnd { curEnd = iv.1 }
            } else {
                total += (curEnd - curStart)
                curStart = iv.0
                curEnd = iv.1
            }
        }
        total += (curEnd - curStart)
        return total
    }

    private static func percentileSorted(_ sorted: [Double], _ q: Double) -> Double? {
        guard !sorted.isEmpty else { return nil }
        if sorted.count == 1 { return sorted[0] }
        let idx = Double(sorted.count - 1) * q
        let lo = Int(floor(idx))
        let hi = Int(ceil(idx))
        if lo == hi { return sorted[lo] }
        let frac = idx - Double(lo)
        return sorted[lo] * (1.0 - frac) + sorted[hi] * frac
    }

    private static func parseJsonDict(_ raw: String?) -> [String: Any]? {
        guard let raw, !raw.isEmpty, let data = raw.data(using: .utf8) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    private static func nonNegInt(_ val: Any?) -> Int {
        if let n = val as? NSNumber {
            let v = n.intValue
            return v > 0 ? v : 0
        }
        return 0
    }

    private static func columnText(_ stmt: OpaquePointer?, _ index: Int32) -> String? {
        guard let cStr = sqlite3_column_text(stmt, index) else { return nil }
        return String(cString: cStr)
    }

    private struct ExtractedTokens {
        let usageSource: String
        let inputTokens: Int
        let cachedInputTokens: Int
        let cacheCreationTokens: Int
        let uncachedInputTokens: Int
        let outputTokens: Int
        let reasoningTokens: Int
        let usedTokens: Int
        let maxTokens: Int?
        let tokenUpdatedAt: String?
        let cacheHitRate: Double?
    }

    private static func hasAnyTokenUsage(_ dict: [String: Any]?) -> Bool {
        guard let dict else { return false }
        return nonNegInt(dict["inputTokens"]) > 0
            || nonNegInt(dict["cachedInputTokens"]) > 0
            || nonNegInt(dict["cacheCreationTokens"]) > 0
            || nonNegInt(dict["outputTokens"]) > 0
            || nonNegInt(dict["reasoningTokens"]) > 0
            || nonNegInt(dict["reasoningOutputTokens"]) > 0
            || nonNegInt(dict["usedTokens"]) > 0
    }

    private static func extractTokens(_ ptPayload: [String: Any]) -> ExtractedTokens {
        let ttu = ptPayload["turnTokenUsage"] as? [String: Any]
        let tu = ptPayload["tokenUsage"] as? [String: Any]
        let ttuStatus = ttu?["usageStatus"] as? String ?? "none"

        var source = "unavailable"
        var raw: [String: Any]? = nil

        if let ttu, ttuStatus != "unavailable", hasAnyTokenUsage(ttu) {
            source = "turnTokenUsage"
            raw = ttu
        } else if let tu, hasAnyTokenUsage(tu) {
            source = "tokenUsage"
            raw = tu
        }

        let maxTokVal = nonNegInt(tu?["maxTokens"])
        let maxTokens: Int? = maxTokVal > 0 ? maxTokVal : nil
        let tokenUpdatedAt = tu?["updatedAt"] as? String

        guard let raw else {
            return ExtractedTokens(
                usageSource: "unavailable",
                inputTokens: 0,
                cachedInputTokens: 0,
                cacheCreationTokens: 0,
                uncachedInputTokens: 0,
                outputTokens: 0,
                reasoningTokens: 0,
                usedTokens: 0,
                maxTokens: maxTokens,
                tokenUpdatedAt: tokenUpdatedAt,
                cacheHitRate: nil
            )
        }

        let rawInput = nonNegInt(raw["inputTokens"])
        let cached = nonNegInt(raw["cachedInputTokens"])
        let cacheCreate = nonNegInt(raw["cacheCreationTokens"])
        let inputTokens = max(rawInput, cached + cacheCreate)
        let uncached = max(0, inputTokens - cached - cacheCreate)

        let rawOutput = nonNegInt(raw["outputTokens"])
        let reasoning = raw["reasoningTokens"] != nil
            ? nonNegInt(raw["reasoningTokens"])
            : nonNegInt(raw["reasoningOutputTokens"])
        let outputTokens = max(rawOutput, reasoning)
        let usedTokens = nonNegInt(tu?["usedTokens"])

        return ExtractedTokens(
            usageSource: source,
            inputTokens: inputTokens,
            cachedInputTokens: cached,
            cacheCreationTokens: cacheCreate,
            uncachedInputTokens: uncached,
            outputTokens: outputTokens,
            reasoningTokens: reasoning,
            usedTokens: usedTokens,
            maxTokens: maxTokens,
            tokenUpdatedAt: tokenUpdatedAt,
            cacheHitRate: inputTokens > 0 ? Double(cached) / Double(inputTokens) : nil
        )
    }

    private final class Accumulator {
        var totalTurns = 0
        var measuredTurns = 0
        var unavailableTurns = 0
        var runningTurns = 0
        var totalInputTokens = 0
        var cachedInputTokens = 0
        var cacheCreationTokens = 0
        var uncachedInputTokens = 0
        var totalOutputTokens = 0
        var reasoningTokens = 0
        var speedMeasuredOutputTokens = 0
        var activeSeconds = 0.0
        var wallSeconds = 0.0
        var waitSeconds = 0.0
        var activeSpeedSamples: [Double] = []

        func add(_ turn: TurnStats) {
            totalTurns += 1
            if turn.status == "running" {
                runningTurns += 1
                return
            }
            if turn.usageSource == "unavailable" {
                unavailableTurns += 1
                return
            }
            totalInputTokens += turn.inputTokens
            cachedInputTokens += turn.cachedInputTokens
            cacheCreationTokens += turn.cacheCreationTokens
            uncachedInputTokens += turn.uncachedInputTokens
            totalOutputTokens += turn.outputTokens
            reasoningTokens += turn.reasoningTokens

            if turn.isSpeedMeasured, let activeTps = turn.activeTokPerSec {
                measuredTurns += 1
                speedMeasuredOutputTokens += turn.outputTokens
                activeSeconds += turn.activeSeconds
                wallSeconds += turn.totalSeconds
                waitSeconds += turn.waitSeconds
                activeSpeedSamples.append(activeTps)
            }
        }

        func weightedActiveSpeed() -> Double? {
            activeSeconds > 0 ? Double(speedMeasuredOutputTokens) / activeSeconds : nil
        }

        func weightedE2eSpeed() -> Double? {
            wallSeconds > 0 ? Double(speedMeasuredOutputTokens) / wallSeconds : nil
        }

        func medianActiveSpeed() -> Double? {
            percentileSorted(activeSpeedSamples.sorted(), 0.5)
        }

        func p90ActiveSpeed() -> Double? {
            percentileSorted(activeSpeedSamples.sorted(), 0.9)
        }

        func weightedCacheHitRate() -> Double? {
            totalInputTokens > 0 ? Double(cachedInputTokens) / Double(totalInputTokens) : nil
        }
    }

    static func loadStats(dataDir overrideDir: String? = nil, range: String = "all", windowTitle: String? = nil) -> StatsPayload {
        let dataDir = resolveDataDir(overrideDir)
        let dbPath = (dataDir as NSString).appendingPathComponent("statev2.sqlite")
        let now = Date()
        let nowMs = now.timeIntervalSince1970 * 1000.0

        let fmtFrac = ISO8601DateFormatter()
        fmtFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let fmtPlain = ISO8601DateFormatter()
        fmtPlain.formatOptions = [.withInternetDateTime]

        func parseIsoMs(_ s: String?) -> Double? {
            guard let s, !s.isEmpty else { return nil }
            if let d = fmtFrac.date(from: s) {
                return d.timeIntervalSince1970 * 1000.0
            }
            if let d = fmtPlain.date(from: s) {
                return d.timeIntervalSince1970 * 1000.0
            }
            return nil
        }

        let nowIso = fmtFrac.string(from: now)
        let dbExists = FileManager.default.fileExists(atPath: dbPath)

        let rangeMsMap: [String: Double] = [
            "24h": 24 * 3600 * 1000,
            "7d": 7 * 24 * 3600 * 1000,
            "30d": 30 * 24 * 3600 * 1000,
        ]
        let sinceMs: Double? = rangeMsMap[range].map { nowMs - $0 }

        if !dbExists {
            return StatsPayload(
                generatedAt: nowIso,
                dataDir: dataDir,
                dbPath: dbPath,
                dbExists: false,
                range: range,
                summary: SummaryStats(
                    totalTurns: 0,
                    measuredTurns: 0,
                    unavailableTurns: 0,
                    runningTurns: 0,
                    totalInputTokens: 0,
                    cachedInputTokens: 0,
                    cacheCreationTokens: 0,
                    uncachedInputTokens: 0,
                    totalOutputTokens: 0,
                    reasoningTokens: 0,
                    activeSeconds: 0,
                    wallSeconds: 0,
                    waitSeconds: 0,
                    weightedActiveTokPerSec: nil,
                    weightedE2eTokPerSec: nil,
                    medianActiveTokPerSec: nil,
                    p90ActiveTokPerSec: nil,
                    weightedCacheHitRate: nil
                ),
                liveRuns: [],
                byModel: [],
                latestTurn: nil,
                activeThread: nil,
                recentTurns: []
            )
        }

        var db: OpaquePointer?
        let rc = sqlite3_open_v2(dbPath, &db, SQLITE_OPEN_READONLY | SQLITE_OPEN_NOMUTEX, nil)
        guard rc == SQLITE_OK, let db else {
            if let db { sqlite3_close(db) }
            return StatsPayload(
                generatedAt: nowIso,
                dataDir: dataDir,
                dbPath: dbPath,
                dbExists: false,
                range: range,
                summary: SummaryStats(
                    totalTurns: 0,
                    measuredTurns: 0,
                    unavailableTurns: 0,
                    runningTurns: 0,
                    totalInputTokens: 0,
                    cachedInputTokens: 0,
                    cacheCreationTokens: 0,
                    uncachedInputTokens: 0,
                    totalOutputTokens: 0,
                    reasoningTokens: 0,
                    activeSeconds: 0,
                    wallSeconds: 0,
                    waitSeconds: 0,
                    weightedActiveTokPerSec: nil,
                    weightedE2eTokPerSec: nil,
                    medianActiveTokPerSec: nil,
                    p90ActiveTokPerSec: nil,
                    weightedCacheHitRate: nil
                ),
                liveRuns: [],
                byModel: [],
                latestTurn: nil,
                activeThread: nil,
                recentTurns: []
            )
        }
        defer { sqlite3_close(db) }
        sqlite3_busy_timeout(db, 1500)

        // 1. Query wait intervals
        var waitMap: [String: [(Double, Double)]] = [:]
        let waitSql = """
        SELECT provider_turn_id, type, payload_json
        FROM orchestration_v2_projection_turn_items
        WHERE provider_turn_id IS NOT NULL
          AND type IN ('command_execution', 'dynamic_tool', 'web_search', 'file_search', 'file_change', 'user_input_request')
        """
        var waitStmt: OpaquePointer?
        if sqlite3_prepare_v2(db, waitSql, -1, &waitStmt, nil) == SQLITE_OK, let waitStmt {
            defer { sqlite3_finalize(waitStmt) }
            while sqlite3_step(waitStmt) == SQLITE_ROW {
                guard let turnId = columnText(waitStmt, 0),
                      let itemType = columnText(waitStmt, 1),
                      waitItemTypes.contains(itemType),
                      let payload = parseJsonDict(columnText(waitStmt, 2)),
                      let sMs = parseIsoMs(payload["startedAt"] as? String),
                      let eMs = parseIsoMs(payload["completedAt"] as? String),
                      eMs > sMs else {
                    continue
                }
                waitMap[turnId, default: []].append((sMs, eMs))
            }
        }

        // 2. Query turns joined with runs, threads, projects
        let turnsSql = """
        SELECT
          pt.provider_turn_id,
          pt.thread_id,
          pt.status,
          pt.started_at,
          pt.completed_at,
          pt.payload_json,
          r.provider,
          r.payload_json,
          t.title,
          t.project_id,
          t.default_provider,
          t.payload_json,
          p.title
        FROM orchestration_v2_projection_provider_turns pt
        LEFT JOIN orchestration_v2_projection_run_attempts ra ON pt.run_attempt_id = ra.attempt_id
        LEFT JOIN orchestration_v2_projection_runs r ON ra.run_id = r.run_id
        LEFT JOIN orchestration_v2_projection_threads t ON pt.thread_id = t.thread_id
        LEFT JOIN projection_projects p ON t.project_id = p.project_id
        ORDER BY COALESCE(pt.started_at, pt.completed_at) ASC, pt.ordinal ASC
        """

        var allTurns: [TurnStats] = []
        var liveRuns: [LiveRunStats] = []
        let summaryAcc = Accumulator()
        var modelAccs: [String: (provider: String, model: String, acc: Accumulator)] = [:]
        var threadAccs: [String: (title: String, projectTitle: String, lastAt: String?, acc: Accumulator)] = [:]

        var turnStmt: OpaquePointer?
        if sqlite3_prepare_v2(db, turnsSql, -1, &turnStmt, nil) == SQLITE_OK, let turnStmt {
            defer { sqlite3_finalize(turnStmt) }
            while sqlite3_step(turnStmt) == SQLITE_ROW {
                let providerTurnId = columnText(turnStmt, 0) ?? ""
                let threadId = columnText(turnStmt, 1) ?? ""
                let turnStatus = columnText(turnStmt, 2) ?? "unknown"
                let startedAt = columnText(turnStmt, 3)
                let completedAt = columnText(turnStmt, 4)
                let ptPayload = parseJsonDict(columnText(turnStmt, 5)) ?? [:]
                let runProvider = columnText(turnStmt, 6)
                let runPayload = parseJsonDict(columnText(turnStmt, 7)) ?? [:]
                let threadTitle = columnText(turnStmt, 8) ?? (threadId.isEmpty ? "Untitled Thread" : threadId)
                let projectId = columnText(turnStmt, 9) ?? "unknown"
                let defaultProvider = columnText(turnStmt, 10)
                let threadPayload = parseJsonDict(columnText(turnStmt, 11)) ?? [:]
                let projectTitle = columnText(turnStmt, 12) ?? "No Project"

                let startedAtMs = parseIsoMs(startedAt)
                let completedAtMs = parseIsoMs(completedAt)

                if let sinceMs {
                    let refMs = startedAtMs ?? completedAtMs
                    if refMs == nil || refMs! < sinceMs {
                        continue
                    }
                }

                let nativeDriver = (ptPayload["nativeTurnRef"] as? [String: Any])?["driver"] as? String
                let provider = runProvider ?? nativeDriver ?? defaultProvider ?? "unknown"

                let ttuModels = (ptPayload["turnTokenUsage"] as? [String: Any])?["models"] as? [String]
                let runModel = (runPayload["modelSelection"] as? [String: Any])?["model"] as? String
                let threadModel = (threadPayload["modelSelection"] as? [String: Any])?["model"] as? String
                let model = (ptPayload["model"] as? String)
                    ?? ttuModels?.first
                    ?? runModel
                    ?? threadModel
                    ?? "unknown"

                let tokens = extractTokens(ptPayload)
                let isRunning = (turnStatus == "running")
                let tokenUpdatedMs = parseIsoMs(tokens.tokenUpdatedAt)

                var effectiveEndMs = completedAtMs
                if isRunning {
                    effectiveEndMs = max(nowMs, tokenUpdatedMs ?? 0, startedAtMs ?? 0)
                }

                var totalSeconds = 0.0
                var waitSeconds = 0.0
                var activeSeconds = 0.0

                if let sMs = startedAtMs, let eMs = effectiveEndMs, eMs > sMs {
                    let totalMs = eMs - sMs
                    let clamped = (waitMap[providerTurnId] ?? []).compactMap { iv -> (Double, Double)? in
                        let cs = max(iv.0, sMs)
                        let ce = min(iv.1, eMs)
                        return ce > cs ? (cs, ce) : nil
                    }
                    let waitMs = mergeIntervals(clamped)
                    let activeMs = max(0.0, totalMs - waitMs)
                    totalSeconds = totalMs / 1000.0
                    waitSeconds = waitMs / 1000.0
                    activeSeconds = activeMs / 1000.0
                }

                let hasTimedOutput = tokens.outputTokens > 0 && (!isRunning || tokens.usageSource == "turnTokenUsage")
                let e2eTokPerSec: Double? = (hasTimedOutput && totalSeconds >= 0.05)
                    ? Double(tokens.outputTokens) / totalSeconds : nil
                let activeTokPerSec: Double? = (hasTimedOutput && activeSeconds >= 0.05)
                    ? Double(tokens.outputTokens) / activeSeconds : nil

                let isSpeedMeasured = !isRunning
                    && tokens.usageSource != "unavailable"
                    && tokens.outputTokens > 0
                    && activeSeconds >= 0.05
                    && totalSeconds >= 0.05

                let turn = TurnStats(
                    providerTurnId: providerTurnId,
                    threadId: threadId,
                    threadTitle: threadTitle,
                    projectId: projectId,
                    projectTitle: projectTitle,
                    provider: provider,
                    model: model,
                    status: turnStatus,
                    usageSource: tokens.usageSource,
                    startedAt: startedAt,
                    completedAt: completedAt,
                    totalSeconds: totalSeconds,
                    waitSeconds: waitSeconds,
                    activeSeconds: activeSeconds,
                    inputTokens: tokens.inputTokens,
                    cachedInputTokens: tokens.cachedInputTokens,
                    cacheCreationTokens: tokens.cacheCreationTokens,
                    uncachedInputTokens: tokens.uncachedInputTokens,
                    outputTokens: tokens.outputTokens,
                    reasoningTokens: tokens.reasoningTokens,
                    usedTokens: tokens.usedTokens,
                    maxTokens: tokens.maxTokens,
                    cacheHitRate: tokens.cacheHitRate,
                    e2eTokPerSec: e2eTokPerSec,
                    activeTokPerSec: activeTokPerSec,
                    isSpeedMeasured: isSpeedMeasured
                )

                allTurns.append(turn)
                summaryAcc.add(turn)

                let modelKey = "\(provider)\0\(model)"
                if modelAccs[modelKey] == nil {
                    modelAccs[modelKey] = (provider, model, Accumulator())
                }
                modelAccs[modelKey]?.acc.add(turn)

                if threadAccs[threadId] == nil {
                    threadAccs[threadId] = (threadTitle, projectTitle, startedAt ?? completedAt, Accumulator())
                }
                threadAccs[threadId]?.acc.add(turn)
                if let ts = startedAt ?? completedAt {
                    let prev = threadAccs[threadId]?.lastAt ?? ""
                    if ts > prev {
                        threadAccs[threadId]?.lastAt = ts
                    }
                }

                if isRunning {
                    liveRuns.append(
                        LiveRunStats(
                            providerTurnId: providerTurnId,
                            threadId: threadId,
                            threadTitle: threadTitle,
                            projectId: projectId,
                            projectTitle: projectTitle,
                            provider: provider,
                            model: model,
                            startedAt: startedAt,
                            elapsedSeconds: totalSeconds,
                            activeSeconds: activeSeconds,
                            waitSeconds: waitSeconds,
                            contextUsedTokens: tokens.usedTokens,
                            contextMaxTokens: tokens.maxTokens,
                            inputTokens: tokens.inputTokens,
                            cachedInputTokens: tokens.cachedInputTokens,
                            outputTokens: tokens.outputTokens,
                            cacheHitRate: tokens.cacheHitRate,
                            liveActiveTokPerSec: activeTokPerSec,
                            liveE2eTokPerSec: e2eTokPerSec
                        )
                    )
                }
            }
        }

        let byModel = modelAccs.values
            .map { entry in
                ModelStats(
                    provider: entry.provider,
                    model: entry.model,
                    totalTurns: entry.acc.totalTurns,
                    measuredTurns: entry.acc.measuredTurns,
                    unavailableTurns: entry.acc.unavailableTurns,
                    runningTurns: entry.acc.runningTurns,
                    totalInputTokens: entry.acc.totalInputTokens,
                    cachedInputTokens: entry.acc.cachedInputTokens,
                    cacheCreationTokens: entry.acc.cacheCreationTokens,
                    uncachedInputTokens: entry.acc.uncachedInputTokens,
                    totalOutputTokens: entry.acc.totalOutputTokens,
                    reasoningTokens: entry.acc.reasoningTokens,
                    activeSeconds: entry.acc.activeSeconds,
                    wallSeconds: entry.acc.wallSeconds,
                    waitSeconds: entry.acc.waitSeconds,
                    weightedActiveTokPerSec: entry.acc.weightedActiveSpeed(),
                    weightedE2eTokPerSec: entry.acc.weightedE2eSpeed(),
                    medianActiveTokPerSec: entry.acc.medianActiveSpeed(),
                    p90ActiveTokPerSec: entry.acc.p90ActiveSpeed(),
                    weightedCacheHitRate: entry.acc.weightedCacheHitRate()
                )
            }
            .sorted {
                if $0.totalOutputTokens != $1.totalOutputTokens {
                    return $0.totalOutputTokens > $1.totalOutputTokens
                }
                return $0.totalTurns > $1.totalTurns
            }

        if let windowTitle {
            let ids = Set(allTurns.filter { $0.projectTitle + " / " + $0.threadTitle == windowTitle }.map { $0.threadId })
            let selected = ids.count == 1 ? ids.first : nil
            allTurns.removeAll { $0.threadId != selected }
            liveRuns.removeAll { $0.threadId != selected }
        }
        let latestMeasured = allTurns.last { $0.isSpeedMeasured } ?? allTurns.last { $0.status != "running" }
        let activeThreadId = liveRuns.last?.threadId ?? allTurns.last?.threadId
        var activeThreadStats: ThreadStats? = nil
        if let tid = activeThreadId, let tEntry = threadAccs[tid] {
            activeThreadStats = ThreadStats(
                threadId: tid,
                threadTitle: tEntry.title,
                projectTitle: tEntry.projectTitle,
                totalTurns: tEntry.acc.totalTurns,
                measuredTurns: tEntry.acc.measuredTurns,
                totalInputTokens: tEntry.acc.totalInputTokens,
                cachedInputTokens: tEntry.acc.cachedInputTokens,
                totalOutputTokens: tEntry.acc.totalOutputTokens,
                weightedActiveTokPerSec: tEntry.acc.weightedActiveSpeed(),
                weightedE2eTokPerSec: tEntry.acc.weightedE2eSpeed(),
                weightedCacheHitRate: tEntry.acc.weightedCacheHitRate(),
                lastActivityAt: tEntry.lastAt
            )
        }

        let summary = SummaryStats(
            totalTurns: summaryAcc.totalTurns,
            measuredTurns: summaryAcc.measuredTurns,
            unavailableTurns: summaryAcc.unavailableTurns,
            runningTurns: summaryAcc.runningTurns,
            totalInputTokens: summaryAcc.totalInputTokens,
            cachedInputTokens: summaryAcc.cachedInputTokens,
            cacheCreationTokens: summaryAcc.cacheCreationTokens,
            uncachedInputTokens: summaryAcc.uncachedInputTokens,
            totalOutputTokens: summaryAcc.totalOutputTokens,
            reasoningTokens: summaryAcc.reasoningTokens,
            activeSeconds: summaryAcc.activeSeconds,
            wallSeconds: summaryAcc.wallSeconds,
            waitSeconds: summaryAcc.waitSeconds,
            weightedActiveTokPerSec: summaryAcc.weightedActiveSpeed(),
            weightedE2eTokPerSec: summaryAcc.weightedE2eSpeed(),
            medianActiveTokPerSec: summaryAcc.medianActiveSpeed(),
            p90ActiveTokPerSec: summaryAcc.p90ActiveSpeed(),
            weightedCacheHitRate: summaryAcc.weightedCacheHitRate()
        )

        return StatsPayload(
            generatedAt: nowIso,
            dataDir: dataDir,
            dbPath: dbPath,
            dbExists: true,
            range: range,
            summary: summary,
            liveRuns: liveRuns,
            byModel: byModel,
            latestTurn: latestMeasured,
            activeThread: activeThreadStats,
            recentTurns: Array(allTurns.suffix(12).reversed())
        )
    }
}

// MARK: - Formatting Helpers

enum Fmt {
    static func speed(_ v: Double?) -> String {
        guard let v, v.isFinite else { return "—" }
        return String(format: "%.1f tok/s", v)
    }

    static func speedShort(_ v: Double?) -> String {
        guard let v, v.isFinite else { return "—" }
        return String(format: "%.1f", v)
    }

    static func pct(_ v: Double?) -> String {
        guard let v, v.isFinite else { return "—" }
        return String(format: "%.1f%%", v * 100.0)
    }

    static func pctShort(_ v: Double?) -> String {
        guard let v, v.isFinite else { return "—" }
        return String(format: "%.0f%%", v * 100.0)
    }

    static func compact(_ n: Int) -> String {
        let v = Double(n)
        if v >= 1_000_000 { return String(format: "%.2fM", v / 1_000_000) }
        if v >= 10_000 { return String(format: "%.1fK", v / 1_000) }
        return NumberFormatter.localizedString(from: NSNumber(value: n), number: .decimal)
    }

    static func sec(_ s: Double) -> String {
        if s >= 60 {
            let m = Int(s) / 60
            let r = Int(s) % 60
            return "\(m)m\(r)s"
        }
        return String(format: "%.1fs", s)
    }
}

// MARK: - Preferences & Display Mode

enum HudDisplayMode: String, CaseIterable {
    case latestTurn = "latestTurn"
    case activeThread = "activeThread"
    case summary24h = "summary24h"
    case summaryAll = "summaryAll"

    var title: String {
        switch self {
        case .latestTurn: return "Latest Turn"
        case .activeThread: return "Active Thread"
        case .summary24h: return "Last 24h"
        case .summaryAll: return "All Time"
        }
    }
}

enum Prefs {
    static let hudVisible = "t3hud.visible"
    static let onlyWhenT3Front = "t3hud.onlyWhenT3Front"
    static let displayMode = "t3hud.displayMode"
    static let showMenuBarText = "t3hud.showMenuBarText"
    static let hudOriginX = "t3hud.originX"
    static let hudOriginY = "t3hud.originY"
    static let hasCustomOrigin = "t3hud.hasCustomOrigin"
}

// MARK: - Floating Capsule UI

enum CapsuleTextBuilder {
    static let sizes = [12, 14, 16, 20, 24]
    static var size: CGFloat {
        let saved = UserDefaults.standard.integer(forKey: "t3hud.capsuleFontSize")
        return CGFloat(sizes.contains(saved) ? saved : 16)
    }
    private static var numFont: NSFont { .monospacedDigitSystemFont(ofSize: size, weight: .semibold) }
    private static var labelFont: NSFont { .monospacedDigitSystemFont(ofSize: size, weight: .medium) }

    static func cacheColor(for rate: Double?) -> NSColor {
        guard let rate, rate.isFinite else { return .labelColor }
        if rate >= 0.75 { return .systemGreen }
        if rate >= 0.40 { return .systemOrange }
        return .systemRed
    }

    static func build(parts: [(text: String, font: NSFont, color: NSColor)]) -> NSAttributedString {
        let out = NSMutableAttributedString()
        for part in parts {
            out.append(NSAttributedString(
                string: part.text,
                attributes: [
                    .font: part.font,
                    .foregroundColor: part.color,
                ]
            ))
        }
        return out
    }

    static func speedAndCache(prefix: String? = nil, speed: Double?, cacheRate: Double?, ctxPct: Double? = nil) -> NSAttributedString {
        var parts: [(String, NSFont, NSColor)] = []
        if let prefix, !prefix.isEmpty {
            parts.append(("\(prefix) ", labelFont, .secondaryLabelColor))
        }
        parts.append(("⚡ ", labelFont, .systemBlue))
        parts.append((Fmt.speedShort(speed), numFont, .labelColor))
        parts.append((" tok/s", labelFont, .secondaryLabelColor))
        parts.append(("  ·  ", labelFont, .tertiaryLabelColor))
        parts.append(("Cache ", labelFont, .secondaryLabelColor))
        parts.append((Fmt.pct(cacheRate), numFont, cacheColor(for: cacheRate)))
        if let ctxPct {
            parts.append(("  ·  ", labelFont, .tertiaryLabelColor))
            parts.append((String(format: "%.0f%%", ctxPct), numFont, .labelColor))
            parts.append((" ctx", labelFont, .secondaryLabelColor))
        }
        return build(parts: parts)
    }

    static func plain(_ text: String, color: NSColor = .secondaryLabelColor) -> NSAttributedString {
        build(parts: [(text, labelFont, color)])
    }
}

@MainActor
final class DraggableCapsuleView: NSView {
    private let effectView = NSVisualEffectView()
    private let dotView = NSView()
    private let labelField = NSTextField(labelWithString: "")

    var onClick: (() -> Void)?
    var onRightClick: ((NSEvent) -> Void)?
    var onDragFinished: ((NSPoint) -> Void)?

    private var mouseDownScreenPoint: NSPoint?
    private var initialWindowOrigin: NSPoint?
    private var didDrag = false

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        setup()
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func setup() {
        wantsLayer = true
        layer?.backgroundColor = NSColor.clear.cgColor

        effectView.translatesAutoresizingMaskIntoConstraints = false
        effectView.material = .hudWindow
        effectView.blendingMode = .behindWindow
        effectView.state = .active
        effectView.wantsLayer = true
        effectView.layer?.cornerRadius = 15
        effectView.layer?.masksToBounds = true
        effectView.layer?.borderWidth = 1.0
        effectView.layer?.borderColor = NSColor.separatorColor.withAlphaComponent(0.35).cgColor
        addSubview(effectView)

        dotView.translatesAutoresizingMaskIntoConstraints = false
        dotView.wantsLayer = true
        dotView.layer?.cornerRadius = 4
        dotView.layer?.backgroundColor = NSColor.systemGreen.cgColor
        effectView.addSubview(dotView)

        labelField.translatesAutoresizingMaskIntoConstraints = false
        labelField.lineBreakMode = .byTruncatingTail
        labelField.maximumNumberOfLines = 1
        effectView.addSubview(labelField)

        NSLayoutConstraint.activate([
            effectView.leadingAnchor.constraint(equalTo: leadingAnchor),
            effectView.trailingAnchor.constraint(equalTo: trailingAnchor),
            effectView.topAnchor.constraint(equalTo: topAnchor),
            effectView.bottomAnchor.constraint(equalTo: bottomAnchor),

            dotView.leadingAnchor.constraint(equalTo: effectView.leadingAnchor, constant: 11),
            dotView.centerYAnchor.constraint(equalTo: effectView.centerYAnchor),
            dotView.widthAnchor.constraint(equalToConstant: 8),
            dotView.heightAnchor.constraint(equalToConstant: 8),

            labelField.leadingAnchor.constraint(equalTo: dotView.trailingAnchor, constant: 7),
            labelField.trailingAnchor.constraint(equalTo: effectView.trailingAnchor, constant: -12),
            labelField.centerYAnchor.constraint(equalTo: effectView.centerYAnchor),
        ])
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        effectView.layer?.borderColor = NSColor.separatorColor.withAlphaComponent(0.35).cgColor
    }

    func update(attributedText: NSAttributedString, dotColor: NSColor, tooltip: String) -> NSSize {
        labelField.attributedStringValue = attributedText
        dotView.layer?.backgroundColor = dotColor.cgColor
        self.toolTip = tooltip
        let textWidth = ceil(attributedText.size().width)
        let width = min(max(textWidth + 38, 150), 380 * CapsuleTextBuilder.size / 12)
        return NSSize(width: width, height: max(30, ceil(attributedText.size().height) + 10))
    }

    override func mouseDown(with event: NSEvent) {
        mouseDownScreenPoint = NSEvent.mouseLocation
        initialWindowOrigin = window?.frame.origin
        didDrag = false
    }

    override func mouseDragged(with event: NSEvent) {
        guard let startMouse = mouseDownScreenPoint,
              let startOrigin = initialWindowOrigin,
              let win = window else { return }
        let cur = NSEvent.mouseLocation
        let dx = cur.x - startMouse.x
        let dy = cur.y - startMouse.y
        if !didDrag && hypot(dx, dy) >= 4.0 {
            didDrag = true
        }
        if didDrag {
            win.setFrameOrigin(NSPoint(x: startOrigin.x + dx, y: startOrigin.y + dy))
        }
    }

    override func mouseUp(with event: NSEvent) {
        if didDrag {
            if let origin = window?.frame.origin {
                onDragFinished?(origin)
            }
        } else {
            onClick?()
        }
        mouseDownScreenPoint = nil
        initialWindowOrigin = nil
        didDrag = false
    }

    override func rightMouseUp(with event: NSEvent) {
        onRightClick?(event)
    }
}

@MainActor
final class FloatingHudPanel: NSPanel {
    let capsuleView = DraggableCapsuleView(frame: NSRect(x: 0, y: 0, width: 220, height: 30))

    init() {
        super.init(
            contentRect: NSRect(x: 0, y: 0, width: 220, height: 30),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        isFloatingPanel = true
        level = .floating
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        hidesOnDeactivate = false
        isMovableByWindowBackground = false
        contentView = capsuleView
    }

    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

// MARK: - SwiftUI Popover Store & Views

@MainActor
final class PopoverStore: ObservableObject {
    @Published var payload: StatsPayload?
    @Published var selectedRange: String = "all"
    @Published var onlyWhenT3Front: Bool = false
    @Published var hudVisible: Bool = true
    @Published var lastUpdatedText: String = "—"

    var onRangeChanged: ((String) -> Void)?
    var onToggleOnlyT3: ((Bool) -> Void)?
    var onToggleHudVisible: (() -> Void)?
    var onRefresh: (() -> Void)?
    var onOpenWebDashboard: (() -> Void)?
    var onQuit: (() -> Void)?
}

private func cacheTone(_ rate: Double?) -> Color {
    guard let rate, rate.isFinite else { return .secondary }
    if rate >= 0.75 { return .green }
    if rate >= 0.40 { return .orange }
    return .red
}

private struct CardContainer<Content: View>: View {
    let content: Content

    init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    var body: some View {
        content
            .padding(11)
            .background(
                RoundedRectangle(cornerRadius: 11, style: .continuous)
                    .fill(Color.primary.opacity(0.045))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 11, style: .continuous)
                    .strokeBorder(Color.primary.opacity(0.09), lineWidth: 1)
            )
    }
}

private struct MiniStatBlock: View {
    let title: String
    let value: String
    var color: Color = .primary

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.system(size: 10.5, weight: .medium))
                .foregroundStyle(.secondary)
            Text(value)
                .font(.system(size: 13.5, weight: .semibold).monospacedDigit())
                .foregroundStyle(color)
                .lineLimit(1)
                .minimumScaleFactor(0.85)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct GreenSwitchToggleStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button(action: {
            withAnimation(.spring(response: 0.24, dampingFraction: 0.78)) {
                configuration.isOn.toggle()
            }
        }) {
            HStack(spacing: 10) {
                configuration.label
                Spacer(minLength: 8)
                ZStack {
                    Capsule(style: .continuous)
                        .fill(
                            configuration.isOn
                                ? AnyShapeStyle(
                                    LinearGradient(
                                        colors: [
                                            Color(red: 0.18, green: 0.82, blue: 0.45),
                                            Color(red: 0.11, green: 0.69, blue: 0.37),
                                        ],
                                        startPoint: .topLeading,
                                        endPoint: .bottomTrailing
                                    )
                                )
                                : AnyShapeStyle(Color.primary.opacity(0.18))
                        )
                        .overlay(
                            Capsule(style: .continuous)
                                .strokeBorder(
                                    configuration.isOn
                                        ? Color.green.opacity(0.4)
                                        : Color.primary.opacity(0.10),
                                    lineWidth: 1
                                )
                        )
                        .shadow(
                            color: configuration.isOn ? Color.green.opacity(0.45) : .clear,
                            radius: configuration.isOn ? 5 : 0,
                            x: 0,
                            y: 0
                        )
                        .frame(width: 34, height: 19)

                    Circle()
                        .fill(Color.white)
                        .shadow(color: Color.black.opacity(0.22), radius: 1.5, x: 0, y: 1)
                        .frame(width: 15, height: 15)
                        .offset(x: configuration.isOn ? 7.5 : -7.5)
                }
                .animation(.spring(response: 0.24, dampingFraction: 0.78), value: configuration.isOn)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

private struct PopoverContentView: View {
    @ObservedObject var store: PopoverStore

    private var rangeBinding: Binding<String> {
        Binding(
            get: { store.selectedRange },
            set: { next in
                if next != store.selectedRange {
                    store.selectedRange = next
                    store.onRangeChanged?(next)
                }
            }
        )
    }

    private var onlyT3Binding: Binding<Bool> {
        Binding(
            get: { store.onlyWhenT3Front },
            set: { next in
                store.onlyWhenT3Front = next
                store.onToggleOnlyT3?(next)
            }
        )
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            headerSection
            activeTurnCard
            summaryHeaderRow
            kpiGrid
            modelsSection
            Divider()
            footerSection
        }
        .padding(16)
        .frame(width: 424)
    }

    private var headerSection: some View {
        HStack(alignment: .center, spacing: 10) {
            Image(systemName: "bolt.circle.fill")
                .font(.system(size: 22))
                .foregroundStyle(Color.accentColor)

            VStack(alignment: .leading, spacing: 2) {
                Text("T3 Code Token Stats")
                    .font(.system(size: 14, weight: .semibold))
                if let payload = store.payload, !payload.dbExists {
                    Text("statev2.sqlite not found")
                        .font(.system(size: 11))
                        .foregroundStyle(.red)
                        .lineLimit(1)
                } else {
                    Text("Source: statev2.sqlite · Updated \(store.lastUpdatedText)")
                        .font(.system(size: 11).monospacedDigit())
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }

            Spacer()

            Button(action: { store.onRefresh?() }) {
                Image(systemName: "arrow.clockwise")
                    .font(.system(size: 12, weight: .medium))
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
            .help("Refresh now")
        }
    }

    @ViewBuilder
    private var activeTurnCard: some View {
        CardContainer {
            if let live = store.payload?.liveRuns.last {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 6) {
                        HStack(spacing: 4) {
                            Circle()
                                .fill(Color.accentColor)
                                .frame(width: 6, height: 6)
                            Text("Live")
                                .font(.system(size: 10.5, weight: .semibold))
                        }
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(Color.accentColor.opacity(0.16)))
                        .foregroundStyle(Color.accentColor)

                        Text(live.threadTitle)
                            .font(.system(size: 12, weight: .semibold))
                            .lineLimit(1)
                            .truncationMode(.tail)

                        Spacer(minLength: 4)

                        Text(live.model)
                            .font(.system(size: 10.5, weight: .medium).monospacedDigit())
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Capsule().fill(Color.primary.opacity(0.07)))
                            .lineLimit(1)
                            .truncationMode(.middle)
                            .frame(maxWidth: 165, alignment: .trailing)
                    }

                    HStack(spacing: 10) {
                        MiniStatBlock(title: "Elapsed", value: Fmt.sec(live.elapsedSeconds), color: Color.accentColor)
                        MiniStatBlock(title: "Cache Hit", value: Fmt.pct(live.cacheHitRate), color: cacheTone(live.cacheHitRate))
                        if let maxT = live.contextMaxTokens, maxT > 0 {
                            let pct = min(100.0, Double(live.contextUsedTokens) / Double(maxT) * 100.0)
                            MiniStatBlock(title: "Context", value: String(format: "%.1f%%", pct))
                        } else {
                            MiniStatBlock(title: "Output", value: "\(Fmt.compact(live.outputTokens)) tok")
                        }
                    }

                    if let maxT = live.contextMaxTokens, maxT > 0 {
                        Text("Provider: \(live.provider) · Context \(Fmt.compact(live.contextUsedTokens)) / \(Fmt.compact(maxT))")
                            .font(.system(size: 10.5).monospacedDigit())
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    } else {
                        Text("Provider: \(live.provider) · Cached \(Fmt.compact(live.cachedInputTokens)) / \(Fmt.compact(live.inputTokens))")
                            .font(.system(size: 10.5).monospacedDigit())
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
            } else if let latest = store.payload?.latestTurn {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 6) {
                        Text("Latest Turn")
                            .font(.system(size: 10.5, weight: .semibold))
                            .padding(.horizontal, 7)
                            .padding(.vertical, 2)
                            .background(Capsule().fill(Color.primary.opacity(0.08)))
                            .foregroundStyle(.secondary)

                        Text(latest.threadTitle)
                            .font(.system(size: 12, weight: .semibold))
                            .lineLimit(1)
                            .truncationMode(.tail)

                        Spacer(minLength: 4)

                        Text(latest.model)
                            .font(.system(size: 10.5, weight: .medium).monospacedDigit())
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Capsule().fill(Color.primary.opacity(0.07)))
                            .lineLimit(1)
                            .truncationMode(.middle)
                            .frame(maxWidth: 165, alignment: .trailing)
                    }

                    HStack(spacing: 10) {
                        MiniStatBlock(title: "Active Speed", value: Fmt.speed(latest.activeTokPerSec), color: Color.accentColor)
                        MiniStatBlock(title: "E2E Speed", value: Fmt.speed(latest.e2eTokPerSec))
                        MiniStatBlock(title: "Cache Hit", value: Fmt.pct(latest.cacheHitRate), color: cacheTone(latest.cacheHitRate))
                    }

                    Text("Active \(Fmt.sec(latest.activeSeconds)) · Wait \(Fmt.sec(latest.waitSeconds)) · Out \(Fmt.compact(latest.outputTokens)) · Hit \(Fmt.compact(latest.cachedInputTokens))/\(Fmt.compact(latest.inputTokens))")
                        .font(.system(size: 10.5).monospacedDigit())
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)
                }
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    Text("No measured turns yet")
                        .font(.system(size: 12, weight: .semibold))
                    Text("Start a conversation in T3 Code to begin tracking speed & cache hit rate.")
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                }
            }
        }
    }

    private var summaryHeaderRow: some View {
        HStack {
            Text("Summary")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(.secondary)
            Spacer()
            Picker("", selection: rangeBinding) {
                Text("24h").tag("24h")
                Text("7d").tag("7d")
                Text("30d").tag("30d")
                Text("All").tag("all")
            }
            .pickerStyle(.segmented)
            .controlSize(.small)
            .labelsHidden()
            .frame(width: 196)
        }
    }

    private var kpiGrid: some View {
        let s = store.payload?.summary
        let hitRate = s?.weightedCacheHitRate
        let hitFraction = max(0.0, min(1.0, hitRate ?? 0.0))

        return HStack(alignment: .top, spacing: 10) {
            CardContainer {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("Avg Active Speed")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(.secondary)
                        Spacer()
                        Text("Active")
                            .font(.system(size: 9.5, weight: .semibold))
                            .foregroundStyle(Color.accentColor)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1)
                            .background(Capsule().fill(Color.accentColor.opacity(0.14)))
                    }

                    HStack(alignment: .firstTextBaseline, spacing: 4) {
                        Text(Fmt.speedShort(s?.weightedActiveTokPerSec))
                            .font(.system(size: 22, weight: .bold).monospacedDigit())
                            .foregroundStyle(Color.accentColor)
                        Text("tok/s")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(.secondary)
                    }

                    VStack(alignment: .leading, spacing: 2) {
                        Text("Median \(Fmt.speedShort(s?.medianActiveTokPerSec)) · P90 \(Fmt.speedShort(s?.p90ActiveTokPerSec)) tok/s")
                        Text("E2E \(Fmt.speed(s?.weightedE2eTokPerSec))")
                    }
                    .font(.system(size: 10.5).monospacedDigit())
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity)

            CardContainer {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("Cache Hit Rate")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(.secondary)
                        Spacer()
                        Text("\(s?.measuredTurns ?? 0)/\(s?.totalTurns ?? 0) turns")
                            .font(.system(size: 10.5).monospacedDigit())
                            .foregroundStyle(.secondary)
                    }

                    Text(Fmt.pct(hitRate))
                        .font(.system(size: 22, weight: .bold).monospacedDigit())
                        .foregroundStyle(cacheTone(hitRate))

                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Capsule()
                                .fill(Color.primary.opacity(0.12))
                            Capsule()
                                .fill(cacheTone(hitRate))
                                .frame(width: hitRate == nil ? 0 : max(4, geo.size.width * hitFraction))
                        }
                    }
                    .frame(height: 5)

                    Text("Hit \(Fmt.compact(s?.cachedInputTokens ?? 0)) / \(Fmt.compact(s?.totalInputTokens ?? 0))")
                        .font(.system(size: 10.5).monospacedDigit())
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity)
        }
    }

    private var modelsSection: some View {
        let topModels = Array((store.payload?.byModel ?? []).prefix(4))

        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Top 4 Models")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                Text("Active · Cache")
                    .font(.system(size: 10.5))
                    .foregroundStyle(.tertiary)
            }

            CardContainer {
                if topModels.isEmpty {
                    Text("No model stats yet")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .center)
                        .padding(.vertical, 6)
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(topModels.enumerated()), id: \.offset) { idx, m in
                            if idx > 0 {
                                Divider().padding(.vertical, 6)
                            }
                            HStack(spacing: 8) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(m.model)
                                        .font(.system(size: 12, weight: .semibold))
                                        .lineLimit(1)
                                        .truncationMode(.tail)
                                    Text("\(m.provider) · Out \(Fmt.compact(m.totalOutputTokens)) · \(m.measuredTurns)/\(m.totalTurns) turns")
                                        .font(.system(size: 10.5).monospacedDigit())
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)

                                HStack(spacing: 6) {
                                    Text(Fmt.speed(m.weightedActiveTokPerSec))
                                        .font(.system(size: 12, weight: .semibold).monospacedDigit())
                                        .foregroundStyle(Color.accentColor)

                                    Text(Fmt.pct(m.weightedCacheHitRate))
                                        .font(.system(size: 11, weight: .semibold).monospacedDigit())
                                        .foregroundStyle(cacheTone(m.weightedCacheHitRate))
                                        .frame(minWidth: 46, alignment: .center)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(
                                            RoundedRectangle(cornerRadius: 6, style: .continuous)
                                                .fill(cacheTone(m.weightedCacheHitRate).opacity(0.14))
                                        )
                                }
                                .fixedSize(horizontal: true, vertical: false)
                            }
                        }
                    }
                }
            }
        }
    }

    private var footerSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Toggle("Only show capsule when T3 Code is active", isOn: onlyT3Binding)
                .toggleStyle(GreenSwitchToggleStyle())
                .font(.system(size: 11.5))

            HStack(spacing: 8) {
                Button(action: { store.onOpenWebDashboard?() }) {
                    Label("Open Web Dashboard", systemImage: "safari")
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)

                Button(store.hudVisible ? "Hide HUD" : "Show HUD") {
                    store.onToggleHudVisible?()
                }
                .buttonStyle(.bordered)
                .controlSize(.small)

                Spacer()

                Button("Quit") {
                    store.onQuit?()
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
            }
        }
    }
}

// MARK: - Application Delegate

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private let dataDir = StatsReader.resolveDataDir()
    private let statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private let hudPanel = FloatingHudPanel()
    private let popover = NSPopover()
    private let popoverStore = PopoverStore()
    private lazy var hostingController: NSHostingController<PopoverContentView> = {
        let vc = NSHostingController(rootView: PopoverContentView(store: popoverStore))
        vc.sizingOptions = .preferredContentSize
        return vc
    }()

    private var pollTimer: Timer?
    private var lastFingerprint: String = ""
    private var cachedPayload: StatsPayload?

    private var hudVisible: Bool {
        get { UserDefaults.standard.object(forKey: Prefs.hudVisible) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: Prefs.hudVisible) }
    }

    private var onlyWhenT3Front: Bool {
        get { UserDefaults.standard.object(forKey: Prefs.onlyWhenT3Front) as? Bool ?? false }
        set { UserDefaults.standard.set(newValue, forKey: Prefs.onlyWhenT3Front) }
    }

    private var displayMode: HudDisplayMode {
        get {
            if let raw = UserDefaults.standard.string(forKey: Prefs.displayMode),
               let m = HudDisplayMode(rawValue: raw) {
                return m
            }
            return .latestTurn
        }
        set { UserDefaults.standard.set(newValue.rawValue, forKey: Prefs.displayMode) }
    }

    private var showMenuBarText: Bool {
        get { UserDefaults.standard.object(forKey: Prefs.showMenuBarText) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: Prefs.showMenuBarText) }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupStatusItem()
        setupPopover()
        setupHudPanel()
        setupWorkspaceObserver()

        refreshStats(force: true)

        pollTimer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.pollTick()
            }
        }
    }

    private func setupStatusItem() {
        guard let btn = statusItem.button else { return }
        btn.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        btn.title = "⚡ --"
        btn.sendAction(on: [.leftMouseUp, .rightMouseUp])
        btn.target = self
        btn.action = #selector(statusItemClicked(_:))
    }

    private func setupPopover() {
        popover.behavior = .transient
        popover.animates = true
        popover.contentViewController = hostingController

        popoverStore.onlyWhenT3Front = onlyWhenT3Front
        popoverStore.hudVisible = hudVisible

        popoverStore.onRangeChanged = { [weak self] _ in
            self?.refreshStats(force: true)
        }
        popoverStore.onToggleOnlyT3 = { [weak self] enabled in
            self?.onlyWhenT3Front = enabled
            self?.updateHudVisibility()
        }
        popoverStore.onToggleHudVisible = { [weak self] in
            self?.toggleHudVisible()
        }
        popoverStore.onRefresh = { [weak self] in
            self?.refreshStats(force: true)
        }
        popoverStore.onOpenWebDashboard = { [weak self] in
            self?.openWebDashboard()
        }
        popoverStore.onQuit = {
            NSApp.terminate(nil)
        }
    }

    private func setupHudPanel() {
        restoreHudPosition()
        hudPanel.capsuleView.onClick = { [weak self] in
            guard let self else { return }
            self.togglePopover(from: self.hudPanel.capsuleView, edge: .maxY)
        }
        hudPanel.capsuleView.onRightClick = { [weak self] _ in
            guard let self else { return }
            let menu = self.buildContextMenu()
            menu.popUp(positioning: nil, at: NSPoint(x: 8, y: 0), in: self.hudPanel.capsuleView)
        }
        hudPanel.capsuleView.onDragFinished = { origin in
            UserDefaults.standard.set(Double(origin.x), forKey: Prefs.hudOriginX)
            UserDefaults.standard.set(Double(origin.y), forKey: Prefs.hudOriginY)
            UserDefaults.standard.set(true, forKey: Prefs.hasCustomOrigin)
        }
        updateHudVisibility()
    }

    private func setupWorkspaceObserver() {
        NSWorkspace.shared.notificationCenter.addObserver(
            self,
            selector: #selector(activeAppChanged(_:)),
            name: NSWorkspace.didActivateApplicationNotification,
            object: nil
        )
    }

    @objc private func activeAppChanged(_ notification: Notification) {
        updateHudVisibility()
    }

    private func isT3CodeFrontmost() -> Bool {
        guard let app = NSWorkspace.shared.frontmostApplication else { return false }
        let name = (app.localizedName ?? "").lowercased()
        let bundle = (app.bundleIdentifier ?? "").lowercased()
        return name.contains("t3 code") || name.contains("t3code") || bundle.contains("t3code") || bundle.contains("t3.code")
    }

    private func updateHudVisibility() {
        popoverStore.hudVisible = hudVisible
        popoverStore.onlyWhenT3Front = onlyWhenT3Front
        let shouldShow = hudVisible && (!onlyWhenT3Front || isT3CodeFrontmost())
        if shouldShow {
            hudPanel.orderFrontRegardless()
        } else {
            hudPanel.orderOut(nil)
        }
    }

    private func restoreHudPosition() {
        if UserDefaults.standard.bool(forKey: Prefs.hasCustomOrigin) {
            let x = UserDefaults.standard.double(forKey: Prefs.hudOriginX)
            let y = UserDefaults.standard.double(forKey: Prefs.hudOriginY)
            hudPanel.setFrameOrigin(clampOriginToScreens(NSPoint(x: x, y: y), size: hudPanel.frame.size))
        } else {
            resetHudPosition()
        }
    }

    @objc private func resetHudPosition() {
        UserDefaults.standard.set(false, forKey: Prefs.hasCustomOrigin)
        let screen = NSScreen.main ?? NSScreen.screens.first
        let vis = screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1200, height: 800)
        let size = hudPanel.frame.size
        let origin = NSPoint(x: vis.maxX - size.width - 28, y: vis.minY + 34)
        hudPanel.setFrameOrigin(origin)
    }

    private func clampOriginToScreens(_ origin: NSPoint, size: NSSize) -> NSPoint {
        let targetCenter = NSPoint(x: origin.x + size.width / 2, y: origin.y + size.height / 2)
        let screen = NSScreen.screens.first { $0.frame.contains(targetCenter) } ?? NSScreen.main ?? NSScreen.screens.first
        guard let vis = screen?.visibleFrame else { return origin }
        let x = min(max(origin.x, vis.minX + 6), vis.maxX - size.width - 6)
        let y = min(max(origin.y, vis.minY + 6), vis.maxY - size.height - 6)
        return NSPoint(x: x, y: y)
    }

    private var selectedTitle = ""
    private var requestedAccessibility = false

    private func frontThreadTitle() -> String {
        guard isT3CodeFrontmost(), let app = NSWorkspace.shared.frontmostApplication else { return selectedTitle }
        if !AXIsProcessTrusted() {
            if !requestedAccessibility {
                requestedAccessibility = true
                let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
                _ = AXIsProcessTrustedWithOptions([key: true] as CFDictionary)
            }
            return ""
        }
        var window: CFTypeRef?
        var title: CFTypeRef?
        let application = AXUIElementCreateApplication(app.processIdentifier)
        guard AXUIElementCopyAttributeValue(application, kAXFocusedWindowAttribute as CFString, &window) == .success,
              let window, CFGetTypeID(window) == AXUIElementGetTypeID(),
              AXUIElementCopyAttributeValue(window as! AXUIElement, kAXTitleAttribute as CFString, &title) == .success
        else { return "" }
        return title as? String ?? ""
    }

    private func pollTick() {
        let fp = StatsReader.getDbFingerprint(dataDir: dataDir)
        let hasLive = !(cachedPayload?.liveRuns.isEmpty ?? true)
        if fp != lastFingerprint || hasLive || frontThreadTitle() != selectedTitle {
            refreshStats(force: true)
        }
    }

    private func syncStore(with payload: StatsPayload) {
        popoverStore.payload = payload
        popoverStore.onlyWhenT3Front = onlyWhenT3Front
        popoverStore.hudVisible = hudVisible
        popoverStore.lastUpdatedText = DateFormatter.localizedString(
            from: Date(),
            dateStyle: .none,
            timeStyle: .medium
        )
    }

    private func refreshStats(force: Bool) {
        let fp = StatsReader.getDbFingerprint(dataDir: dataDir)
        if !force && fp == lastFingerprint && cachedPayload != nil {
            return
        }
        lastFingerprint = fp

        let queryRange = popoverStore.selectedRange
        selectedTitle = frontThreadTitle()
        let payload = StatsReader.loadStats(dataDir: dataDir, range: queryRange, windowTitle: selectedTitle)
        cachedPayload = payload

        // Compute capsule attributed text & status color
        let capsuleAttr: NSAttributedString
        let dotColor: NSColor
        let tooltip: String

        if !payload.dbExists {
            capsuleAttr = CapsuleTextBuilder.plain("T3 DB not found")
            dotColor = .systemGray
            tooltip = "Not found: \(payload.dbPath)"
        } else if displayMode == .latestTurn, let live = payload.liveRuns.last {
            dotColor = .systemBlue
            let ctxPct: Double? = (live.contextMaxTokens ?? 0) > 0
                ? min(100.0, Double(live.contextUsedTokens) / Double(live.contextMaxTokens!) * 100.0)
                : nil
            capsuleAttr = CapsuleTextBuilder.speedAndCache(
                prefix: live.liveActiveTokPerSec == nil && payload.latestTurn?.isSpeedMeasured == true ? "Last" : "Live",
                speed: live.liveActiveTokPerSec ?? payload.latestTurn?.activeTokPerSec,
                cacheRate: live.cacheHitRate,
                ctxPct: ctxPct
            )
            tooltip = "\(live.threadTitle) (\(live.provider)/\(live.model))"
        } else {
            dotColor = .systemGreen
            switch displayMode {
            case .latestTurn:
                if let t = payload.latestTurn {
                    capsuleAttr = CapsuleTextBuilder.speedAndCache(
                        prefix: "Last", speed: t.activeTokPerSec,
                        cacheRate: t.cacheHitRate, ctxPct: payload.recentTurns.first.flatMap { turn in
                            guard let max = turn.maxTokens, max > 0 else { return nil }
                            return min(100, 100 * Double(turn.usedTokens) / Double(max))
                        }
                    )
                    tooltip = "Latest turn: \(t.threadTitle) (\(t.model))\nE2E: \(Fmt.speed(t.e2eTokPerSec)) | Active \(Fmt.sec(t.activeSeconds))"
                } else {
                    capsuleAttr = CapsuleTextBuilder.plain("⚡ —  ·  Cache —")
                    tooltip = "No measured turns yet"
                }
            case .activeThread:
                if let th = payload.activeThread {
                    capsuleAttr = CapsuleTextBuilder.speedAndCache(
                        prefix: "Thread",
                        speed: th.weightedActiveTokPerSec,
                        cacheRate: th.weightedCacheHitRate
                    )
                    tooltip = "Active thread: \(th.threadTitle) (\(th.measuredTurns)/\(th.totalTurns) turns)"
                } else {
                    capsuleAttr = CapsuleTextBuilder.plain("⚡ —  ·  Cache —")
                    tooltip = "No active thread stats yet"
                }
            case .summary24h:
                let s24 = (queryRange == "24h") ? payload.summary : StatsReader.loadStats(dataDir: dataDir, range: "24h").summary
                capsuleAttr = CapsuleTextBuilder.speedAndCache(
                    prefix: "24h",
                    speed: s24.weightedActiveTokPerSec,
                    cacheRate: s24.weightedCacheHitRate
                )
                tooltip = "Last 24h weighted stats (\(s24.measuredTurns)/\(s24.totalTurns) turns)"
            case .summaryAll:
                let sAll = (queryRange == "all") ? payload.summary : StatsReader.loadStats(dataDir: dataDir, range: "all").summary
                capsuleAttr = CapsuleTextBuilder.speedAndCache(
                    prefix: "All",
                    speed: sAll.weightedActiveTokPerSec,
                    cacheRate: sAll.weightedCacheHitRate
                )
                tooltip = "All-time weighted stats (\(sAll.measuredTurns)/\(sAll.totalTurns) turns)"
            }
        }

        let targetSize = hudPanel.capsuleView.update(
            attributedText: capsuleAttr,
            dotColor: dotColor,
            tooltip: tooltip
        )
        if abs(hudPanel.frame.width - targetSize.width) > 1.0 || abs(hudPanel.frame.height - targetSize.height) > 1.0 {
            let newOrigin = clampOriginToScreens(hudPanel.frame.origin, size: targetSize)
            hudPanel.setFrame(NSRect(origin: newOrigin, size: targetSize), display: true)
        }

        // Update Menu Bar Item
        if let btn = statusItem.button {
            if !showMenuBarText {
                btn.title = "⚡"
            } else {
                btn.title = capsuleAttr.string
            }
            btn.toolTip = tooltip
        }

        syncStore(with: payload)
    }

    private func togglePopover(from anchorView: NSView, edge: NSRectEdge) {
        if popover.isShown {
            popover.performClose(nil)
            return
        }
        if let payload = cachedPayload {
            syncStore(with: payload)
        } else {
            refreshStats(force: true)
        }
        popover.show(relativeTo: anchorView.bounds, of: anchorView, preferredEdge: edge)
    }

    @objc private func statusItemClicked(_ sender: Any?) {
        guard let btn = statusItem.button else { return }
        let event = NSApp.currentEvent
        if event?.type == .rightMouseUp || (event?.modifierFlags.contains(.control) ?? false) {
            let menu = buildContextMenu()
            menu.popUp(positioning: nil, at: NSPoint(x: 0, y: btn.bounds.height + 4), in: btn)
        } else {
            togglePopover(from: btn, edge: .minY)
        }
    }

    private func buildContextMenu() -> NSMenu {
        let menu = NSMenu()

        let toggleHudItem = NSMenuItem(
            title: hudVisible ? "Hide Floating Capsule" : "Show Floating Capsule",
            action: #selector(toggleHudVisible),
            keyEquivalent: ""
        )
        toggleHudItem.target = self
        menu.addItem(toggleHudItem)

        let onlyT3Item = NSMenuItem(
            title: "Only Show When T3 Code Is Active",
            action: #selector(toggleOnlyWhenT3Front),
            keyEquivalent: ""
        )
        onlyT3Item.state = onlyWhenT3Front ? .on : .off
        onlyT3Item.target = self
        menu.addItem(onlyT3Item)

        let modeMenu = NSMenu()
        for mode in HudDisplayMode.allCases {
            let item = NSMenuItem(title: mode.title, action: #selector(selectDisplayMode(_:)), keyEquivalent: "")
            item.representedObject = mode.rawValue
            item.state = (mode == displayMode) ? .on : .off
            item.target = self
            modeMenu.addItem(item)
        }
        let modeParent = NSMenuItem(title: "Capsule Display Mode", action: nil, keyEquivalent: "")
        modeParent.submenu = modeMenu
        menu.addItem(modeParent)
        let fonts = NSMenu()
        for size in CapsuleTextBuilder.sizes {
            let item = fonts.addItem(withTitle: String(size), action: #selector(selectFontSize(_:)), keyEquivalent: "")
            item.tag = size
            item.target = self
            item.state = CGFloat(size) == CapsuleTextBuilder.size ? .on : .off
        }
        let fontMenu = NSMenuItem(title: "Capsule Font Size", action: nil, keyEquivalent: "")
        fontMenu.submenu = fonts
        menu.addItem(fontMenu)

        let menuBarTextItem = NSMenuItem(
            title: "Show Metrics in Menu Bar",
            action: #selector(toggleMenuBarText),
            keyEquivalent: ""
        )
        menuBarTextItem.state = showMenuBarText ? .on : .off
        menuBarTextItem.target = self
        menu.addItem(menuBarTextItem)

        menu.addItem(.separator())

        let resetPosItem = NSMenuItem(title: "Reset Capsule Position", action: #selector(resetHudPosition), keyEquivalent: "")
        resetPosItem.target = self
        menu.addItem(resetPosItem)

        let refreshItem = NSMenuItem(title: "Refresh Now", action: #selector(manualRefresh), keyEquivalent: "r")
        refreshItem.target = self
        menu.addItem(refreshItem)

        let webItem = NSMenuItem(title: "Open Web Dashboard", action: #selector(openWebDashboard), keyEquivalent: "")
        webItem.target = self
        menu.addItem(webItem)

        menu.addItem(.separator())

        let quitItem = NSMenuItem(title: "Quit T3 Token HUD", action: #selector(quitApp), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)

        return menu
    }

    @objc private func toggleHudVisible() {
        hudVisible = !hudVisible
        updateHudVisibility()
    }

    @objc private func toggleOnlyWhenT3Front() {
        onlyWhenT3Front = !onlyWhenT3Front
        updateHudVisibility()
    }

    @objc private func selectFontSize(_ sender: NSMenuItem) {
        UserDefaults.standard.set(sender.tag, forKey: "t3hud.capsuleFontSize")
        refreshStats(force: true)
    }

    @objc private func selectDisplayMode(_ sender: NSMenuItem) {
        if let raw = sender.representedObject as? String, let mode = HudDisplayMode(rawValue: raw) {
            displayMode = mode
            refreshStats(force: true)
        }
    }

    @objc private func toggleMenuBarText() {
        showMenuBarText = !showMenuBarText
        refreshStats(force: true)
    }

    @objc private func manualRefresh() {
        refreshStats(force: true)
    }

    @objc private func openWebDashboard() {
        let healthUrl = URL(string: "http://127.0.0.1:4318/api/health")!
        let dashboardUrl = URL(string: "http://127.0.0.1:4318")!

        var candidateScripts: [String] = []
        if let envRepo = ProcessInfo.processInfo.environment["T3_TOKEN_STATS_DIR"], !envRepo.isEmpty {
            candidateScripts.append((envRepo as NSString).appendingPathComponent("src/server.mjs"))
        }
        if let plistRoot = Bundle.main.infoDictionary?["T3TokenStatsRepoRoot"] as? String, !plistRoot.isEmpty {
            candidateScripts.append((plistRoot as NSString).appendingPathComponent("src/server.mjs"))
        }
        let bundleDir = (Bundle.main.bundlePath as NSString).deletingLastPathComponent
        let repoFromDist = (bundleDir as NSString).deletingLastPathComponent
        candidateScripts.append((repoFromDist as NSString).appendingPathComponent("src/server.mjs"))
        candidateScripts.append((NSHomeDirectory() as NSString).appendingPathComponent(".t3code-token-stats/src/server.mjs"))
        candidateScripts.append((NSHomeDirectory() as NSString).appendingPathComponent("Projects/t3code-token-stats/src/server.mjs"))

        let fnmDefaultNode = (NSHomeDirectory() as NSString).appendingPathComponent(".local/share/fnm/aliases/default/bin/node")
        let nodePaths = ["/opt/homebrew/bin/node", "/usr/local/bin/node", fnmDefaultNode]

        var req = URLRequest(url: healthUrl)
        req.timeoutInterval = 0.8

        URLSession.shared.dataTask(with: req) { _, response, error in
            let isUp = (error == nil) && ((response as? HTTPURLResponse)?.statusCode == 200)
            if isUp {
                DispatchQueue.main.async {
                    NSWorkspace.shared.open(dashboardUrl)
                }
                return
            }

            if let serverScript = candidateScripts.first(where: { FileManager.default.fileExists(atPath: $0) }) {
                let proc = Process()
                if let nodeBin = nodePaths.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) {
                    proc.executableURL = URL(fileURLWithPath: nodeBin)
                    proc.arguments = [serverScript]
                } else {
                    proc.executableURL = URL(fileURLWithPath: "/usr/bin/env")
                    proc.arguments = ["node", serverScript]
                }
                proc.standardOutput = FileHandle.nullDevice
                proc.standardError = FileHandle.nullDevice
                try? proc.run()
            }

            DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) {
                NSWorkspace.shared.open(dashboardUrl)
            }
        }.resume()
    }

    @objc private func quitApp() {
        NSApp.terminate(nil)
    }
}

// MARK: - Entry Point

func runEntryPoint() {
    let args = CommandLine.arguments
    if args.contains("--dump-json") {
        var dataDir: String? = nil
        var windowTitle: String?
        var range = "all"
        var i = 1
        while i < args.count {
            if args[i] == "--data-dir", i + 1 < args.count {
                dataDir = args[i + 1]
                i += 2
            } else if args[i] == "--window-title", i + 1 < args.count {
                windowTitle = args[i + 1]
                i += 2
            } else if args[i] == "--range", i + 1 < args.count {
                range = args[i + 1]
                i += 2
            } else {
                i += 1
            }
        }
        let payload = StatsReader.loadStats(dataDir: dataDir, range: range, windowTitle: windowTitle)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        if let data = try? encoder.encode(payload), let str = String(data: data, encoding: .utf8) {
            print(str)
        }
        exit(0)
    }

    MainActor.assumeIsolated {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let delegate = AppDelegate()
        app.delegate = delegate
        app.run()
    }
}

runEntryPoint()
