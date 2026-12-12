import { useEffect, useLayoutEffect, useRef, useState, type WheelEvent } from "react";
import type { TimelineItem } from "../monitorSession";
import type { ActivityItem } from "../../shared/sessionTypes";
import { appendUniqueHistoryItems, mergeHistoryStatusState, shouldPrefetchHistoryPage, shouldStartInitialHistoryLoad } from "./sessionTimeline";

const HISTORY_INITIAL_PAGE_LIMIT = 100;
const HISTORY_INCREMENTAL_PAGE_LIMIT = 60;
const HISTORY_SCROLL_BOTTOM_THRESHOLD_PX = 32;

type ScrollAnchor = {
  id: string;
  offsetTop: number;
  scrollTop: number;
  scrollHeight: number;
};

function captureScrollAnchor(container: HTMLDivElement): ScrollAnchor | null {
  const containerRect = container.getBoundingClientRect();
  const anchors = Array.from(
    container.querySelectorAll<HTMLElement>("[data-timeline-anchor='true'][data-timeline-id]"),
  );

  for (const anchor of anchors) {
    const rect = anchor.getBoundingClientRect();
    if (rect.bottom <= containerRect.top + 4) {
      continue;
    }
    return {
      id: anchor.dataset.timelineId ?? "",
      offsetTop: rect.top - containerRect.top,
      scrollTop: container.scrollTop,
      scrollHeight: container.scrollHeight,
    };
  }

  return {
    id: "",
    offsetTop: 0,
    scrollTop: container.scrollTop,
    scrollHeight: container.scrollHeight,
  };
}

function restoreScrollAnchor(container: HTMLDivElement, anchor: ScrollAnchor): void {
  if (anchor.id) {
    const target = Array.from(
      container.querySelectorAll<HTMLElement>("[data-timeline-anchor='true'][data-timeline-id]"),
    ).find((candidate) => candidate.dataset.timelineId === anchor.id);
    if (target) {
      const containerRect = container.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      container.scrollTop += targetRect.top - containerRect.top - anchor.offsetTop;
      return;
    }
  }

  container.scrollTop =
    anchor.scrollTop + Math.max(0, container.scrollHeight - anchor.scrollHeight);
}

