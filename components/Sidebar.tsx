"use client";

import type { ChatSession } from "@/lib/types";
import styles from "./Sidebar.module.css";

interface SidebarProps {
  sessions: ChatSession[];
  activeSessionId: string | null;
  configured: boolean;
  model: string;
  open: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

function formatRelative(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  const date = new Date(timestamp);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export default function Sidebar({
  sessions,
  activeSessionId,
  configured,
  model,
  open,
  onSelect,
  onNew,
  onDelete,
  onOpenSettings,
  onClose,
}: SidebarProps) {
  return (
    <>
      <div
        className={`${styles.scrim} ${open ? styles.scrimVisible : ""}`}
        onClick={onClose}
        aria-hidden
      />
      <aside className={`${styles.sidebar} ${open ? styles.open : ""}`}>
        <div className={styles.brand}>
          <div className={styles.logo} aria-hidden>
            日
          </div>
          <div className={styles.brandText}>
            <strong>日程 Agent</strong>
            <span>Web demo · M0</span>
          </div>
          <button
            type="button"
            className={`btn btn-icon btn-ghost ${styles.close}`}
            aria-label="关闭侧栏"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <button type="button" className={`btn btn-primary ${styles.newChat}`} data-testid="new-chat" onClick={onNew}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="M12 5v14M5 12h14"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
          新建对话
        </button>

        <div className={styles.listLabel}>最近对话</div>
        <nav className={styles.list} aria-label="会话列表">
          {sessions.length === 0 && <div className={styles.empty}>还没有对话，发一张截图试试</div>}
          {sessions.map((session) => {
            const active = session.id === activeSessionId;
            const last = session.messages[session.messages.length - 1];
            return (
              <div
                key={session.id}
                className={`${styles.item} ${active ? styles.active : ""}`}
              >
                <button
                  type="button"
                  className={styles.itemMain}
                  onClick={() => {
                    onSelect(session.id);
                    onClose();
                  }}
                  title={session.title}
                >
                  <span className={styles.itemTitle}>{session.title || "新对话"}</span>
                  <span className={styles.itemMeta}>
                    {formatRelative(session.updatedAt)}
                    {last?.role === "assistant" && last.kind === "events"
                      ? ` · ${last.events?.length ?? 0} 条`
                      : ""}
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.itemDelete}
                  aria-label={`删除会话 ${session.title}`}
                  title="删除对话"
                  onClick={() => onDelete(session.id)}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
                    <path
                      d="M5 7h14M10 11v6M14 11v6M8 7l1-2h6l1 2m-9 0 1 13h8l1-13"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </div>
            );
          })}
        </nav>

        <div className={styles.footer}>
          <div className={styles.modelRow}>
            <span className={`badge ${configured ? "badge-success" : "badge-warn"}`}>
              {configured ? "已配置 Key" : "未配置 Key"}
            </span>
            <span className={styles.model} title={model}>
              {configured ? model : "示例模式"}
            </span>
          </div>
          <button type="button" className={styles.settingsBtn} onClick={onOpenSettings}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path
                d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <path
                d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.9 19.3a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.7 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.7 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.7h.09A1.7 1.7 0 0 0 10.12 3.14V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9c.26.62.87 1.03 1.56 1.03H21a2 2 0 1 1 0 4h-.09A1.7 1.7 0 0 0 19.4 15Z"
                stroke="currentColor"
                strokeWidth="1.3"
              />
            </svg>
            设置
          </button>
          <p className={styles.privacy}>
            Key 只存本机，请求由浏览器直连你配置的模型服务商。
          </p>
        </div>
      </aside>
    </>
  );
}