import { useCallback, useEffect, useMemo, useState } from "react";
import { buildDailyWorkReview, type DailyWorkReviewDay, type DailyWorkReviewEntry } from "../dailyWorkReview";
import type { MonitorSessionRow } from "../monitorSession";
import {
  readWorkReviewPagePreferences,
  writeWorkReviewPagePreferences,
  type WorkReviewRangeDays,
} from "../projectViewPreferences";
import type { SessionHistorySummary } from "../../shared/historyTypes";
import type { ProjectDailyGitActivity } from "../../shared/gitContextTypes";
import type { TokenTrendPoint } from "../../shared/analyticsTypes";
import type { ModelPricing, UsageOverview } from "../../shared/usageTypes";
import { buildWorkReviewMarkdown } from "../../shared/workReviewExport";
import {
  UNKNOWN_PROJECT_PATH,
  isUnknownProjectPath,
  projectDisplayName,
} from "../../shared/projectAttribution";
import { useI18n } from "../i18n";

type WorkReviewPageProps = {
  linked?: boolean;
  sessions: MonitorSessionRow[];
  historySessions?: SessionHistorySummary[];
  usageOverview?: UsageOverview | null;
  tokenTrendPoints?: TokenTrendPoint[];
  pricing?: ModelPricing[];
  homeDir?: string;
  now?: number;
  onFocusSession?: (sessionId: string) => void;
};

const WORK_REVIEW_CLOCK_INTERVAL_MS = 1_000;
const DEFAULT_VISIBLE_REVIEW_ITEMS_PER_PROJECT = 3;
const WORK_REVIEW_RANGE_DAYS: readonly WorkReviewRangeDays[] = [7, 14, 30];

type ReviewProjectGroup = {
  key: string;
  name: string;
  path?: string;
  items: DailyWorkReviewEntry[];
};

export function shouldUseWorkReviewLiveClock(
  sessions: MonitorSessionRow[],
  historySessions: SessionHistorySummary[] = [],
): boolean {
  void historySessions;
  return sessions.some((session) => {
    return (
      session.status === "running" ||
      session.status === "waiting" ||
      session.status === "offline" ||
      session.pendingCount > 0 ||
      typeof session.latestRunningStartedAt === "number"
    );
  });
}

function useWorkReviewNow(
  explicitNow: number | undefined,
  liveClockEnabled: boolean,
): number {
  const [liveNow, setLiveNow] = useState(() => explicitNow ?? Date.now());

  useEffect(() => {
    if (explicitNow !== undefined) {
      setLiveNow(explicitNow);
      return;
    }
    if (!liveClockEnabled) {
      return;
    }
    setLiveNow(Date.now());
    const intervalId = window.setInterval(() => {
      setLiveNow(Date.now());
    }, WORK_REVIEW_CLOCK_INTERVAL_MS);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [explicitNow, liveClockEnabled]);

  return explicitNow ?? liveNow;
}

function sourceLabel(entry: DailyWorkReviewEntry, t: (key: string) => string): string {
  return entry.source === "managed"
    ? t("workReview.source.managed")
    : t("workReview.source.observed");
}

function agentLabel(agent: string): string {
  if (!agent.trim()) return "Agent";
  return agent.charAt(0).toUpperCase() + agent.slice(1);
}

function groupReviewEntriesByProject(
  items: DailyWorkReviewEntry[],
  unknownProjectLabel: string,
): ReviewProjectGroup[] {
  const groups: ReviewProjectGroup[] = [];
  const indexByKey = new Map<string, number>();

  for (const item of items) {
    const projectPath = item.projectPath?.trim() || UNKNOWN_PROJECT_PATH;
    const key = isUnknownProjectPath(projectPath) ? UNKNOWN_PROJECT_PATH : projectPath;
    const existingIndex = indexByKey.get(key);
    if (existingIndex !== undefined) {
      groups[existingIndex].items.push(item);
      continue;
    }

    indexByKey.set(key, groups.length);
    groups.push({
      key,
      name: isUnknownProjectPath(projectPath)
        ? unknownProjectLabel
        : item.projectName?.trim() || projectDisplayName(projectPath),
      ...(isUnknownProjectPath(projectPath) ? {} : { path: projectPath }),
      items: [item],
    });
  }

  return groups;
}

function toggleSetValue(current: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(current);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  return next;
}

function projectContentId(prefix: string, key: string): string {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  }
  return `${prefix}-${hash.toString(36)}`;
}

