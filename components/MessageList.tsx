"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AssistantMessage,
  ChatSession,
  ClarifyOption,
  DuplicateRef,
  MessageSource,
  ParsedEvent,
  Settings,
  UiErrorAction,
} from "@/lib/types";
import { getErrorCopy } from "@/lib/errors";
import { messageToCopyText } from "@/lib/markdown";
import CalendarTable from "./CalendarTable";
import ClarifyBubble from "./ClarifyBubble";
import styles from "./MessageList.module.css";

interface MessageListProps {
  session: ChatSession;
  settings: Settings;
  busy: boolean;
  onCopy: (message: AssistantMessage) => void;
  onExport: (message: AssistantMessage) => void;
  onExportCsv: (message: AssistantMessage) => void;
  onToggleCheck: (messageId: string, eventId: string, checked: boolean) => void;
  onToggleAll: (messageId: string, checked: boolean) => void;
  onEditEvent: (messageId: string, event: ParsedEvent) => void;
  onDeleteEvent: (messageId: string, eventId: string) => void;
  onAddEvent: (messageId: string) => void;
  onAnswerClarify: (messageId: string, option: ClarifyOption) => void;
  onRetry: (userMessageId: string, assistantMessageId: string) => void;
  onErrorAction: (action: UiErrorAction | undefined, message: AssistantMessage, userMessageId: string | null) => void;
  onCancel: () => void;
  onOpenSettings: () => void;
  /** 读日历后的重复映射：messageId → (eventId → 已存在事件) */
  duplicatesByMessage?: Record<string, Record<string, DuplicateRef>>;
  /** 已被后续「改期」消息覆盖的旧日程：messageId → (eventId → 新日程信息) */
  supersededByMessage?: Record<string, Record<string, { title: string; newStartAt: string }>>;
  /** 内部时间重叠：messageId → (eventId → 人话描述) */
  conflictsByMessage?: Record<string, Record<string, string>>;
  /** Android 壳里把勾选日程直接写入系统日历（浏览器里不传，按钮不出现） */
  onWriteToCalendar?: (message: AssistantMessage) => void;
  writingMessageId?: string | null;
}

/** 输入来源人话标签（三路线：图片 / 文字 / 剪贴板 / 通知 / 分享） */
function sourceLabel(source: MessageSource | undefined): string | null {
  if (!source) return null;
  switch (source.type) {
    case "image":
      return "图片";
    case "text":
      return "文字";
    case "clipboard":
      return "剪贴板";
    case "notification":
      return source.originApp ? `通知 · ${source.originApp}` : "通知";
    case "share":
      return "系统分享";
    default:
      return null;
  }
}

