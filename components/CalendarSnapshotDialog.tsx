"use client";

/* ------------------------------------------------------------------ *
 * 日历快照对话框（读日历适配器 · Web 侧）
 *
 * 浏览器读不到系统日历，所以「写之前先读日历」在 Web demo 里退化为：
 * 用户从系统日历导出 .ics → 导入本页 → 解析结果自动与快照查重。
 * 文件只在本机 FileReader 里解析，不经过任何服务器。
 * 设计依据：docs/input-routes.md 第 5 节
 * ------------------------------------------------------------------ */

import { useEffect, useId, useRef, useState, type JSX } from "react";
import type { CalendarSnapshot } from "@/lib/types";
import { parseIcsEvents } from "@/lib/ics-import";
import styles from "./CalendarSnapshotDialog.module.css";

export interface CalendarSnapshotDialogProps {
  open: boolean;
  snapshot: CalendarSnapshot | null;
  onClose: () => void;
  onImport: (snapshot: CalendarSnapshot) => void;
  onClear: () => void;
}

function CloseIcon(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="m5 5 10 10M15 5 5 15"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function formatImportedAt(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "—";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export default function CalendarSnapshotDialog({
  open,
  snapshot,
  onClose,
  onImport,
  onClear,
}: CalendarSnapshotDialogProps): JSX.Element | null {
  const uid = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    setParsing(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  const handleFile = async (file: File): Promise<void> => {
    setError(null);
    setNotice(null);
    setParsing(true);
    try {
      const text = await file.text();
      const result = parseIcsEvents(text);
      if (result.events.length === 0) {
        setError(
          result.skipped > 0
            ? `文件里 ${result.skipped} 条日程都缺少可解析的开始时间，换一个由系统日历导出的 .ics 再试。`
            : "没有在文件里找到 VEVENT，请确认这是系统日历导出的 .ics 文件。",
        );
        return;
      }
      onImport({
        fileName: file.name,
        importedAt: Date.now(),
        events: result.events,
      });
      setNotice(
        `已导入 ${result.events.length} 条日历事件${
          result.skipped > 0 ? `（跳过 ${result.skipped} 条无法解析的）` : ""
        }。之后每次解析都会先与它查重。`,
      );
    } catch (readError) {
      setError(readError instanceof Error ? readError.message : "读取文件失败");
    } finally {
      setParsing(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div
      className={`overlay ${styles.sheet}`}
      data-testid="calendar-snapshot-dialog"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={`dialog ${styles.panel}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-title`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className={styles.header}>
          <h2 id={`${uid}-title`} className={styles.title}>
            日历快照 · 写前查重
          </h2>
          <button
            type="button"
            className={styles.close}
            onClick={onClose}
            aria-label="关闭日历快照"
          >
            <CloseIcon />
          </button>
        </header>

        <div className={styles.body}>
          <p className={styles.lead}>
            写日历之前先读日历，避免重复添加。浏览器读不到系统日历，请先从系统日历
            <strong>导出 .ics</strong>（Google 日历：设置 → 导入/导出；手机系统日历：导出到文件），
            再把文件导入这里。文件只在本机解析，不上传。
          </p>

          <input
            ref={fileRef}
            type="file"
            accept=".ics,text/calendar"
            hidden
            data-testid="calendar-snapshot-input"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void handleFile(file);
            }}
          />

          <div className={styles.actions}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={parsing}
              data-testid="calendar-snapshot-import"
              onClick={() => fileRef.current?.click()}
            >
              {parsing ? "正在解析…" : snapshot ? "重新导入 .ics" : "导入 .ics 快照"}
            </button>
            {snapshot ? (
              <button
                type="button"
                className="btn btn-ghost"
                data-testid="calendar-snapshot-clear"
                onClick={() => {
                  onClear();
                  setNotice(null);
                  setError(null);
                }}
              >
                清除快照
              </button>
            ) : null}
          </div>

          {error ? (
            <p className={styles.error} role="alert">
              {error}
            </p>
          ) : null}
          {notice ? (
            <p className={styles.notice} role="status">
              {notice}
            </p>
          ) : null}

          {snapshot ? (
            <section className={styles.current}>
              <div className={styles.currentHead}>
                <span className="badge badge-success">
                  已读入 {snapshot.events.length} 条
                </span>
                <span className={styles.currentMeta}>
                  {snapshot.fileName} · {formatImportedAt(snapshot.importedAt)}
                </span>
              </div>
              <ul className={styles.list}>
                {snapshot.events.slice(0, 8).map((event) => (
                  <li key={`${event.uid}-${event.startAt}`}>
                    <span className={styles.listTitle}>{event.title}</span>
                    <span className={styles.listTime}>{event.startAt.replace("T", " ")}</span>
                  </li>
                ))}
              </ul>
              {snapshot.events.length > 8 ? (
                <p className={styles.more}>……共 {snapshot.events.length} 条</p>
              ) : null}
              <p className={styles.tip}>
                查重规则：标题相似度 ≥86% 且开始时间相差 ≤5 分钟；全天事件按同日判定；重复日程按
                RRULE 的发生序列判定。命中后该行标「已存在」，导出时自动跳过。
              </p>
            </section>
          ) : (
            <p className={styles.empty}>
              还没有日历快照。没有快照时仍可正常解析与导出，只是不做查重。
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
