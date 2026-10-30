"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AssistantMessage,
  ChatSession,
  ClarifyOption,
  ImageAttachment,
  Message,
  MessageSource,
  ParsedEvent,
  PendingParseContext,
  Settings,
  SourceType,
  UiError,
  UserMessage,
} from "./types";
import { isSettingsComplete } from "./types";
import {
  loadActiveSessionId,
  loadSessions,
  saveActiveSessionId,
  saveSessions,
  uid,
} from "./storage";
import { createSampleEvents } from "./sample";
import { makeUiError } from "./errors";
import { parseOnce } from "./llm";
import { mergeEventsByImage } from "./contract";
import { browserTimeZone } from "./time";

/* ------------------------------------------------------------------ *
 * 会话与解析编排 hook
 * - 每条用户消息最多 1 次追问；追问回答后从当前图片继续
 * - 多图逐张解析 → 合并去重 → 表格
 * ------------------------------------------------------------------ */

const SYSTEM_TZ = () => browserTimeZone();

interface UseChatOptions {
  settings: Settings;
  onDebug?: (label: string, detail: string) => void;
  onToast?: (message: string, kind?: "info" | "success" | "error") => void;
}

interface SendInput {
  text: string;
  images: ImageAttachment[];
  /** 输入来源（三路线）：缺省按「有图=image / 无图=text」推断 */
  source?: Partial<MessageSource>;
}

interface PipelineState {
  userMessageId: string;
  text: string;
  images: ImageAttachment[];
  /** 当前要解析的图片序号（0 起）；纯文本为 -1 */
  imageIndex: number;
  accumulated: ParsedEvent[];
  perImageMs: number[];
  attempts: number;
  clarifyCount: number;
  answer?: string;
  note?: string;
  /** 相对时间基准：采集时刻（毫秒），缺省用消息创建时刻 */
  capturedAt: number;
}

