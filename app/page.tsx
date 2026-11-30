"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AssistantMessage,
  CalendarSnapshot,
  ChatSession,
  ClarifyOption,
  DebugEntry,
  DuplicateRef,
  ExistingEvent,
  ParsedEvent,
  Settings,
  SourceType,
  UiErrorAction,
} from "@/lib/types";
import { DEFAULT_SETTINGS, isSettingsComplete } from "@/lib/types";
import {
  loadCalendarSnapshot,
  loadEvalNextSampleId,
  loadOnboarded,
  loadSettings,
  saveCalendarSnapshot,
  saveEvalNextSampleId,
  saveOnboarded,
  saveSettings,
  uid,
} from "@/lib/storage";
import { browserTimeZone } from "@/lib/time";
import { testConnection } from "@/lib/llm";
import { buildIcs, downloadIcsFile, icsFileName } from "@/lib/ics";
import {
  buildSessionPredictionRows,
  downloadCsvFile,
  nextSampleId,
  parseSampleId,
  predictionsFileName,
  toPredictionRows,
  toPredictionsCsv,
} from "@/lib/eval-export";
import {
  ensureWritableCalendarNative,
  insertCalendarNative,
  isNativeShell,
  listNativeCalendars,
  openNotificationSettings,
  queryCalendarNative,
  readClipboardNative,
  requestCalendarPermissions,
  startNativeBridge,
} from "@/lib/native-bridge";
import { parseCalendarContractRows } from "@/lib/calendar-contract";
import { toNativeInsertEvents, verifyInsertedEvents } from "@/lib/native-insert";
import {
  describeEventForChat,
  formatEventRange,
  previewEventsFromExisting,
  previewEventsFromParsed,
  type PreviewEvent,
} from "@/lib/calendar-grid";
import { findConflictsWithPrior, findDuplicates, findInternalConflicts } from "@/lib/dedupe";
import { findSupersededByMessage } from "@/lib/reschedule";
import { messageToCopyText } from "@/lib/markdown";
import { useChat } from "@/lib/use-chat";
import Sidebar from "@/components/Sidebar";
import CalendarPreview from "@/components/CalendarPreview";
import Composer, { type ComposerSeed, type ComposerSendInput } from "@/components/Composer";
import MessageList from "@/components/MessageList";
import EventEditDialog from "@/components/EventEditDialog";
import OnboardingWizard from "@/components/OnboardingWizard";
import SettingsDialog, { type SettingsCalendarOption } from "@/components/SettingsDialog";
import CalendarSnapshotDialog from "@/components/CalendarSnapshotDialog";
import DebugPanel from "@/components/DebugPanel";
import Toast, { type ToastItem } from "@/components/Toast";
import ImportGuideDialog from "@/components/ImportGuideDialog";
import EvalExportDialog, { type EvalExportScope } from "@/components/EvalExportDialog";
import NotificationInbox from "@/components/NotificationInbox";
import {
  fetchWinNotifications,
  looksLikeSchedule,
  notificationText,
  openWinNotificationStream,
  type WinNotification,
} from "@/lib/win-notifications";
import styles from "./page.module.css";

const QUICK_EXAMPLES = [
  { icon: "📷", title: "课件截图", text: "帮我把这张课件里的课程安排整理成日程" },
  { icon: "💬", title: "群聊通知", text: "把这条群通知里的会议和截止时间整理成日程" },
  { icon: "✍️", title: "口头安排", text: "下周三下午 2 点和导师开会，周四晚上 7 点排练，提醒我提前 15 分钟" },
];

function newEventTemplate(timeZone: string): ParsedEvent {
  const start = new Date();
  start.setMinutes(start.getMinutes() + 60, 0, 0);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const toIso = (d: Date) => {
    const offset = -d.getTimezoneOffset();
    const sign = offset >= 0 ? "+" : "-";
    const abs = Math.abs(offset);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
      d.getHours(),
    )}:${pad(d.getMinutes())}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
  };
  return {
    id: "",
    title: "",
    startAt: toIso(start),
    endAt: toIso(end),
    allDay: false,
    timeZone,
    location: null,
    locationMapUrl: null,
    reminderMinutes: 15,
    rrule: null,
    rruleInferred: false,
    confidence: { title: 1, start: 1, end: 1, location: 1, rrule: 1 },
    inferred: { start: false, end: false, location: false, rrule: false },
    imageIndex: -1,
    needsConfirm: false,
    defaultChecked: true,
    sourceText: null,
  };
}

