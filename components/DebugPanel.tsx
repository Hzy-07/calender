"use client";

/* ------------------------------------------------------------------ *
 * 调试面板（仅 ?debug=1 时由父级渲染）：右下角可折叠浮层
 * 规格：docs/web-demo-spec.md 6、10
 * ------------------------------------------------------------------ */

import { useEffect, useId, useState, type JSX } from "react";
import type { DebugEntry } from "@/lib/types";
import styles from "./DebugPanel.module.css";

export interface DebugPanelProps {
  entries: DebugEntry[];
  onClear: () => void;
}

const MAX_ENTRIES = 300;

type CopyState = "idle" | "ok" | "fail";

function formatTime(at: number): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "--:--:--";
  const pad = (value: number, length = 2): string => String(value).padStart(length, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(
    date.getMilliseconds(),
    3,
  )}`;
}

function formatIso(at: number): string | undefined {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function BugIcon(): JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="M6.5 8.2a3.5 3.5 0 0 1 7 0v3.1a3.5 3.5 0 0 1-7 0V8.2Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M6.5 9.2H4.2M6.5 12l-2 1.4M13.5 9.2h2.3M13.5 12l2 1.4M10 4.6V3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CloseIcon(): JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="m5.5 5.5 9 9m0-9-9 9"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function DebugPanel({ entries, onClear }: DebugPanelProps): JSX.Element {
  const uid = useId();
  const listId = `${uid}-debug-list`;
  const [expanded, setExpanded] = useState(false);
  const [copyState, setCopyState] = useState<CopyState>("idle");

  useEffect(() => {
    if (copyState === "idle") return;
    const timer = window.setTimeout(() => setCopyState("idle"), 1800);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  const visible = entries.slice(-MAX_ENTRIES).reverse();
  const hiddenCount = entries.length - visible.length;

  async function handleCopy(): Promise<void> {
    const text = JSON.stringify(entries, null, 2);
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard) {
        throw new Error("clipboard unavailable");
      }
      await navigator.clipboard.writeText(text);
      setCopyState("ok");
    } catch {
      setCopyState("fail");
    }
  }

  if (!expanded) {
    return (
      <button
        type="button"
        className={styles.toggle}
        data-testid="debug-panel"
        onClick={() => setExpanded(true)}
        aria-expanded={false}
        aria-controls={listId}
        aria-label="打开调试面板"
      >
        <BugIcon />
        <span>调试</span>
        {entries.length > 0 ? (
          <span className={styles.badge}>{entries.length > 99 ? "99+" : entries.length}</span>
        ) : null}
      </button>
    );
  }

  return (
    <section className={styles.panel} aria-label="调试面板" data-testid="debug-panel">
      <header className={styles.header}>
        <span className={styles.heading}>调试面板</span>
        <span className={styles.count}>共 {entries.length} 条</span>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.headerButton}
            onClick={() => void handleCopy()}
            disabled={entries.length === 0}
          >
            {copyState === "ok" ? "已复制" : copyState === "fail" ? "复制失败" : "复制 JSON"}
          </button>
          <button
            type="button"
            className={styles.headerButton}
            onClick={onClear}
            disabled={entries.length === 0}
          >
            清空
          </button>
          <button
            type="button"
            className={styles.collapse}
            onClick={() => setExpanded(false)}
            aria-expanded={true}
            aria-controls={listId}
            aria-label="收起调试面板"
          >
            <CloseIcon />
          </button>
        </div>
      </header>

      <div id={listId} className={styles.list} role="log" aria-label="调试记录">
        {visible.length === 0 ? (
          <p className={styles.empty}>暂无调试记录</p>
        ) : (
          visible.map((entry) => (
            <div key={entry.id} className={styles.entry}>
              <div className={styles.entryHead}>
                <time className={styles.time} dateTime={formatIso(entry.at)}>
                  {formatTime(entry.at)}
                </time>
                <span className={styles.label}>{entry.label}</span>
              </div>
              {entry.detail ? <pre className={styles.detail}>{entry.detail}</pre> : null}
            </div>
          ))
        )}
      </div>

      <footer className={styles.footer}>
        {hiddenCount > 0 ? `仅显示最近 ${MAX_ENTRIES} 条（已隐藏 ${hiddenCount} 条）` : "最新记录在最上方"}
      </footer>
    </section>
  );
}