/** 输入来源指纹：同源去重用（不用于安全用途） */
function sourceFingerprint(type: SourceType, text: string, images: ImageAttachment[]): string {
  const material = [
    type,
    text.trim(),
    ...images.map((image) => `${image.name}:${image.compressedBytes}`),
  ].join("\u0001");
  let hash = 2166136261;
  for (let i = 0; i < material.length; i += 1) {
    hash ^= material.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/** 构造输入来源；外部只传了部分字段时补齐类型与指纹 */
function resolveSource(
  input: Partial<MessageSource> | undefined,
  text: string,
  images: ImageAttachment[],
): MessageSource {
  const type: SourceType = input?.type ?? (images.length > 0 ? "image" : "text");
  return {
    type,
    capturedAt: input?.capturedAt ?? Date.now(),
    originApp: input?.originApp ?? null,
    rawHash: input?.rawHash ?? sourceFingerprint(type, text, images),
  };
}

const MAX_EVENTS = 10;

function newSession(): ChatSession {
  const now = Date.now();
  return {
    id: uid("s"),
    title: "新对话",
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

function deriveTitle(input: SendInput): string {
  const text = input.text.trim().replace(/\s+/g, " ");
  if (text) return text.length > 22 ? `${text.slice(0, 22)}…` : text;
  if (input.images.length > 0) return `图片解析（${input.images.length} 张）`;
  return "新对话";
}

export function useChat({ settings, onDebug, onToast }: UseChatOptions) {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [busy, setBusy] = useState(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const abortRef = useRef<AbortController | null>(null);
  const debugRef = useRef(onDebug);
  debugRef.current = onDebug;
  const toastRef = useRef(onToast);
  toastRef.current = onToast;

  /* ---------- 持久化 ---------- */
  useEffect(() => {
    const saved = loadSessions();
    const savedActive = loadActiveSessionId();
    setSessions(saved);
    setActiveId(
      savedActive && saved.some((s) => s.id === savedActive)
        ? savedActive
        : saved[0]?.id ?? null,
    );
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;
    saveSessions(sessions);
  }, [sessions, mounted]);

  useEffect(() => {
    if (!mounted) return;
    saveActiveSessionId(activeId);
  }, [activeId, mounted]);

  const log = useCallback((label: string, detail: string) => {
    debugRef.current?.(label, detail);
  }, []);

  const toast = useCallback(
    (message: string, kind: "info" | "success" | "error" = "info") => {
      toastRef.current?.(message, kind);
    },
    [],
  );

  const activeSession = sessions.find((s) => s.id === activeId) ?? null;

  /* ---------- 会话操作 ---------- */

  const createSession = useCallback((): ChatSession => {
    const session = newSession();
    setSessions((prev) => [session, ...prev]);
    setActiveId(session.id);
    return session;
  }, []);

  const selectSession = useCallback((id: string) => {
    setActiveId(id);
  }, []);

  const deleteSession = useCallback((id: string) => {
    setSessions((prev) => {
      const next = prev.filter((s) => s.id !== id);
      setActiveId((current) => (current === id ? next[0]?.id ?? null : current));
      return next;
    });
  }, []);

  const clearSessions = useCallback(() => {
    setSessions([]);
    setActiveId(null);
  }, []);

  const appendMessages = useCallback((sessionId: string, messages: Message[]) => {
    setSessions((prev) =>
      prev.map((s) =>
        s.id !== sessionId
          ? s
          : { ...s, updatedAt: Date.now(), messages: [...s.messages, ...messages] },
      ),
    );
  }, []);

  const patchAssistant = useCallback(
    (sessionId: string, messageId: string, patch: Partial<AssistantMessage>) => {
      setSessions((prev) =>
        prev.map((s) =>
          s.id !== sessionId
            ? s
            : {
                ...s,
                updatedAt: Date.now(),
                messages: s.messages.map((m) =>
                  m.id === messageId && m.role === "assistant"
                    ? { ...m, ...patch }
                    : m,
                ),
              },
        ),
      );
    },
    [],
  );

  const updateSessionTitle = useCallback((sessionId: string, title: string) => {
    setSessions((prev) =>
      prev.map((s) =>
        s.id === sessionId && (s.title === "新对话" || !s.title)
          ? { ...s, title }
          : s,
      ),
    );
  }, []);

  /* ---------- 解析流水线 ---------- */

  const unitsOf = (state: PipelineState) =>
    state.images.length > 0
      ? state.images.map((img, index) => ({ imageIndex: index, dataUrl: img.dataUrl }))
      : [{ imageIndex: -1, dataUrl: undefined as string | undefined }];

  const runPipeline = useCallback(
    async (
      sessionId: string,
      assistantId: string,
      start: PipelineState,
      signal: AbortSignal,
      isRetry = false,
    ) => {
      const state: PipelineState = {
        ...start,
        accumulated: [...start.accumulated],
        perImageMs: [...start.perImageMs],
      };
      const units = unitsOf(state);
      const totalMsStart = Date.now();
      let totalMs = 0;
      let lastNote = state.note;
      let rawResponses: string[] = [];

      const patchProgress = (index: number, parseMs: number) => {
        totalMs = parseMs;
        patchAssistant(sessionId, assistantId, {
          pending: true,
          progress: {
            done: index,
            total: units.length,
            label:
              units.length > 1
                ? `正在解析第 ${index + 1}/${units.length} 张图…`
                : "正在解析…",
          },
        });
      };

      for (let i = state.imageIndex >= 0 ? state.imageIndex : 0; i < units.length; i++) {
        const unit = units[i];
        patchProgress(i, totalMs);
        const passAnswer = i === (state.imageIndex >= 0 ? state.imageIndex : 0) ? state.answer : undefined;
        const result = await parseOnce({
          settings: settingsRef.current,
          text: state.text,
          imageDataUrl: unit.dataUrl,
          imageIndex: unit.imageIndex,
          imageTotal: state.images.length,
          timeZone: SYSTEM_TZ(),
          answer: passAnswer,
          clarifyCount: state.clarifyCount,
          signal,
          // 以采集时刻为相对时间基准（通知/剪贴板可能延迟到达）
          now: new Date(state.capturedAt),
        });
        state.perImageMs.push(result.ms);
        totalMs += result.ms;
        state.attempts += result.attempts;
        rawResponses = [...rawResponses, result.rawText];
        log(
          "parse",
          `imageIndex=${unit.imageIndex} type=${result.envelope.type} attempts=${result.attempts} ms=${result.ms}`,
        );

        if (result.envelope.type === "clarify") {
          const clarify = result.envelope;
          if (state.clarifyCount >= 1) {
            // 契约要求每条消息最多 1 次追问：降级为待确认事件或报错
            if (clarify.type === "clarify" && clarify.kind === "missing_time" && clarify.partial) {
              state.accumulated.push({ ...clarify.partial, needsConfirm: true, defaultChecked: false });
              continue;
            }
            throw makeUiError(
              "unknown",
              "模型再次追问，仍未给出可确认的时间。请补充更具体的日期后重试。",
              { raw: result.rawText },
            );
          }
          const accumulatedWithPartial =
            clarify.type === "clarify" && clarify.kind === "missing_time" && clarify.partial
              ? [...state.accumulated, clarify.partial]
              : state.accumulated;
          const context: PendingParseContext = {
            userMessageId: state.userMessageId,
            text: state.text,
            images: state.images,
            imageIndex: unit.imageIndex,
            accumulated: accumulatedWithPartial,
            perImageMs: state.perImageMs,
            attempts: state.attempts,
            clarifyCount: state.clarifyCount + 1,
            capturedAt: state.capturedAt,
          };
          patchAssistant(sessionId, assistantId, {
            pending: false,
            progress: null,
            kind: "clarify",
            clarify,
            clarifyFor: state.userMessageId,
            pendingContext: context,
            meta: {
              model: settingsRef.current.model,
              ms: Date.now() - totalMsStart,
              perImageMs: state.perImageMs,
              attempts: state.attempts,
            },
          });
          log("clarify", `kind=${clarify.kind}`);
          return;
        }

        state.accumulated.push(...result.envelope.events);
        if (result.envelope.note) lastNote = result.envelope.note;
      }

      const merged = mergeEventsByImage(state.accumulated, { max: MAX_EVENTS });
      if (merged.truncated) {
        lastNote = lastNote
          ? `${lastNote}（共识别到超过 ${MAX_EVENTS} 条，已截断）`
          : `共识别到超过 ${MAX_EVENTS} 条日程，已截断为前 ${MAX_EVENTS} 条。`;
      }
      const checkedIds = merged.events
        .filter((e) => e.defaultChecked)
        .map((e) => e.id);
      patchAssistant(sessionId, assistantId, {
        pending: false,
        progress: null,
        kind: "events",
        events: merged.events,
        checkedIds,
        note: lastNote,
        clarify: undefined,
        pendingContext: undefined,
        meta: {
          model: settingsRef.current.model,
          ms: Date.now() - totalMsStart,
          perImageMs: state.perImageMs,
          attempts: state.attempts,
          debug: { rawResponses },
        },
      });
      log(
        "done",
        `events=${merged.events.length} duplicates=${merged.duplicates} totalMs=${Date.now() - totalMsStart}`,
      );
      if (isRetry) toast("重新解析完成", "success");
    },
    [log, patchAssistant, toast],
  );

  const handleFailure = useCallback(
    (sessionId: string, assistantId: string, error: unknown, signal: AbortSignal) => {
      const uiError: UiError =
        error && typeof error === "object" && "kind" in error && "message" in error
          ? (error as UiError)
          : signal.aborted
            ? makeUiError("cancelled", "已取消解析")
            : makeUiError("unknown", "解析失败，请稍后重试", {
                raw: error instanceof Error ? error.message : String(error),
              });
      patchAssistant(sessionId, assistantId, {
        pending: false,
        progress: null,
        kind: "error",
        error: uiError,
      });
      log("error", `${uiError.kind}: ${uiError.message}`);
    },
    [log, patchAssistant],
  );

  /* ---------- 发送消息 ---------- */

  const sendMessage = useCallback(
    async ({ text, images, source: sourceInput }: SendInput) => {
      const trimmed = text.trim();
      if (busy) return;
      if (!trimmed && images.length === 0) return;

      const source = resolveSource(sourceInput, trimmed, images);
      const userMsg: UserMessage = {
        id: uid("u"),
        role: "user",
        createdAt: Date.now(),
        text: trimmed,
        images,
        source,
      };

      let sessionId = activeId;
      if (!sessionId || !sessions.some((s) => s.id === sessionId)) {
        const session = createSession();
        sessionId = session.id;
        // createSession 是异步 state 更新，这里直接补上标题
        updateSessionTitle(session.id, deriveTitle({ text: trimmed, images }));
      } else {
        updateSessionTitle(sessionId, deriveTitle({ text: trimmed, images }));
      }

      const assistant: AssistantMessage = {
        id: uid("a"),
        role: "assistant",
        createdAt: Date.now(),
        kind: "events",
        pending: true,
        progress: { done: 0, total: Math.max(1, images.length), label: "准备解析…" },
      };
      appendMessages(sessionId, [userMsg, assistant]);
      setBusy(true);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        if (!isSettingsComplete(settingsRef.current)) {
          await new Promise((resolve) => setTimeout(resolve, 450));
          const events = createSampleEvents();
          patchAssistant(sessionId, assistant.id, {
            pending: false,
            progress: null,
            kind: "events",
            events,
            checkedIds: events.filter((e) => e.defaultChecked).map((e) => e.id),
            note: "这是内置示例结果：配置 Key 后即可解析你自己的图片和文字。",
            meta: {
              model: settingsRef.current.model || "示例",
              ms: 0,
              perImageMs: [],
              attempts: 0,
              sample: true,
            },
          });
          toast("未配置 Key，已用示例结果走通界面", "info");
          return;
        }

        await runPipeline(
          sessionId,
          assistant.id,
          {
            userMessageId: userMsg.id,
            text: trimmed,
            images,
            imageIndex: images.length > 0 ? 0 : -1,
            accumulated: [],
            perImageMs: [],
            attempts: 0,
            clarifyCount: 0,
            capturedAt: source.capturedAt,
          },
          controller.signal,
        );
      } catch (error) {
        handleFailure(sessionId, assistant.id, error, controller.signal);
      } finally {
        setBusy(false);
        abortRef.current = null;
      }
    },
    [
      activeId,
      appendMessages,
      busy,
      createSession,
      handleFailure,
      patchAssistant,
      runPipeline,
      sessions,
      toast,
      updateSessionTitle,
    ],
  );

  /* ---------- 回答追问 ---------- */

  const answerClarify = useCallback(
    async (clarifyMessageId: string, option: ClarifyOption) => {
      if (busy) return;
      const session = sessions.find((s) =>
        s.messages.some((m) => m.id === clarifyMessageId),
      );
      if (!session) return;
      const clarifyMessage = session.messages.find(
        (m) => m.id === clarifyMessageId,
      ) as AssistantMessage | undefined;
      const context = clarifyMessage?.pendingContext;
      if (!clarifyMessage || !context) return;

      const answerMsg: UserMessage = {
        id: uid("u"),
        role: "user",
        createdAt: Date.now(),
        text: option.label,
        images: [],
      };
      const assistant: AssistantMessage = {
        id: uid("a"),
        role: "assistant",
        createdAt: Date.now(),
        kind: "events",
        pending: true,
        progress: { done: 0, total: Math.max(1, context.images.length - 1), label: "正在按你的选择重新解析…" },
      };

      // 把追问气泡标记为已回答
      patchAssistant(session.id, clarifyMessageId, {
        answeredLabel: option.label,
        pendingContext: undefined,
      });
      appendMessages(session.id, [answerMsg, assistant]);
      setBusy(true);

      // 回答后跳过已解析成功的前序图片，从追问所在图片继续
      const state: PipelineState = {
        userMessageId: context.userMessageId,
        text: context.text,
        images: context.images,
        imageIndex: context.imageIndex,
        accumulated: context.accumulated,
        perImageMs: context.perImageMs,
        attempts: context.attempts,
        clarifyCount: 1,
        answer: option.value || option.label,
        capturedAt: context.capturedAt ?? answerMsg.createdAt,
      };

      const controller = new AbortController();
      abortRef.current = controller;
      try {
        await runPipeline(session.id, assistant.id, state, controller.signal);
      } catch (error) {
        handleFailure(session.id, assistant.id, error, controller.signal);
      } finally {
        setBusy(false);
        abortRef.current = null;
      }
    },
    [appendMessages, busy, handleFailure, patchAssistant, runPipeline, sessions],
  );

  /* ---------- 重试 ---------- */

  const retry = useCallback(
    async (userMessageId: string, assistantMessageId: string) => {
      if (busy) return;
      const session = sessions.find((s) =>
        s.messages.some((m) => m.id === assistantMessageId),
      );
      if (!session) return;
      const userMessage = session.messages.find(
        (m) => m.id === userMessageId,
      ) as UserMessage | undefined;
      if (!userMessage || userMessage.role !== "user") return;

      patchAssistant(session.id, assistantMessageId, {
        pending: true,
        kind: "events",
        error: undefined,
        clarify: undefined,
        events: undefined,
        rawText: undefined,
        progress: { done: 0, total: Math.max(1, userMessage.images.length), label: "重新解析…" },
      });
      setBusy(true);
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        await runPipeline(
          session.id,
          assistantMessageId,
          {
            userMessageId,
            text: userMessage.text,
            images: userMessage.images,
            imageIndex: userMessage.images.length > 0 ? 0 : -1,
            accumulated: [],
            perImageMs: [],
            attempts: 0,
            clarifyCount: 0,
            capturedAt: userMessage.source?.capturedAt ?? userMessage.createdAt,
          },
          controller.signal,
          true,
        );
      } catch (error) {
        handleFailure(session.id, assistantMessageId, error, controller.signal);
      } finally {
        setBusy(false);
        abortRef.current = null;
      }
    },
    [busy, handleFailure, patchAssistant, runPipeline, sessions],
  );

  const cancel = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  /* ---------- 表格数据操作 ---------- */

  const withMessage = useCallback(
    (messageId: string, updater: (m: AssistantMessage) => AssistantMessage) => {
      setSessions((prev) =>
        prev.map((s) => {
          const index = s.messages.findIndex((m) => m.id === messageId);
          if (index < 0) return s;
          const message = s.messages[index];
          if (message.role !== "assistant") return s;
          const messages = [...s.messages];
          messages[index] = updater(message);
          return { ...s, updatedAt: Date.now(), messages };
        }),
      );
    },
    [],
  );

  const updateEvents = useCallback(
    (messageId: string, events: ParsedEvent[]) => {
      withMessage(messageId, (message) => {
        const previous = new Set(message.checkedIds ?? []);
        const checkedIds = events
          .filter((e) => previous.has(e.id) || (e.defaultChecked && !previous.has(e.id)))
          .map((e) => e.id);
        return { ...message, events, checkedIds };
      });
    },
    [withMessage],
  );

  const toggleCheck = useCallback(
    (messageId: string, eventId: string, checked: boolean) => {
      withMessage(messageId, (message) => {
        const current = new Set(message.checkedIds ?? []);
        if (checked) current.add(eventId);
        else current.delete(eventId);
        return { ...message, checkedIds: [...current] };
      });
    },
    [withMessage],
  );

  const toggleAll = useCallback(
    (messageId: string, checked: boolean) => {
      withMessage(messageId, (message) => ({
        ...message,
        checkedIds: checked ? (message.events ?? []).map((e) => e.id) : [],
      }));
    },
    [withMessage],
  );

  /** 批量设置勾选（读日历发现重复后自动取消勾选用） */
  const setCheckedIds = useCallback(
    (messageId: string, ids: string[]) => {
      withMessage(messageId, (message) => ({
        ...message,
        checkedIds: ids.filter((id) => (message.events ?? []).some((e) => e.id === id)),
      }));
    },
    [withMessage],
  );

  const deleteEvent = useCallback(
    (messageId: string, eventId: string) => {
      withMessage(messageId, (message) => ({
        ...message,
        events: (message.events ?? []).filter((e) => e.id !== eventId),
        checkedIds: (message.checkedIds ?? []).filter((id) => id !== eventId),
      }));
    },
    [withMessage],
  );

  const saveEvent = useCallback(
    (messageId: string, event: ParsedEvent, isNew: boolean) => {
      withMessage(messageId, (message) => {
        const events = message.events ?? [];
        let next: ParsedEvent[];
        if (isNew || !events.some((e) => e.id === event.id)) {
          next = [...events, event];
        } else {
          next = events.map((e) => (e.id === event.id ? event : e));
        }
        const checked = new Set(message.checkedIds ?? []);
        if (isNew) {
          if (event.defaultChecked && !event.needsConfirm) checked.add(event.id);
        }
        return {
          ...message,
          events: next,
          checkedIds: [...checked].filter((id) => next.some((e) => e.id === id)),
        };
      });
    },
    [withMessage],
  );

  return {
    sessions,
    activeSession,
    activeSessionId: activeId,
    mounted,
    busy,
    createSession,
    selectSession,
    deleteSession,
    clearSessions,
    sendMessage,
    answerClarify,
    retry,
    cancel,
    updateEvents,
    toggleCheck,
    toggleAll,
    setCheckedIds,
    deleteEvent,
    saveEvent,
  };
}