export default function HomePage() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  /** 日历预览（月 / 3 日 / 日）是否占满主区域 */
  const [showPreview, setShowPreview] = useState(false);
  /** 从预览里「引用到对话」的事件：非空时切到「上半日历 / 下半对话」分屏 */
  const [referencedEvent, setReferencedEvent] = useState<PreviewEvent | null>(null);
  const [showImportGuide, setShowImportGuide] = useState(false);
  const [importFileName, setImportFileName] = useState("");
  /** 导出评测 CSV：非空表示弹窗打开，导出这张表（或整个会话） */
  const [evalExportFor, setEvalExportFor] = useState<AssistantMessage | null>(null);
  /** 下次导出预填的 sample_id；导出后自动 +1 */
  const [evalNextSampleId, setEvalNextSampleId] = useState("S0001");
  /** Windows 通知采集：本机桥里的通知列表 / 桥是否在线 / 收件箱开关 */
  const [winNotifications, setWinNotifications] = useState<WinNotification[]>([]);
  const [winBridgeUp, setWinBridgeUp] = useState(false);
  const [showInbox, setShowInbox] = useState(false);
  const [handledWinIds, setHandledWinIds] = useState<Set<string>>(() => new Set());
  /** 新通知命中时间线索时自动解析（默认开，可在收件箱里关掉） */
  const [autoParse, setAutoParse] = useState(true);
  const seenWinIds = useRef<Set<string>>(new Set());
  const winPrimed = useRef(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toast, setToast] = useState<ToastItem | null>(null);
  const [debugEntries, setDebugEntries] = useState<DebugEntry[]>([]);
  const [debugEnabled, setDebugEnabled] = useState(false);
  const [editing, setEditing] = useState<{
    messageId: string;
    event: ParsedEvent;
    isNew: boolean;
  } | null>(null);
  const [seed, setSeed] = useState<ComposerSeed | null>(null);
  const [snapshot, setSnapshot] = useState<CalendarSnapshot | null>(null);
  const [showSnapshot, setShowSnapshot] = useState(false);
  /** Android 壳里从系统日历实时读到的日程（浏览器里恒为 null） */
  const [nativeCalendar, setNativeCalendar] = useState<{
    events: ExistingEvent[];
    loadedAt: number;
  } | null>(null);
  const [nativeBusy, setNativeBusy] = useState(false);
  const [writingMessageId, setWritingMessageId] = useState<string | null>(null);
  const [nativeShell, setNativeShell] = useState(false);
  /** 壳内可选日历（设置页「写入哪个日历」）；null = 还没读 */
  const [calendarOptions, setCalendarOptions] = useState<SettingsCalendarOption[] | null>(null);
  const [calendarsLoading, setCalendarsLoading] = useState(false);
  /** 快照超过 24h 视为过期：提示重新导入，避免拿旧日历做查重 */
  const snapshotStale = Boolean(snapshot && Date.now() - snapshot.importedAt > 24 * 60 * 60 * 1000);
  const seedNonce = useRef(0);
  /** 系统分享 / 通知注入时的来源信封：下一次发送时带上，之后清空 */
  const pendingSource = useRef<{
    type: SourceType;
    originApp: string | null;
    capturedAt: number;
  } | null>(null);
  const composerFocusRef = useRef<HTMLDivElement>(null);

  const showToast = useCallback(
    (message: string, kind: "info" | "success" | "error" = "info", actionLabel?: string, onAction?: () => void) => {
      setToast({ id: uid("t"), message, kind, actionLabel, onAction });
    },
    [],
  );

  const debugLog = useCallback((label: string, detail: string) => {
    setDebugEntries((prev) => [
      ...prev.slice(-299),
      { id: uid("d"), at: Date.now(), label, detail },
    ]);
  }, []);

  const chat = useChat({ settings, onDebug: debugLog, onToast: showToast });

  useEffect(() => {
    setEvalNextSampleId(loadEvalNextSampleId());
  }, []);

  /* ---------- 初始化：读取本地设置 / 是否已看过向导 / debug 开关 ---------- */
  useEffect(() => {
    const saved = loadSettings();
    setSettings(saved);
    setSettingsLoaded(true);
    const onboarded = loadOnboarded();
    if (!onboarded) setShowOnboarding(true);
    setSnapshot(loadCalendarSnapshot());
    setDebugEnabled(new URLSearchParams(window.location.search).get("debug") === "1");
  }, []);

  /* ---------- 设置 ---------- */
  const persistSettings = useCallback((next: Settings) => {
    setSettings(next);
    saveSettings(next);
    saveOnboarded();
  }, []);

  const handleSettingsSave = useCallback(
    (next: Settings) => {
      persistSettings(next);
      setShowSettings(false);
      setShowOnboarding(false);
      showToast("设置已保存到本机", "success");
    },
    [persistSettings, showToast],
  );

  const handleOnboardingSave = useCallback(
    (next: Settings) => {
      persistSettings(next);
      setShowOnboarding(false);
      showToast("配置完成，开始解析吧", "success");
    },
    [persistSettings, showToast],
  );

  const handleOnboardingSkip = useCallback(() => {
    saveOnboarded();
    setShowOnboarding(false);
    showToast("未配置 Key，先看看示例效果", "info");
  }, [showToast]);

  const handleClearKey = useCallback(() => {
    const next = { ...settings, apiKey: "" };
    setSettings(next);
    saveSettings(next);
    showToast("已清除本机 Key", "success");
  }, [settings, showToast]);

  const handleTest = useCallback(async (candidate: Settings) => {
    const result = await testConnection(candidate);
    if (result.ok) {
      return { ok: true, message: `连接成功（${result.ms}ms）` };
    }
    return { ok: false, message: result.error.message };
  }, []);

  /* ---------- 发送 / 追问 / 重试 ---------- */
  const handleSend = useCallback(
    (input: ComposerSendInput) => {
      // 三路线来源标注：通知/分享注入 > 粘贴（剪贴板）> 图片 > 纯文字
      const pending = pendingSource.current;
      pendingSource.current = null;
      const type: SourceType =
        pending?.type ??
        (input.viaPaste ? "clipboard" : input.images.length > 0 ? "image" : "text");
      void chat.sendMessage({
        text: input.text,
        images: input.images,
        source: pending
          ? { type: pending.type, originApp: pending.originApp, capturedAt: pending.capturedAt }
          : { type },
      });
    },
    [chat],
  );

  const handleAnswerClarify = useCallback(
    (messageId: string, option: ClarifyOption) => {
      void chat.answerClarify(messageId, option);
    },
    [chat],
  );

  const handleRetry = useCallback(
    (userMessageId: string, assistantMessageId: string) => {
      void chat.retry(userMessageId, assistantMessageId);
    },
    [chat],
  );

  /* ---------- 读日历：把 .ics 快照与 Android 实时读到的系统日历合成一份「已存在」视图 ---------- */
  const existingEvents = useMemo<ExistingEvent[]>(() => {
    const list: ExistingEvent[] = [];
    if (nativeCalendar) list.push(...nativeCalendar.events);
    if (snapshot) list.push(...snapshot.events);
    return list;
  }, [nativeCalendar, snapshot]);

  const duplicatesByMessage = useMemo(() => {
    const map: Record<string, Record<string, DuplicateRef>> = {};
    const messages = chat.activeSession?.messages ?? [];
    if (existingEvents.length === 0) return map;
    for (const message of messages) {
      if (message.role !== "assistant" || !message.events || message.events.length === 0) {
        continue;
      }
      const matches = findDuplicates(message.events, existingEvents);
      if (matches.length === 0) continue;
      const record: Record<string, DuplicateRef> = {};
      for (const match of matches) {
        record[match.eventId] = {
          existingUid: match.existing.uid,
          title: match.existing.title,
          startAt: match.existing.startAt,
          score: match.score,
          reason: match.reason,
        };
      }
      map[message.id] = record;
    }
    return map;
  }, [chat.activeSession, existingEvents]);

  /* ---------- 时间冲突：同一条消息内部 + 与更早消息交叉 ---------- */
  const conflictsByMessage = useMemo(() => {
    const map: Record<string, Record<string, string>> = {};
    const messages = chat.activeSession?.messages ?? [];
    /** 更早消息里、没被判重复的事件 */
    const prior: ParsedEvent[] = [];

    for (const message of messages) {
      if (message.role !== "assistant" || !message.events) continue;
      const duplicates = duplicatesByMessage[message.id] ?? {};
      const candidates = message.events.filter((event) => !duplicates[event.id]);
      const record: Record<string, string> = {};

      // 1) 同一条消息内部的重叠
      if (candidates.length >= 2) {
        const pairs = findInternalConflicts(candidates, { minOverlapMinutes: 1 });
        const byId = new Map(candidates.map((event) => [event.id, event]));
        for (const pair of pairs) {
          const a = byId.get(pair.aId);
          const b = byId.get(pair.bId);
          if (!a || !b) continue;
          record[pair.aId] = `与「${b.title || "未命名日程"}」时间重叠 ${pair.overlapMinutes} 分钟`;
          record[pair.bId] = `与「${a.title || "未命名日程"}」时间重叠 ${pair.overlapMinutes} 分钟`;
        }
      }

      // 2) 与更早消息里的日程重叠（KI-3：跨消息也要提示）
      if (prior.length > 0 && candidates.length > 0) {
        const hits = findConflictsWithPrior(candidates, prior, { minOverlapMinutes: 1 });
        for (const hit of hits) {
          if (!record[hit.eventId]) {
            record[hit.eventId] = `与「${hit.otherTitle}」时间重叠 ${hit.overlapMinutes} 分钟`;
          }
        }
      }

      if (Object.keys(record).length > 0) map[message.id] = record;
      prior.push(...candidates);
    }
    return map;
  }, [chat.activeSession, duplicatesByMessage]);

  /* ---------- 改期：后一条消息覆盖更早的同名日程（KI-1） ---------- */
  const supersededByMessage = useMemo(
    () => findSupersededByMessage(chat.activeSession?.messages ?? []),
    [chat.activeSession],
  );

  /** 每个事件只自动取消勾选一次：用户手动重新勾选后不再强制覆盖 */
  const supersededHandledRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const messages = chat.activeSession?.messages ?? [];
    for (const message of messages) {
      if (message.role !== "assistant") continue;
      const record = supersededByMessage[message.id];
      if (!record) continue;
      const current = message.checkedIds ?? [];
      let next = current;
      for (const id of Object.keys(record)) {
        const key = `${message.id}:${id}`;
        if (supersededHandledRef.current.has(key)) continue;
        supersededHandledRef.current.add(key);
        next = next.filter((value) => value !== id);
      }
      if (next.length !== current.length) chat.setCheckedIds(message.id, next);
    }
  }, [chat, supersededByMessage]);

  /* 发现重复后自动取消勾选：避免把已存在的日程再导出/写入一次 */
  useEffect(() => {
    if (existingEvents.length === 0) return;
    const messages = chat.activeSession?.messages ?? [];
    for (const message of messages) {
      if (message.role !== "assistant") continue;
      const record = duplicatesByMessage[message.id];
      if (!record) continue;
      const duplicateIds = new Set(Object.keys(record));
      const current = message.checkedIds ?? [];
      const next = current.filter((id) => !duplicateIds.has(id));
      if (next.length !== current.length) chat.setCheckedIds(message.id, next);
    }
  }, [chat, duplicatesByMessage, existingEvents]);

  /* ---------- 复制 / 导出 ---------- */
  const handleCopy = useCallback(
    (message: AssistantMessage) => {
      const text = messageToCopyText(message);
      void navigator.clipboard
        .writeText(text)
        .then(() => showToast("已复制 Markdown 表格", "success"))
        .catch(() => showToast("复制失败，请手动选择表格内容", "error"));
    },
    [showToast],
  );

  const handleExport = useCallback(
    async (message: AssistantMessage) => {
      const checked = (message.events ?? []).filter((e) =>
        (message.checkedIds ?? []).includes(e.id),
      );
      if (checked.length === 0) {
        showToast("请先勾选至少一条日程", "error");
        return;
      }
      // 写前查重：默认已把日历里存在的条目自动取消勾选；
      // 用户若手动重新勾选（在另一本日历再建一份是合法场景），尊重用户选择并提示一次
      const duplicates = duplicatesByMessage[message.id] ?? {};
      const reChecked = checked.filter((e) => duplicates[e.id]);
      if (reChecked.length > 0) {
        showToast(
          `已包含 ${reChecked.length} 条日历中已存在的日程（你手动勾选的）`,
          "info",
        );
      }
      const ics = buildIcs(checked);
      const fileName = icsFileName();
      const ok = downloadIcsFile(ics, fileName);
      if (!ok) {
        try {
          await navigator.clipboard.writeText(ics);
          showToast("浏览器不支持自动下载，已复制 .ics 内容到剪贴板", "info");
        } catch {
          showToast("导出失败：浏览器不支持下载，也不支持复制", "error");
        }
        return;
      }
      setImportFileName(fileName);
      setShowImportGuide(true);
    },
    [duplicatesByMessage, showToast],
  );

  const autoParseRef = useRef(autoParse);
  const chatBusyRef = useRef(false);
  const parseNotificationRef = useRef<(item: WinNotification) => void>(() => {});
  /** 自动解析队列：同一批到达多条通知时依次处理，不并发 */
  const autoParseQueueRef = useRef<WinNotification[]>([]);
  const autoParseInflightRef = useRef(false);

  useEffect(() => {
    autoParseRef.current = autoParse;
  }, [autoParse]);

  useEffect(() => {
    chatBusyRef.current = chat.busy;
  }, [chat.busy]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("calendar-agent:auto-parse-notifications");
      if (saved !== null) setAutoParse(saved === "1");
    } catch {
      // 隐私模式下 localStorage 不可用：保持默认值
    }
  }, []);

  const handleToggleAutoParse = useCallback((next: boolean) => {
    setAutoParse(next);
    if (!next) autoParseQueueRef.current = [];
    try {
      window.localStorage.setItem("calendar-agent:auto-parse-notifications", next ? "1" : "0");
    } catch {
      // 忽略
    }
  }, []);

  /** 从队列里取一条自动解析；一次只发一条，等 busy 回落再取下一条 */
  const pumpAutoParse = useCallback(() => {
    if (!autoParseRef.current) {
      autoParseQueueRef.current = [];
      return;
    }
    if (autoParseInflightRef.current || chatBusyRef.current) return;
    const next = autoParseQueueRef.current.shift();
    if (!next) return;
    autoParseInflightRef.current = true;
    parseNotificationRef.current(next);
    // 兜底：万一这次发送被吞掉（busy 判断错位），10 秒后允许继续
    window.setTimeout(() => {
      if (!chatBusyRef.current) autoParseInflightRef.current = false;
    }, 10_000);
  }, []);

  useEffect(() => {
    if (chat.busy) return;
    autoParseInflightRef.current = false;
    pumpAutoParse();
  }, [chat.busy, pumpAutoParse]);

  /* ---------- Windows 通知（本机桥：SSE 优先，轮询兜底） ---------- */
  useEffect(() => {
    let alive = true;
    let pollTimer = 0;

    const apply = (items: WinNotification[]): void => {
      setWinBridgeUp(true);
      setWinNotifications(items);
      if (!winPrimed.current) {
        for (const item of items) seenWinIds.current.add(item.id);
        winPrimed.current = true;
        return;
      }
      const fresh = items.filter((item) => !seenWinIds.current.has(item.id));
      for (const item of fresh) seenWinIds.current.add(item.id);
      if (fresh.length === 0) return;

      if (autoParseRef.current) {
        const candidates = fresh.filter((item) => looksLikeSchedule(notificationText(item)));
        if (candidates.length > 0) {
          autoParseQueueRef.current.push(...candidates);
          pumpAutoParse();
          showToast(
            candidates.length === 1
              ? `已自动解析 ${candidates[0].app} 的通知`
              : `已排队自动解析 ${candidates.length} 条通知`,
            "success",
          );
          return;
        }
      }
      const first = fresh[0];
      showToast(
        `${first.app}：${first.title || first.body.slice(0, 24) || "新通知"}`,
        "info",
        fresh.length === 1 ? "解析" : `查看 ${fresh.length} 条`,
        () => setShowInbox(true),
      );
    };

    const refresh = async (): Promise<void> => {
      const items = await fetchWinNotifications();
      if (!alive) return;
      if (items === null) {
        setWinBridgeUp(false);
        return;
      }
      apply(items);
    };

    void refresh();

    // 实时通道：窗口最小化也能收到
    const stopStream = openWinNotificationStream(
      (items) => {
        if (alive) apply(items);
      },
      (connected) => {
        if (!alive) return;
        if (connected) setWinBridgeUp(true);
        else void refresh();
      },
    );

    // 兜底：SSE 不可用/断线时，可见状态下每 10 秒补一次
    pollTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 10_000);

    const onVisible = (): void => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      alive = false;
      stopStream();
      window.clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [showToast, pumpAutoParse]);

  const handleParseNotification = useCallback(
    (item: WinNotification) => {
      const text = notificationText(item);
      if (!text) return;
      setHandledWinIds((prev) => new Set(prev).add(item.id));
      setShowInbox(false);
      setShowPreview(false);
      void chat.sendMessage({
        text,
        images: [],
        source: { type: "notification", originApp: item.app, capturedAt: item.at },
      });
    },
    [chat],
  );

  useEffect(() => {
    parseNotificationRef.current = handleParseNotification;
  }, [handleParseNotification]);

  const evalSessionSampleCount = useMemo(
    () =>
      (chat.activeSession?.messages ?? []).filter(
        (message) => message.role === "assistant" && (message.events?.length ?? 0) > 0,
      ).length,
    [chat.activeSession],
  );

  /* ---------- 评测 CSV 导出（对接 eval/evaluate.py） ---------- */
  const handleExportCsv = useCallback((message: AssistantMessage) => {
    setEvalExportFor(message);
  }, []);

  const handleConfirmExportCsv = useCallback(
    async ({ sampleId, scope }: { sampleId: string; scope: EvalExportScope }) => {
      if (!evalExportFor) return;
      const messages = (chat.activeSession?.messages ?? []).filter(
        (message) => message.role === "assistant",
      );
      const rows =
        scope === "session"
          ? buildSessionPredictionRows(messages, parseSampleId(sampleId) ?? 1).rows
          : toPredictionRows(evalExportFor.events ?? [], sampleId);
      if (rows.length === 0) {
        showToast("这次解析没有事件，先解析出表格再导出", "error");
        return;
      }
      const sampleIds = Array.from(new Set(rows.map((row) => row.sample_id)));
      const fileName = predictionsFileName(sampleIds);
      const csv = toPredictionsCsv(rows);
      if (!downloadCsvFile(csv, fileName)) {
        try {
          await navigator.clipboard.writeText(csv);
          showToast("浏览器不支持自动下载，已把 CSV 复制到剪贴板", "info");
        } catch {
          showToast("导出失败：浏览器不支持下载，也不支持复制", "error");
        }
        return;
      }
      const next = nextSampleId(sampleIds[sampleIds.length - 1]);
      saveEvalNextSampleId(next);
      setEvalNextSampleId(next);
      setEvalExportFor(null);
      showToast(`已导出 ${fileName}（${rows.length} 行）`, "success");
    },
    [chat.activeSession, evalExportFor, showToast],
  );

  /* ---------- 日历快照（读日历） ---------- */
  const handleSnapshotImport = useCallback(
    (next: CalendarSnapshot) => {
      setSnapshot(next);
      saveCalendarSnapshot(next);
      showToast(
        `已读入 ${next.events.length} 条日历事件：之后的解析会自动标出已存在的日程`,
        "success",
      );
    },
    [showToast],
  );

  const handleSnapshotClear = useCallback(() => {
    setSnapshot(null);
    saveCalendarSnapshot(null);
    showToast("已清除日历快照，不再做写前查重", "info");
  }, [showToast]);

  /* ---------- 表格编辑 ---------- */
  const handleEditEvent = useCallback((messageId: string, event: ParsedEvent) => {
    setEditing({ messageId, event, isNew: false });
  }, []);

  const handleAddEvent = useCallback((messageId: string) => {
    setEditing({ messageId, event: newEventTemplate(browserTimeZone()), isNew: true });
  }, []);

  const handleSaveEvent = useCallback(
    (event: ParsedEvent) => {
      if (!editing) return;
      chat.saveEvent(editing.messageId, event, editing.isNew);
      setEditing(null);
      showToast(editing.isNew ? "已新增一条日程" : "日程已更新", "success");
    },
    [chat, editing, showToast],
  );

  const handleDeleteEvent = useCallback(
    (messageId: string, eventId: string) => {
      chat.deleteEvent(messageId, eventId);
    },
    [chat],
  );

  /* ---------- 错误动作 ---------- */
  const handleErrorAction = useCallback(
    (action: UiErrorAction | undefined, message: AssistantMessage, userMessageId: string | null) => {
      if (!action) return;
      if (action === "configure" || action === "settings") {
        setShowSettings(true);
      } else if (action === "retry" && userMessageId) {
        void chat.retry(userMessageId, message.id);
      } else if (action === "copy" && message.error?.raw) {
        void navigator.clipboard.writeText(message.error.raw);
        showToast("原始响应已复制", "success");
      } else if (action === "text_only") {
        composerFocusRef.current?.querySelector("textarea")?.focus();
      }
    },
    [chat, showToast],
  );

  const handleQuickExample = useCallback(
    (
      text: string,
      source?: { type: SourceType; originApp?: string | null; capturedAt?: number },
    ) => {
      if (source) {
        pendingSource.current = {
          type: source.type,
          originApp: source.originApp ?? null,
          capturedAt: source.capturedAt ?? Date.now(),
        };
      }
      seedNonce.current += 1;
      setSeed({ text, nonce: seedNonce.current });
    },
    [],
  );

  /* 预览里点「在对话中编辑」：带着事件引用切到分屏，输入框预填编辑指令 */
  const handleReferenceEvent = useCallback(
    (event: PreviewEvent) => {
      setReferencedEvent(event);
      setShowPreview(true);
      handleQuickExample(`修改这个事件：${describeEventForChat(event)}。改成：`);
    },
    [handleQuickExample],
  );

  /* 关闭分屏里的引用条：回到纯日历预览，不清空对话 */
  const clearReference = useCallback(() => setReferencedEvent(null), []);

  /* 从系统日历读一次并归一化（写入后的回读核对也复用它） */
  const queryNativeEvents = useCallback(async () => {
    const { rows } = await queryCalendarNative(30, 30);
    return parseCalendarContractRows(rows, {
      source: "calendar-contract",
      fallbackTimeZone: browserTimeZone(),
    });
  }, []);

  /* ---------- Android 壳：读系统日历（权限 → 保证有本地日历 → calendar.query → 归一化） ---------- */
  const refreshNativeCalendar = useCallback(async () => {
    if (!isNativeShell()) return;
    setNativeBusy(true);
    try {
      const permissions = await requestCalendarPermissions();
      if (!permissions.read) {
        showToast("未授权读日历，暂按 .ics 快照查重", "info");
        return;
      }
      // 新装设备可能一个日历都没有（无 Google 账号）：先保证有可写日历，
      // 没有就建本应用私有的本地日历（ACCOUNT_TYPE_LOCAL，不依赖任何账号/云同步）
      let createdCalendar = false;
      if (permissions.write) {
        try {
          const ensured = await ensureWritableCalendarNative();
          createdCalendar = ensured.created;
        } catch {
          // 建不起来不挡「读」，写入时还会再试一次
        }
      }
      const parsed = await queryNativeEvents();
      setNativeCalendar({ events: parsed.events, loadedAt: Date.now() });
      if (createdCalendar) {
        showToast(
          `已创建本地日历「日程 Agent」（无需账号），已读取 ${parsed.events.length} 条`,
          "success",
        );
      } else {
        showToast(
          `已从系统日历读取 ${parsed.events.length} 条（前后 30 天），写入前会先查重`,
          "success",
        );
      }
    } catch (error) {
      showToast(
        `读取系统日历失败：${error instanceof Error ? error.message : "未知错误"}`,
        "error",
      );
    } finally {
      setNativeBusy(false);
    }
  }, [queryNativeEvents, showToast]);

  /* ---------- Android 壳：设置页「写入哪个日历」的候选列表 ---------- */
  const loadNativeCalendars = useCallback(async () => {
    if (!isNativeShell()) return;
    setCalendarsLoading(true);
    try {
      // 先确保有可写日历（没有会建本地日历），否则列表可能是空的
      await ensureWritableCalendarNative().catch(() => null);
      const list = await listNativeCalendars();
      setCalendarOptions(
        list.map((calendar) => ({
          id: calendar.id,
          label: `${calendar.displayName}${calendar.isPrimary ? "（主日历）" : ""} · ${
            calendar.accountName || calendar.accountType || "本地"
          }`,
          isLocal: calendar.isLocal,
        })),
      );
    } catch {
      setCalendarOptions([]);
    } finally {
      setCalendarsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (showSettings && nativeShell) void loadNativeCalendars();
  }, [showSettings, nativeShell, loadNativeCalendars]);

  /* ---------- Android 壳：写系统日历（写后回读核对） ---------- */
  const handleWriteNative = useCallback(
    async (message: AssistantMessage) => {
      const checked = new Set(message.checkedIds ?? []);
      const events = (message.events ?? []).filter((event) => checked.has(event.id));
      if (events.length === 0) {
        showToast("请先勾选至少一条日程", "error");
        return;
      }
      setWritingMessageId(message.id);
      try {
        // 目标日历：设置里指定了就用指定日历；「自动」则先确保有可写日历（没有就建本地日历）
        const targetCalendarId = settings.nativeCalendarId ?? null;
        if (targetCalendarId === null) {
          try {
            const ensured = await ensureWritableCalendarNative();
            if (ensured.created) showToast("已创建本地日历「日程 Agent」（无需账号）", "info");
          } catch {
            // 失败时交给下面的 insert 报具体错误
          }
        }
        const result = await insertCalendarNative(
          toNativeInsertEvents(events),
          targetCalendarId ?? undefined,
        );
        let refreshed: ExistingEvent[] = nativeCalendar?.events ?? [];
        let verify: { verified: number; missing: string[] } = {
          verified: 0,
          missing: result.inserted.map((item) => item.title),
        };
        try {
          const parsed = await queryNativeEvents();
          refreshed = parsed.events;
          verify = verifyInsertedEvents(result.inserted, parsed.events);
        } catch {
          // 回读失败不掩盖写入结果本身
        }
        setNativeCalendar({ events: refreshed, loadedAt: Date.now() });
        if (result.failed.length > 0) {
          showToast(
            `已写入 ${result.inserted.length} 条，${result.failed.length} 条失败：${result.failed[0].error}`,
            "error",
          );
        } else if (verify.missing.length > 0) {
          showToast(
            `已写入 ${result.inserted.length} 条，但回读没找到「${verify.missing[0]}」，请到系统日历确认`,
            "error",
          );
        } else {
          showToast(`已写入系统日历 ${result.inserted.length} 条（回读核对通过）`, "success");
        }
      } catch (error) {
        showToast(
          `写入系统日历失败：${error instanceof Error ? error.message : "未知错误"}`,
          "error",
        );
      } finally {
        setWritingMessageId(null);
      }
    },
    [nativeCalendar, queryNativeEvents, settings.nativeCalendarId, showToast],
  );

  /* ---------- Android 壳（WebView Bridge）：bootstrap / 系统分享注入 ---------- */
  useEffect(() => {
    setNativeShell(isNativeShell());
    if (!isNativeShell()) return;
    const stop = startNativeBridge((envelope) => {
      if (envelope.type === "bootstrap") {
        const payload = envelope.payload as
          | {
              permissions?: { read?: boolean; write?: boolean };
              notification?: { enabled?: boolean };
            }
          | undefined;
        const canRead = Boolean(payload?.permissions?.read);
        if (canRead) {
          void refreshNativeCalendar();
        } else {
          showToast("已连接 Android 壳：未授权读日历，暂按快照查重", "info");
        }
        if (!payload?.notification?.enabled) {
          showToast(
            "开启「通知使用权」后，微信/短信里的日程会自动变成候选",
            "info",
            "去开启",
            () => {
              void openNotificationSettings().catch(() => {
                showToast("打不开通知使用权设置，请到系统设置里手动开启", "error");
              });
            },
          );
        }
      } else if (envelope.type === "share.payload") {
        const payload = envelope.payload as
          | { text?: string; originApp?: string | null; capturedAt?: number }
          | undefined;
        const text = payload?.text?.trim();
        if (text) {
          handleQuickExample(text, {
            type: "share",
            originApp: payload?.originApp ?? null,
            capturedAt: payload?.capturedAt,
          });
          showToast("已接收系统分享内容", "success");
        }
      } else if (envelope.type === "notification.payload") {
        const payload = envelope.payload as
          | { text?: string; originApp?: string | null; capturedAt?: number }
          | undefined;
        const text = payload?.text?.trim();
        if (text) {
          handleQuickExample(text, {
            type: "notification",
            originApp: payload?.originApp ?? null,
            capturedAt: payload?.capturedAt,
          });
          showToast("已接收通知内容，点发送即可解析", "success");
        }
      }
    });
    return stop;
  }, [handleQuickExample, refreshNativeCalendar, showToast]);

  const activeSession: ChatSession | null = chat.activeSession;
  const configured = isSettingsComplete(settings);
  const hasMessages = Boolean(activeSession && activeSession.messages.length > 0);

  /* 日历预览的数据：本次会话解析出的日程 + 壳内系统日历 + Web 端 .ics 快照 */
  const previewEvents = useMemo<PreviewEvent[]>(() => {
    const parsed = (activeSession?.messages ?? []).flatMap((message) =>
      message.role === "assistant" ? previewEventsFromParsed(message.events ?? [], "parsed", `${message.id}:`) : [],
    );
    const system = nativeCalendar
      ? previewEventsFromExisting(nativeCalendar.events, "system")
      : [];
    const snapshotEvents = snapshot ? previewEventsFromExisting(snapshot.events, "snapshot") : [];
    return [...parsed, ...system, ...snapshotEvents];
  }, [activeSession, nativeCalendar, snapshot]);

  return (
    <div className={styles.app}>
      <Sidebar
        sessions={chat.sessions}
        activeSessionId={chat.activeSessionId}
        configured={configured}
        model={settings.model}
        open={sidebarOpen}
        onSelect={chat.selectSession}
        onNew={() => {
          chat.createSession();
          setSidebarOpen(false);
        }}
        onDelete={chat.deleteSession}
        onOpenSettings={() => setShowSettings(true)}
        onClose={() => setSidebarOpen(false)}
      />

      <main className={styles.main}>
        <header className={styles.header}>
          <button
            type="button"
            className={`btn btn-icon btn-ghost ${styles.menuBtn}`}
            aria-label="打开会话列表"
            onClick={() => setSidebarOpen(true)}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
          <div className={styles.headerTitle}>
            <strong>{activeSession?.title ?? "日程 Agent"}</strong>
            <span className={styles.headerSub}>
              {configured ? `模型：${settings.model}` : "示例模式 · 未配置 Key"}
            </span>
          </div>
          {nativeShell && !showPreview ? (
            <button
              type="button"
              className={`btn btn-sm ${styles.headerBtn}`}
              data-testid="refresh-native-calendar"
              title="从系统日历实时读取前后 30 天的日程，写入前先查重"
              disabled={nativeBusy}
              onClick={() => void refreshNativeCalendar()}
            >
              {nativeBusy
                ? "读取中…"
                : nativeCalendar
                  ? `系统日历 · ${nativeCalendar.events.length}`
                  : "读取系统日历"}
            </button>
          ) : null}
          {winBridgeUp && !showPreview ? (
            <button
              type="button"
              className={`btn btn-sm ${styles.headerBtn}`}
              data-testid="open-notifications"
              title="Windows 通知收件箱：把消息通知直接解析成日程"
              onClick={() => setShowInbox(true)}
            >
              通知 · {winNotifications.length}
            </button>
          ) : null}
          {!showPreview ? (
            <button
              type="button"
              className={`btn btn-sm ${styles.headerBtn}`}
              data-testid="open-snapshot"
              data-stale={snapshotStale ? "1" : undefined}
              title={
                snapshotStale
                  ? "快照已超过 24 小时，可能漏掉新日程；建议重新导入系统日历导出的 .ics"
                  : "导入系统日历导出的 .ics，解析时会先查重，避免重复添加"
              }
              onClick={() => setShowSnapshot(true)}
            >
              {snapshot
                ? `日历快照 · ${snapshot.events.length}${snapshotStale ? "（已过期）" : ""}`
                : "日历快照"}
            </button>
          ) : null}
          <button
            type="button"
            className={`btn btn-sm ${styles.headerBtn}`}
            data-testid="open-preview"
            data-active={showPreview ? "1" : undefined}
            title={showPreview ? "返回对话" : "日历预览（月 / 3 日 / 日）"}
            onClick={() => setShowPreview((prev) => !prev)}
          >
            {showPreview ? "返回对话" : "日历"}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${styles.headerBtn}`}
            data-testid="open-settings"
            onClick={() => setShowSettings(true)}
          >
            设置
          </button>
        </header>

        {showPreview ? (
          <div
            className={`${styles.calendarPane} ${referencedEvent ? styles.calendarPaneSplit : ""}`}
            data-testid="split-calendar"
          >
            <CalendarPreview
              events={previewEvents}
              compact={Boolean(referencedEvent)}
              onClose={() => {
                setShowPreview(false);
                setReferencedEvent(null);
              }}
              onEditEvent={handleReferenceEvent}
            />
          </div>
        ) : null}

        {showPreview && referencedEvent ? (
          <div className={styles.referenceBar} data-testid="event-reference">
            <span className={styles.referenceTag}>编辑事件</span>
            <span className={styles.referenceTitle} data-testid="reference-title">
              {referencedEvent.title}
            </span>
            <span className={styles.referenceTime}>{formatEventRange(referencedEvent)}</span>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              data-testid="clear-reference"
              onClick={clearReference}
            >
              取消引用
            </button>
          </div>
        ) : null}

        <div
          className={styles.scrollArea}
          ref={composerFocusRef}
          hidden={showPreview && !referencedEvent}
        >
          {!hasMessages ? (
            <section className={styles.hero}>
              <div className={styles.heroBadge}>M0 · Web demo</div>
              <h1 className={styles.heroTitle}>把截图变成日历里的日程</h1>
              <p className={styles.heroSub}>
                上传课件照片、课程表、群聊截图，或直接说一句话。模型解析成结构化日程，你确认后导出
                <code>.ics</code>，一键导入系统日历。
              </p>
              <div className={styles.heroGrid}>
                {QUICK_EXAMPLES.map((example) => (
                  <button
                    key={example.title}
                    type="button"
                    className={styles.heroCard}
                    onClick={() => handleQuickExample(example.text)}
                  >
                    <span className={styles.heroCardIcon} aria-hidden>
                      {example.icon}
                    </span>
                    <span className={styles.heroCardTitle}>{example.title}</span>
                    <span className={styles.heroCardText}>{example.text}</span>
                  </button>
                ))}
              </div>
              <div className={styles.heroSteps}>
                <span>① 上传 / 输入</span>
                <span>→</span>
                <span>② 解析成表格</span>
                <span>→</span>
                <span>③ 勾选导出 .ics</span>
              </div>
              {!configured && (
                <div className={styles.heroNotice}>
                  还没有配置模型？
                  <button type="button" className={styles.linkBtn} onClick={() => setShowOnboarding(true)}>
                    去配置（BYO Key，只存本机）
                  </button>
                  <span>· 也可以先看示例表格</span>
                </div>
              )}
            </section>
          ) : (
            <MessageList
              session={activeSession!}
              settings={settings}
              busy={chat.busy}
              onCopy={handleCopy}
              onExport={handleExport}
              onExportCsv={handleExportCsv}
              onToggleCheck={(messageId, eventId, checked) =>
                chat.toggleCheck(messageId, eventId, checked)
              }
              onToggleAll={(messageId, checked) => chat.toggleAll(messageId, checked)}
              onEditEvent={handleEditEvent}
              onDeleteEvent={handleDeleteEvent}
              onAddEvent={handleAddEvent}
              onAnswerClarify={handleAnswerClarify}
              onRetry={handleRetry}
              onErrorAction={handleErrorAction}
              onCancel={chat.cancel}
              onOpenSettings={() => setShowSettings(true)}
              duplicatesByMessage={duplicatesByMessage}
              conflictsByMessage={conflictsByMessage}
              supersededByMessage={supersededByMessage}
              onWriteToCalendar={nativeShell ? handleWriteNative : undefined}
              writingMessageId={writingMessageId}
            />
          )}
        </div>

        <div
          className={styles.composerArea}
          hidden={showPreview && !referencedEvent}
        >
          <Composer
            disabled={chat.busy}
            longEdge={settings.imageLongEdge}
            seed={seed}
            onSend={handleSend}
            onToast={(message, kind) => showToast(message, kind)}
            onDebug={debugLog}
            onReadClipboard={
              nativeShell
                ? () => readClipboardNative().then((result) => result.text ?? "")
                : undefined
            }
          />
        </div>
      </main>

      {settingsLoaded && showOnboarding && (
        <OnboardingWizard
          open
          initial={settings}
          onSave={handleOnboardingSave}
          onSkip={handleOnboardingSkip}
          onTest={handleTest}
        />
      )}

      {showSettings && (
        <SettingsDialog
          open
          settings={settings}
          onClose={() => setShowSettings(false)}
          onSave={handleSettingsSave}
          onClearKey={handleClearKey}
          onTest={handleTest}
          calendarOptions={nativeShell ? (calendarOptions ?? []) : undefined}
          calendarsLoading={calendarsLoading}
          onReloadCalendars={nativeShell ? () => void loadNativeCalendars() : undefined}
        />
      )}

      {editing && (
        <EventEditDialog
          open
          event={editing.event}
          timeZone={browserTimeZone()}
          isNew={editing.isNew}
          onClose={() => setEditing(null)}
          onSave={handleSaveEvent}
          onDelete={(eventId) => {
            chat.deleteEvent(editing.messageId, eventId);
            setEditing(null);
          }}
        />
      )}

      <ImportGuideDialog
        open={showImportGuide}
        fileName={importFileName}
        onClose={() => setShowImportGuide(false)}
        onCopyFallback={() => {
          if (importFileName) {
            void navigator.clipboard.writeText(
              `将 ${importFileName} 导入系统日历：Android 文件管理器 → 点开 .ics；iOS 文件/邮件 → 点开 .ics → 添加到日历；Google Calendar → 设置 → 导入；Outlook → 文件 → 导入 iCalendar。`,
            );
            showToast("导入说明已复制", "success");
          }
        }}
      />

      <CalendarSnapshotDialog
        open={showSnapshot}
        snapshot={snapshot}
        onClose={() => setShowSnapshot(false)}
        onImport={handleSnapshotImport}
        onClear={handleSnapshotClear}
      />

      {evalExportFor && (
        <EvalExportDialog
          open
          messageEventCount={evalExportFor.events?.length ?? 0}
          sessionSampleCount={evalSessionSampleCount}
          defaultSampleId={evalNextSampleId}
          onClose={() => setEvalExportFor(null)}
          onConfirm={(options) => void handleConfirmExportCsv(options)}
        />
      )}

      {showInbox && (
        <NotificationInbox
          open
          bridgeUp={winBridgeUp}
          items={winNotifications}
          handledIds={handledWinIds}
          autoParse={autoParse}
          onToggleAutoParse={handleToggleAutoParse}
          onClose={() => setShowInbox(false)}
          onParse={handleParseNotification}
          onRefresh={() => {
            void fetchWinNotifications().then((items) => {
              setWinBridgeUp(items !== null);
              if (items) setWinNotifications(items);
            });
          }}
        />
      )}

      <Toast toast={toast} onClose={() => setToast(null)} />

      {debugEnabled && (
        <DebugPanel entries={debugEntries} onClear={() => setDebugEntries([])} />
      )}
    </div>
  );
}