function isPriorityReviewEntry(entry: DailyWorkReviewEntry): boolean {
  return entry.status === "running" || entry.status === "waiting" || entry.status === "offline";
}

function visibleReviewItemsForProject(
  items: DailyWorkReviewEntry[],
  expanded: boolean,
): DailyWorkReviewEntry[] {
  if (expanded || items.length <= DEFAULT_VISIBLE_REVIEW_ITEMS_PER_PROJECT) {
    return items;
  }

  const visibleIds = new Set<string>();
  const visibleItems: DailyWorkReviewEntry[] = [];
  const addVisibleItem = (entry: DailyWorkReviewEntry) => {
    if (visibleIds.has(entry.id)) return;
    visibleIds.add(entry.id);
    visibleItems.push(entry);
  };

  items.slice(0, DEFAULT_VISIBLE_REVIEW_ITEMS_PER_PROJECT).forEach(addVisibleItem);
  items.filter(isPriorityReviewEntry).forEach(addVisibleItem);
  return visibleItems;
}

function EntryList({
  items,
  emptyLabel,
  gitByProject,
  onFocusSession,
}: {
  items: DailyWorkReviewEntry[];
  emptyLabel: string;
  gitByProject?: ReadonlyMap<string, ProjectDailyGitActivity>;
  onFocusSession?: (sessionId: string) => void;
}) {
  const { t, locale } = useI18n();
  const zh = locale.startsWith("zh");
  const [collapsedProjectKeys, setCollapsedProjectKeys] = useState<Set<string>>(() => new Set());
  const [expandedProjectItemKeys, setExpandedProjectItemKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const groups = useMemo(
    () => groupReviewEntriesByProject(items, t("tokenStats.unknownProject")),
    [items, t],
  );

  const toggleProjectCollapsed = useCallback((projectKey: string) => {
    setCollapsedProjectKeys((current) => toggleSetValue(current, projectKey));
  }, []);

  const toggleProjectItemsExpanded = useCallback((projectKey: string) => {
    setExpandedProjectItemKeys((current) => toggleSetValue(current, projectKey));
  }, []);

  if (items.length === 0) {
    return <p className="work-review__empty-line">{emptyLabel}</p>;
  }
  return (
    <div className="work-review__project-groups">
      {groups.map((group) => {
        const projectCollapsed = collapsedProjectKeys.has(group.key);
        const itemsExpanded = expandedProjectItemKeys.has(group.key);
        const visibleItems = visibleReviewItemsForProject(group.items, itemsExpanded);
        const hiddenItemCount = group.items.length - visibleItems.length;
        const contentId = projectContentId("work-review-project", group.key);
        const gitStat = group.path ? gitByProject?.get(group.path.replace(/\/+$/, "")) : undefined;

        return (
          <section
            key={group.key}
            className={`work-review__project-group${
              projectCollapsed ? " work-review__project-group--collapsed" : ""
            }`}
            aria-label={group.name}
          >
            <div className="work-review__project-heading" title={group.path}>
              <button
                type="button"
                className="work-review__project-toggle"
                aria-expanded={!projectCollapsed}
                aria-controls={contentId}
                aria-label={`${projectCollapsed ? t("projectGroup.expand") : t("projectGroup.collapse")} · ${group.name}`}
                title={projectCollapsed ? t("projectGroup.expand") : t("projectGroup.collapse")}
                onClick={() => toggleProjectCollapsed(group.key)}
              >
                <span className="work-review__chevron" aria-hidden="true" />
                <span className="work-review__project-marker" aria-hidden="true" />
                <span className="work-review__project-name">{group.name}</span>
                <strong>{group.items.length}</strong>
              </button>
              {gitStat ? (
                <span
                  className="work-review__git-pill"
                  title={gitStat.latestSubjects.join("\n")}
                >
                  {zh
                    ? `${gitStat.commitCount} 次提交 · ${gitStat.filesChanged} 文件 · +${gitStat.insertions}/-${gitStat.deletions}`
                    : `${gitStat.commitCount} commit${gitStat.commitCount === 1 ? "" : "s"} · ${gitStat.filesChanged} files · +${gitStat.insertions}/-${gitStat.deletions}`}
                </span>
              ) : null}
            </div>
            {!projectCollapsed ? (
              <div id={contentId} className="work-review__project-items">
                <ul className="work-review__item-list">
                  {visibleItems.map((entry) => (
                    <li key={entry.id} className="work-review__item">
                      <div className="work-review__item-main">
                        <div className="work-review__item-head">
                          <span className="work-review__item-title">{entry.title}</span>
                          <span className={`state state-${entry.status}`}>{t(`session.state.${entry.status}`)}</span>
                        </div>
                        {entry.detail ? (
                          <span className="work-review__item-detail">{entry.detail}</span>
                        ) : null}
                      </div>
                      <div className="work-review__item-meta">
                        <span>{agentLabel(entry.agent)}</span>
                        <span>{sourceLabel(entry, t)}</span>
                        {entry.availability === "history" ? (
                          <span>{t("workReview.availability.history")}</span>
                        ) : null}
                        {entry.latestRunningDurationLabel && entry.latestRunningDurationLabel !== entry.sessionDurationLabel ? (
                          <span>{t("workReview.duration.latestRunning", { duration: entry.latestRunningDurationLabel })}</span>
                        ) : null}
                        {entry.sessionDurationLabel ? (
                          <span title={entry.latestRunningDurationLabel === entry.sessionDurationLabel
                            ? t("workReview.duration.latestRunning", { duration: entry.latestRunningDurationLabel }) : undefined}>
                            {t("workReview.duration.session", { duration: entry.sessionDurationLabel })}
                          </span>
                        ) : null}
                        {onFocusSession && entry.availability === "current" ? (
                          <button
                            type="button"
                            className="work-review__link-button"
                            onClick={() => onFocusSession(entry.sessionId)}
                          >
                            {t("workReview.openSession")}
                          </button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
                {hiddenItemCount > 0 || itemsExpanded ? (
                  <button
                    type="button"
                    className="work-review__project-more"
                    aria-expanded={itemsExpanded}
                    onClick={() => toggleProjectItemsExpanded(group.key)}
                  >
                    {itemsExpanded
                      ? t("projectGroup.showLess")
                      : t("projectGroup.showMore", { count: hiddenItemCount })}
                  </button>
                ) : null}
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

function DayButton({
  day,
  active,
  onClick,
}: {
  day: DailyWorkReviewDay;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={`work-review__day ${active ? "work-review__day--active" : ""}`}
      onClick={onClick}
    >
      <span className="work-review__day-kicker">{day.relativeLabel}</span>
      <span className="work-review__day-date">{day.dateLabel}</span>
      <span className="work-review__day-meta">
        {day.sessionCount} · {day.agents.map(agentLabel).join(" / ")}
      </span>
    </button>
  );
}

function buildWorkReviewCoverageParts({
  rangeDays,
  hasHistoricalUsage,
  hasLiveUsage,
  selected,
  t,
}: {
  rangeDays: WorkReviewRangeDays;
  hasHistoricalUsage: boolean;
  hasLiveUsage: boolean;
  selected: DailyWorkReviewDay;
  t: (key: string, params?: Record<string, string | number | boolean | undefined>) => string;
}): string[] {
  const tokenCoverage =
    hasHistoricalUsage && hasLiveUsage
      ? t("workReview.coverage.tokenMixed")
      : hasHistoricalUsage
        ? t("workReview.coverage.tokenHistory")
        : hasLiveUsage
          ? t("workReview.coverage.tokenLive")
          : t("workReview.coverage.tokenNone");
  const costCoverage = selected.reportedCost !== undefined
    ? t("workReview.coverage.costReported")
    : selected.estimatedCost !== undefined
      ? t("workReview.coverage.costEstimated")
      : t("workReview.coverage.costNone");

  return [
    t("workReview.coverage.range", { days: rangeDays }),
    tokenCoverage,
    costCoverage,
  ];
}

export function WorkReviewPage({
  linked,
  sessions,
  historySessions = [],
  usageOverview,
  tokenTrendPoints,
  pricing,
  homeDir,
  now,
  onFocusSession,
}: WorkReviewPageProps) {
  const { t, locale } = useI18n();
  const zh = locale.startsWith("zh");
  const liveClockEnabled = shouldUseWorkReviewLiveClock(sessions, historySessions);
  const reviewNow = useWorkReviewNow(now, liveClockEnabled);
  const [rangeDays, setRangeDays] = useState<WorkReviewRangeDays>(
    () => readWorkReviewPagePreferences().rangeDays,
  );
  const [gitActivity, setGitActivity] = useState<ProjectDailyGitActivity[]>([]);
  const [redactExport, setRedactExport] = useState(true);
  const [copiedMode, setCopiedMode] = useState<"day" | "range" | null>(null);
  const reviewSources = useMemo(() => [...historySessions, ...sessions], [historySessions, sessions]);
  useEffect(() => {
    writeWorkReviewPagePreferences({ rangeDays });
  }, [rangeDays]);
  const days = useMemo(
    () => buildDailyWorkReview(reviewSources, {
      locale,
      now: reviewNow,
      usageOverview,
      tokenTrendPoints,
      pricing,
      maxDays: rangeDays,
      rangeDays,
    }),
    [reviewSources, locale, reviewNow, usageOverview, tokenTrendPoints, pricing, rangeDays],
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(days[0]?.key ?? null);
  const selected = days.find((day) => day.key === selectedKey) ?? days[0] ?? null;
  const projectPathsKey = useMemo(() => {
    if (linked) return "";
    const paths = new Set<string>();
    for (const day of days) {
      for (const entry of day.entries) {
        const clean = entry.projectPath?.trim().replace(/\/+$/, "");
        if (clean && !isUnknownProjectPath(clean)) paths.add(clean);
      }
    }
    return [...paths].sort().join("\n");
  }, [days, linked]);
  useEffect(() => {
    const fetcher = typeof window !== "undefined" ? window.codepal?.getProjectDailyGitActivity : undefined;
    if (!fetcher || !projectPathsKey) {
      setGitActivity([]);
      return;
    }
    let active = true;
    const endMs = Date.now();
    const startMs = endMs - rangeDays * 24 * 60 * 60_000;
    void fetcher(projectPathsKey.split("\n"), startMs, endMs)
      .then((rows) => { if (active) setGitActivity(rows); })
      .catch(() => { if (active) setGitActivity([]); });
    return () => { active = false; };
  }, [projectPathsKey, rangeDays]);

  const selectedDayGitByProject = useMemo(() => {
    const map = new Map<string, ProjectDailyGitActivity>();
    if (!selected) return map;
    for (const row of gitActivity) {
      if (row.dayKey === selected.key) {
        map.set(row.projectPath.replace(/\/+$/, ""), row);
      }
    }
    return map;
  }, [gitActivity, selected]);

  async function copyExport(mode: "day" | "range") {
    if (!selected || !window.codepal?.writeClipboardText) return;
    const markdown = buildWorkReviewMarkdown({
      days: mode === "day" ? [selected] : days,
      mode,
      gitActivity,
      redactSensitive: redactExport,
      homeDir,
      locale,
    });
    await window.codepal.writeClipboardText(markdown);
    setCopiedMode(mode);
    window.setTimeout(() => setCopiedMode(null), 1500);
  }
  const hasHistoricalUsage = (tokenTrendPoints?.length ?? 0) > 0;
  const hasLiveUsage = (usageOverview?.sessions.length ?? 0) > 0;

  if (days.length === 0 || !selected) {
    return (
      <section className="work-review" aria-label={t("workReview.title")}>
        <header className="work-review__header">
          <div>
            <h2>{t("workReview.title")}</h2>
          </div>
        </header>
        <div className="work-review__empty">{t("workReview.empty")}</div>
      </section>
    );
  }

  return (
    <section className="work-review" aria-label={t("workReview.title")}>
      <header className="work-review__header">
        <div>
          <h2>{t("workReview.title")}</h2>
        </div>
        <div className="work-review__range" aria-label={t("workReview.range.label")}>
          {WORK_REVIEW_RANGE_DAYS.map((daysOption) => (
            <button
              key={daysOption}
              type="button"
              className={`work-review__range-btn ${
                rangeDays === daysOption ? "work-review__range-btn--active" : ""
              }`}
              aria-pressed={rangeDays === daysOption}
              onClick={() => setRangeDays(daysOption)}
            >
              {t("workReview.range.days", { days: daysOption })}
            </button>
          ))}
        </div>
      </header>

      <div className={`work-review__layout${days.length === 1 ? " work-review__layout--single-day" : ""}`}>
        {days.length > 1 && <aside className="work-review__rail" aria-label={t("workReview.dayList")}>
          {days.map((day) => (
            <DayButton
              key={day.key}
              day={day}
              active={day.key === selected.key}
              onClick={() => setSelectedKey(day.key)}
            />
          ))}
        </aside>}

        <div className="work-review__detail">
          <header className="work-review__detail-head">
            <div>
              <span className="work-review__detail-kicker">{selected.relativeLabel}</span>
              <h3>{selected.dateLabel} {selected.weekdayLabel}</h3>
            </div>
            <div className="work-review__sources" aria-label={t("workReview.sources")}>
              <span className="work-review__sources-label">{t("workReview.sources")}</span>
              <span className="work-review__source-pill">
                <span>{t("workReview.source.managed")}</span>
                <strong>{selected.managedCount}</strong>
              </span>
              <span className="work-review__source-pill">
                <span>{t("workReview.source.observed")}</span>
                <strong>{selected.observedCount}</strong>
              </span>
            </div>
          </header>

          {linked && <small>{zh ? "仅展示关联会话，复用的会话可能包含其他事项。已排除项目级 Git 与用量汇总。" :
          "Linked sessions may include other work. Project Git and usage totals are excluded."}</small>}
        <div className="work-review__digest">
            <div className="work-review__digest-head">
              <div className="work-review__digest-title">{t("workReview.todaySummary")}</div>
              <div className="work-review__export-bar">
                <label className="work-review__redact-toggle">
                  <input
                    type="checkbox"
                    checked={redactExport}
                    onChange={(event) => setRedactExport(event.target.checked)}
                  />
                  <span>{zh ? "脱敏" : "Redact"}</span>
                </label>
                <button
                  type="button"
                  className="work-review__export-btn"
                  onClick={() => void copyExport("day")}
                >
                  {copiedMode === "day"
                    ? (zh ? "已复制日报" : "Standup copied")
                    : (zh ? "复制日报" : "Copy standup")}
                </button>
                <button
                  type="button"
                  className="work-review__export-btn"
                  onClick={() => void copyExport("range")}
                >
                  {copiedMode === "range"
                    ? (zh ? "已复制汇总" : "Summary copied")
                    : (zh ? "复制周期汇总" : "Copy range summary")}
                </button>
              </div>
            </div>
            <p>{selected.summaryText}</p>
            <div className="work-review__coverage" aria-label={t("workReview.coverage.label")}>
              <span className="work-review__coverage-label">{t("workReview.coverage.label")}</span>
              {buildWorkReviewCoverageParts({
                rangeDays,
                hasHistoricalUsage,
                hasLiveUsage,
                selected,
                t,
              }).map((part) => (
                <span key={part} className="work-review__coverage-pill">{part}</span>
              ))}
            </div>
          </div>

          <section className="work-review__summary-block work-review__summary-block--done">
            <div className="work-review__summary-head">
              <span>{t("workReview.items")}</span>
              <strong>{selected.entries.length}</strong>
            </div>
            <EntryList
              items={selected.entries}
              emptyLabel={t("workReview.emptyItems")}
              gitByProject={selectedDayGitByProject}
              onFocusSession={onFocusSession}
            />
          </section>
        </div>
      </div>
    </section>
  );
}