/** A request belongs to the mounted session and its history version, never to a row index. */
export function useSessionHistory(sessionId: string, expanded: boolean, defaultShowRawLog: boolean, liveItems: TimelineItem[]) {
  const detailsRef = useRef<HTMLDivElement | null>(null);
  const shouldStickToBottomRef = useRef(true);
  const lastExpandedRef = useRef(false);
  const revealLogRef = useRef(false);
  const requestIdRef = useRef(0);
  const initialLoadDoneRef = useRef(false);
  const pendingScrollRestoreRef = useRef<ScrollAnchor | null>(null);
  const isRestoringScrollRef = useRef(false);
  const [initialLoadAttempt, setInitialLoadAttempt] = useState(0);
  const [persistedItems, setPersistedItems] = useState<ActivityItem[]>([]);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [showRawLog, setShowRawLog] = useState(defaultShowRawLog);
  // The store sends a short rolling tail. Keep the one the reader saw until
  // they return to the bottom, even when a newer snapshot replaces every item.
  const [pausedAt, setPausedAt] = useState<TimelineItem[] | null>(null);
  const visibleLiveItems = pausedAt ?? liveItems;
  const hasNewActivity = pausedAt !== null && Boolean(liveItems.length) &&
    (pausedAt[0]?.id !== liveItems[0]?.id || pausedAt[0]?.body !== liveItems[0]?.body);
  const historyStatus = mergeHistoryStatusState({
    historyError, historyLoading, persistedCount: persistedItems.length, historyHasMore,
  });

  useEffect(() => {
    if (!expanded) {
      requestIdRef.current += 1;
      setHistoryLoading(false);
      if (persistedItems.length === 0) {
        initialLoadDoneRef.current = false;
      }
      return;
    }

    if (
      !shouldStartInitialHistoryLoad({
        expanded,
        initialLoadDone: initialLoadDoneRef.current,
        loading: historyLoading,
        historyError,
      })
    ) {
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    let cancelled = false;

    async function loadHistoryPages() {
      setHistoryLoading(true);
      setHistoryError(null);

      try {
        const page = await window.codepal.getSessionHistoryPage({
          sessionId,
          limit: HISTORY_INITIAL_PAGE_LIMIT,
        });

        if (cancelled || requestIdRef.current !== requestId) {
          return;
        }

        if (showRawLog && detailsRef.current && !shouldStickToBottomRef.current) {
          pendingScrollRestoreRef.current = captureScrollAnchor(detailsRef.current);
        }
        setPersistedItems(page.items);
        setHistoryCursor(page.nextCursor);
        setHistoryHasMore(page.hasMore);
        initialLoadDoneRef.current = true;
      } catch (error) {
        if (!cancelled && requestIdRef.current === requestId) {
          setHistoryError((error as Error).message);
          initialLoadDoneRef.current = false;
        }
      } finally {
        if (!cancelled && requestIdRef.current === requestId) {
          setHistoryLoading(false);
        }
      }
    }

    void loadHistoryPages();

    return () => {
      cancelled = true;
      requestIdRef.current += 1;
      setHistoryLoading(false);
    };
  }, [expanded, initialLoadAttempt, sessionId]);

  function fetchOlderHistoryPage() {
    if (!historyHasMore || historyLoading || !historyCursor) {
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setHistoryLoading(true);

    window.codepal
      .getSessionHistoryPage({
        sessionId,
        cursor: historyCursor,
        limit: HISTORY_INCREMENTAL_PAGE_LIMIT,
      })
      .then((page) => {
        if (requestIdRef.current !== requestId) {
          return;
        }
        const target = detailsRef.current;
        if (showRawLog && target) {
          pendingScrollRestoreRef.current = captureScrollAnchor(target);
        }
        setPersistedItems((current) => appendUniqueHistoryItems(current, page.items));
        setHistoryCursor(page.nextCursor);
        setHistoryHasMore(page.hasMore);
        setHistoryError(null);
      })
      .catch((error: unknown) => {
        if (requestIdRef.current !== requestId) {
          return;
        }
        setHistoryError((error as Error).message);
      })
      .finally(() => {
        if (requestIdRef.current === requestId) {
          setHistoryLoading(false);
        }
      });
  }

  function maybePrefetchHistory(node: HTMLDivElement) {
    if (!showRawLog || historyError) return;
    if (
      !shouldPrefetchHistoryPage({
        scrollTop: node.scrollTop,
        hasMore: historyHasMore,
        loading: historyLoading,
      })
    ) {
      return;
    }
    fetchOlderHistoryPage();
  }

  // Opening a long log can grow a previously short summary after the list's
  // initial resize observer has settled. Reveal its controls only on this transition.
  useLayoutEffect(() => {
    if (revealLogRef.current && showRawLog) {
      revealLogRef.current = false;
      detailsRef.current?.closest(".session-row")?.scrollIntoView({ block: "nearest" });
    }
  }, [showRawLog]);

  useLayoutEffect(() => {
    const node = detailsRef.current;
    if (!expanded || !node) {
      lastExpandedRef.current = expanded;
      return;
    }

    if (!showRawLog) {
      pendingScrollRestoreRef.current = null;
      lastExpandedRef.current = expanded;
      return;
    }

    const pendingScrollRestore = pendingScrollRestoreRef.current;
    if (pendingScrollRestore) {
      if (node.scrollHeight <= pendingScrollRestore.scrollHeight) {
        pendingScrollRestoreRef.current = null;
        lastExpandedRef.current = expanded;
        return;
      }

      // Suppress scroll handlers during restoration to prevent cascading
      // state updates (e.g. setIsNearHistoryTop) that trigger extra renders.
      isRestoringScrollRef.current = true;

      // Single synchronous restoration in useLayoutEffect is sufficient —
      // React has committed the DOM at this point, so scrollHeight is final.
      restoreScrollAnchor(node, pendingScrollRestore);

      // One safety RAF to handle any deferred layout (e.g. font loading),
      // then clear the suppression flag.
      const frame = window.requestAnimationFrame(() => {
        restoreScrollAnchor(node, pendingScrollRestore);
        isRestoringScrollRef.current = false;
      });

      pendingScrollRestoreRef.current = null;
      shouldStickToBottomRef.current = false;
      setPausedAt((previous) => previous ?? liveItems);
      lastExpandedRef.current = expanded;
      return () => {
        window.cancelAnimationFrame(frame);
        isRestoringScrollRef.current = false;
      };
    }

    const justOpened = !lastExpandedRef.current;
    if (justOpened || shouldStickToBottomRef.current) {
      const pinToBottom = () => {
        node.scrollTop = node.scrollHeight;
      };

      pinToBottom();
      const frame = window.requestAnimationFrame(pinToBottom);

      lastExpandedRef.current = expanded;

      return () => {
        window.cancelAnimationFrame(frame);
      };
    }

    lastExpandedRef.current = expanded;
  }, [expanded, showRawLog, persistedItems.length, historyLoading, historyError, visibleLiveItems]);

  // While the user is anchored to the latest message, HoverDetails can still
  // grow the content after React's commit (ResizeObserver-measured heights,
  // font-dependent reflow). Re-pin on any subsequent size change so the most
  // recent message stays in view instead of drifting off the bottom.
  useEffect(() => {
    const node = detailsRef.current;
    if (!expanded || !showRawLog || !node || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (isRestoringScrollRef.current) return;
      if (pendingScrollRestoreRef.current) return;
      if (!shouldStickToBottomRef.current) return;
      node.scrollTop = node.scrollHeight;
    });
    observer.observe(node);
    for (const child of Array.from(node.children)) {
      observer.observe(child as Element);
    }
    return () => {
      observer.disconnect();
    };
  }, [expanded, showRawLog, sessionId]);

  function loadOlderHistory() {
    const node = detailsRef.current;
    if (!node) {
      return;
    }
    maybePrefetchHistory(node);
  }

  function retryHistoryLoad() {
    if (initialLoadDoneRef.current && historyCursor) {
      fetchOlderHistoryPage();
      return;
    }
    if (historyLoading) {
      return;
    }
    setHistoryError(null);
    initialLoadDoneRef.current = false;
    setInitialLoadAttempt((current) => current + 1);
  }

  function handleDetailsScroll() {
    if (!showRawLog || isRestoringScrollRef.current) {
      return;
    }
    const node = detailsRef.current;
    if (!node) {
      return;
    }

    const distanceFromBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
    const following = distanceFromBottom < HISTORY_SCROLL_BOTTOM_THRESHOLD_PX;
    if (following !== shouldStickToBottomRef.current) {
      shouldStickToBottomRef.current = following;
      if (following) resumeLive();
      else setPausedAt(liveItems);
    }
    loadOlderHistory();
  }

  function handleDetailsWheel(event: WheelEvent<HTMLDivElement>) {
    if (!showRawLog || isRestoringScrollRef.current) {
      return;
    }
    const node = detailsRef.current;
    if (!node) {
      return;
    }

    if (event.deltaY < 0) {
      loadOlderHistory();
    }
  }

  function resumeLive() {
    // A burst may have displaced the entire tail. Re-read the latest page on
    // resume only, keeping the current content visible while SQLite catches up.
    if (hasNewActivity && persistedItems.length && !historyLoading && !historyError &&
        !liveItems.some((item) => item.id === pausedAt?.[0]?.id)) {
      initialLoadDoneRef.current = false;
      setInitialLoadAttempt((attempt) => attempt + 1);
    }
    setPausedAt(null);
  }

  function scrollToLatest() {
    const node = detailsRef.current;
    if (!node) {
      return;
    }

    shouldStickToBottomRef.current = true;
    resumeLive();
    node.scrollTop = node.scrollHeight;
  }

  function toggleRawLog() {
    revealLogRef.current = !showRawLog;
    shouldStickToBottomRef.current = true;
    resumeLive();
    setShowRawLog(!showRawLog);
  }

  return {
    detailsRef, visibleLiveItems, persistedItems, historyLoading, historyStatus, historyHasMore,
    showRawLog, toggleRawLog, hasNewActivity, following: pausedAt === null, scrollToLatest,
    fetchOlderHistoryPage, retryHistoryLoad, handleDetailsScroll, handleDetailsWheel,
  };
}