function relativeTime(timestamp: number): string {
  const d = new Date(timestamp);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes(),
  ).padStart(2, "0")}`;
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  return <span>{seconds}s</span>;
}

function UserBubble({ text, images }: { text: string; images: { id: string; dataUrl: string; name: string }[] }) {
  return (
    <div className={styles.userRow}>
      <div className={styles.userBubble}>
        {images.length > 0 && (
          <div className={styles.userImages}>
            {images.map((image) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={image.id} src={image.dataUrl} alt={image.name} className={styles.userImage} />
            ))}
          </div>
        )}
        {text && <p className={styles.userText}>{text}</p>}
        {!text && images.length > 0 && (
          <p className={`${styles.userText} ${styles.muted}`}>已发送 {images.length} 张图片</p>
        )}
      </div>
    </div>
  );
}

function PendingBubble({ message, onCancel }: { message: AssistantMessage; onCancel: () => void }) {
  const progress = message.progress;
  return (
    <div className={styles.assistantRow}>
      <div className={styles.avatar} aria-hidden>
        AI
      </div>
      <div className={styles.assistantBody}>
        <div className={styles.pendingCard}>
          <span className="spinner" />
          <div className={styles.pendingText}>
            <strong>{progress?.label ?? "正在解析…"}</strong>
            <span className={styles.pendingMeta}>
              {progress && progress.total > 1 ? `${progress.done}/${progress.total} · ` : ""}
              已用时 <Elapsed since={message.createdAt} />
              {message.meta ? ` · ${message.meta.model}` : ""}
            </span>
          </div>
          <button type="button" className="btn btn-sm" onClick={onCancel}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}

function ErrorBubble({
  message,
  userMessageId,
  onAction,
  onOpenSettings,
}: {
  message: AssistantMessage;
  userMessageId: string | null;
  onAction: MessageListProps["onErrorAction"];
  onOpenSettings: () => void;
}) {
  const error = message.error!;
  const copy = getErrorCopy(error);
  const [showRaw, setShowRaw] = useState(false);
  const action = error.action;
  const actionLabelMap: Record<string, string> = {
    configure: "去配置",
    retry: "重试",
    compress: "压缩后重试",
    settings: "检查 Key",
    copy: "复制原文",
    text_only: "改用文本输入",
  };
  return (
    <div className={styles.assistantRow}>
      <div className={`${styles.avatar} ${styles.avatarError}`} aria-hidden>
        !
      </div>
      <div className={styles.assistantBody}>
        <div className={styles.errorCard} role="alert" data-testid="error-card">
          <div className={styles.errorTitle}>{copy.title}</div>
          <p className={styles.errorMessage}>{copy.message}</p>
          <div className={styles.errorActions}>
            {action && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  if (action === "configure" || action === "settings") onOpenSettings();
                  else onAction(action, message, userMessageId);
                }}
              >
                {actionLabelMap[action] ?? "继续"}
              </button>
            )}
            {error.raw && (
              <button type="button" className="btn btn-sm" onClick={() => setShowRaw((v) => !v)}>
                {showRaw ? "收起" : "查看原始响应"}
              </button>
            )}
          </div>
          {showRaw && error.raw && <pre className={styles.rawBlock}>{error.raw}</pre>}
        </div>
      </div>
    </div>
  );
}

export default function MessageList({
  session,
  settings,
  busy,
  onCopy,
  onExport,
  onExportCsv,
  onToggleCheck,
  onToggleAll,
  onEditEvent,
  onDeleteEvent,
  onAddEvent,
  onAnswerClarify,
  onRetry,
  onErrorAction,
  onCancel,
  onOpenSettings,
  duplicatesByMessage,
  supersededByMessage,
  conflictsByMessage,
  onWriteToCalendar,
  writingMessageId = null,
}: MessageListProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [session.messages.length, session.id]);

  const handleCopy = useCallback(
    async (message: AssistantMessage) => {
      onCopy(message);
      setCopiedId(message.id);
      setTimeout(() => setCopiedId((current) => (current === message.id ? null : current)), 2000);
    },
    [onCopy],
  );

  const handleExport = useCallback(
    async (message: AssistantMessage) => {
      setExportingId(message.id);
      try {
        await onExport(message);
      } finally {
        setExportingId(null);
      }
    },
    [onExport],
  );

  const previousUserId = useMemo(() => {
    const map = new Map<string, string | null>();
    let lastUserId: string | null = null;
    for (const message of session.messages) {
      if (message.role === "user") {
        lastUserId = message.id;
      } else {
        map.set(message.id, lastUserId);
      }
    }
    return map;
  }, [session.messages]);

  const configured = Boolean(settings.baseUrl && settings.apiKey && settings.model);

  return (
    <div className={styles.list}>
      {session.messages.map((message) => {
        if (message.role === "user") {
          const label = sourceLabel(message.source);
          return (
            <div key={message.id} className={styles.messageBlock}>
              <UserBubble text={message.text} images={message.images} />
              <div className={styles.timeRow}>
                {relativeTime(message.createdAt)}
                {label ? <span className={styles.sourceTag}> · 来源：{label}</span> : null}
              </div>
            </div>
          );
        }

        if (message.pending) {
          return (
            <div key={message.id} className={styles.messageBlock}>
              <PendingBubble message={message} onCancel={onCancel} />
            </div>
          );
        }

        if (message.kind === "error") {
          return (
            <div key={message.id} className={styles.messageBlock}>
              <ErrorBubble
                message={message}
                userMessageId={previousUserId.get(message.id) ?? null}
                onAction={onErrorAction}
                onOpenSettings={onOpenSettings}
              />
            </div>
          );
        }

        if (message.kind === "clarify" && message.clarify) {
          return (
            <div key={message.id} className={styles.messageBlock}>
              <div className={styles.assistantRow}>
                <div className={styles.avatar} aria-hidden>
                  AI
                </div>
                <div className={styles.assistantBody}>
                  <ClarifyBubble
                    clarify={message.clarify}
                    answeredLabel={message.answeredLabel}
                    disabled={busy || Boolean(message.answeredLabel)}
                    onAnswer={(option) => onAnswerClarify(message.id, option)}
                    onAnswerCustom={(value, label) =>
                      onAnswerClarify(message.id, { value, label })
                    }
                  />
                </div>
              </div>
            </div>
          );
        }

        if (message.kind === "events" && message.events) {
          const sourceIndexes = [...new Set(message.events.map((e) => e.imageIndex))]
            .filter((i) => i >= 0)
            .sort((a, b) => a - b);
          return (
            <div key={message.id} className={styles.messageBlock}>
              <div className={styles.assistantRow}>
                <div className={styles.avatar} aria-hidden>
                  AI
                </div>
                <div className={styles.assistantBody}>
                  {message.meta?.sample && (
                    <div className={styles.sampleBanner}>
                      <span className="badge badge-warn">示例结果</span>
                      <span>
                        配置 Key 后即可解析你自己的图片与文字。
                        <button type="button" className={styles.linkBtn} onClick={onOpenSettings}>
                          去配置 →
                        </button>
                      </span>
                    </div>
                  )}

                  <CalendarTable
                    events={message.events}
                    checkedIds={message.checkedIds ?? []}
                    note={message.note}
                    readOnly={Boolean(message.meta?.sample) || !configured}
                    showGroupHeaders={sourceIndexes.length > 1}
                    onToggleCheck={(eventId, checked) => onToggleCheck(message.id, eventId, checked)}
                    onToggleAll={(checked) => onToggleAll(message.id, checked)}
                    onEdit={(event) => onEditEvent(message.id, event)}
                    onDelete={(eventId) => onDeleteEvent(message.id, eventId)}
                    onAdd={() => onAddEvent(message.id)}
                    onExport={() => void handleExport(message)}
                    onExportCsv={() => onExportCsv(message)}
                    exporting={exportingId === message.id}
                    onCopyMarkdown={() => void handleCopy(message)}
                    copied={copiedId === message.id}
                    duplicates={duplicatesByMessage?.[message.id]}
                    superseded={supersededByMessage?.[message.id]}
                    conflicts={conflictsByMessage?.[message.id]}
                    onWriteToCalendar={
                      onWriteToCalendar ? () => onWriteToCalendar(message) : undefined
                    }
                    writing={writingMessageId === message.id}
                  />

                  <div className={styles.assistantMeta} data-testid="assistant-meta">
                    <span>
                      {message.meta
                        ? `${message.meta.model} · ${(message.meta.ms / 1000).toFixed(1)}s · ${
                            message.meta.attempts
                          } 次请求`
                        : ""}
                    </span>
                    <span className={styles.metaActions}>
                      {message.events.some((e) => e.sourceText) && (
                        <details className={styles.sourceDetails}>
                          <summary>查看识别原文</summary>
                          <ul>
                            {message.events
                              .filter((e) => e.sourceText)
                              .map((e) => (
                                <li key={e.id}>
                                  <strong>{e.title}</strong>
                                  {e.sourceText}
                                </li>
                              ))}
                          </ul>
                        </details>
                      )}
                      <button type="button" className={styles.linkBtn} onClick={() => void handleCopy(message)}>
                        {copiedId === message.id ? "已复制 Markdown" : "复制 Markdown"}
                      </button>
                    </span>
                  </div>
                </div>
              </div>
            </div>
          );
        }

        return null;
      })}
      <div ref={bottomRef} className={styles.bottomAnchor} />
    </div>
  );
}