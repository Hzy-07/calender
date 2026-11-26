"use client";

/* ------------------------------------------------------------------ *
 * 通知收件箱：列出 Windows 采集到的系统通知，点「解析」直接送进对话
 * 数据来自本机桥 scripts/win/notify-bridge.mjs
 * ------------------------------------------------------------------ */

import { useEffect, useId, useRef, type JSX, type MouseEvent } from "react";

import type { WinNotification } from "@/lib/win-notifications";
import { notificationText } from "@/lib/win-notifications";

import styles from "./NotificationInbox.module.css";

export interface NotificationInboxProps {
  open: boolean;
  /** 桥是否在线；false 时提示先启动采集 */
  bridgeUp: boolean;
  items: WinNotification[];
  /** 已处理过的通知 id（点过解析的） */
  handledIds: ReadonlySet<string>;
  /** 新通知命中时间线索时自动解析 */
  autoParse: boolean;
  onToggleAutoParse: (next: boolean) => void;
  onClose: () => void;
  onParse: (item: WinNotification) => void;
  onRefresh: () => void;
}

function formatTime(at: number): string {
  if (!at) return "—";
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "—";
  const today = new Date();
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return sameDay ? `今天 ${time}` : `${date.getMonth() + 1}/${date.getDate()} ${time}`;
}

export default function NotificationInbox({
  open,
  bridgeUp,
  items,
  handledIds,
  autoParse,
  onToggleAutoParse,
  onClose,
  onParse,
  onRefresh,
}: NotificationInboxProps): JSX.Element | null {
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      closeRef.current();
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  function handleBackdropMouseDown(event: MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget) closeRef.current();
  }

  return (
    <div className="overlay" data-testid="notification-inbox" onMouseDown={handleBackdropMouseDown}>
      <div className={`dialog ${styles.panel}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className={styles.header}>
          <div>
            <h2 id={titleId} className={styles.title}>
              通知收件箱
            </h2>
            <p className={styles.subtitle}>
              从 Windows 通知中心采集；点「解析」会把标题和正文直接发给模型变成日程表。
            </p>
          </div>
          <div className={styles.headerActions}>
            <button type="button" className="btn btn-sm" onClick={onRefresh}>
              刷新
            </button>
            <button type="button" className="btn btn-sm" onClick={() => closeRef.current()}>
              关闭
            </button>
          </div>
        </header>

        <label className={styles.autoRow}>
          <input
            type="checkbox"
            checked={autoParse}
            onChange={(event) => onToggleAutoParse(event.target.checked)}
          />
          <span>
            自动解析新通知
            <span className={styles.autoHint}>
              只在正文命中时间线索（如「11月29日 23:59」「下周三」「截止」）时才调用模型
            </span>
          </span>
        </label>

        {!bridgeUp ? (
          <div className={styles.empty}>
            <p>通知桥没有在运行。</p>
            <p className={styles.hint}>
              双击项目根目录的 <code>启动通知采集.bat</code>，再点「刷新」。
            </p>
          </div>
        ) : items.length === 0 ? (
          <div className={styles.empty}>
            <p>还没有采到通知。</p>
            <p className={styles.hint}>保持采集窗口运行，收到 QQ / 微信消息后会出现在这里。</p>
          </div>
        ) : (
          <ul className={styles.list}>
            {items.map((item) => {
              const text = notificationText(item);
              const handled = handledIds.has(item.id);
              return (
                <li key={item.id} className={styles.row} data-testid="notification-row">
                  <div className={styles.rowHead}>
                    <span className={styles.app}>{item.app}</span>
                    <span className={styles.time}>{formatTime(item.at)}</span>
                    {handled ? <span className={styles.handled}>已解析</span> : null}
                  </div>
                  {item.title ? <p className={styles.rowTitle}>{item.title}</p> : null}
                  {item.body ? <p className={styles.rowBody}>{item.body}</p> : null}
                  <div className={styles.rowFoot}>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={!text || handled}
                      onClick={() => onParse(item)}
                    >
                      {handled ? "已送进对话" : "解析成日程"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
