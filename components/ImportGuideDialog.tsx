"use client";

/* ------------------------------------------------------------------ *
 * 导出后的导入指引弹窗：Android / iOS / Google Calendar / Outlook
 * 规格：docs/web-demo-spec.md 7
 * ------------------------------------------------------------------ */

import { useEffect, useId, useRef, useState, type JSX, type MouseEvent } from "react";
import styles from "./ImportGuideDialog.module.css";

export interface ImportGuideDialogProps {
  open: boolean;
  fileName: string;
  onClose: () => void;
  /** 导出失败时的复制兜底（可空实现由父级给） */
  onCopyFallback: () => void;
}

interface ImportPath {
  platform: string;
  steps: string;
}

const IMPORT_PATHS: ImportPath[] = [
  {
    platform: "Android",
    steps: "打开「文件管理器」→ 找到下载的 .ics 文件 → 点开 → 选择用日历应用打开。",
  },
  {
    platform: "iOS",
    steps: "在「邮件」或「文件」App 中点击 .ics 附件 → 点击「添加到日历」。",
  },
  {
    platform: "Google Calendar",
    steps: "打开设置 → 导入和导出 → 选择文件 → 选择下载的 .ics → 导入。",
  },
  {
    platform: "Outlook",
    steps: "文件 → 打开和导出 → 导入/导出 → 导入 iCalendar（.ics）→ 选择文件。",
  },
];

type CopyState = "idle" | "ok" | "fail";

function CheckIcon(): JSX.Element {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.7" />
      <path
        d="M7.8 12.2 10.7 15l5.5-5.9"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FileIcon(): JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="M5.5 2.8h6L15 6.3v10.9H5.5V2.8Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M11.3 2.9v3.6h3.5" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function CloseIcon(): JSX.Element {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="m5.5 5.5 9 9m0-9-9 9"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function ImportGuideDialog({
  open,
  fileName,
  onClose,
  onCopyFallback,
}: ImportGuideDialogProps): JSX.Element | null {
  const uid = useId();
  const [copyState, setCopyState] = useState<CopyState>("idle");

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const copyFallbackRef = useRef(onCopyFallback);
  copyFallbackRef.current = onCopyFallback;
  const doneRef = useRef<HTMLButtonElement>(null);

  const displayName = fileName.trim() || "calendar-agent-YYYYMMDD.ics";

  /* 打开时重置复制状态 */
  useEffect(() => {
    if (!open) return;
    setCopyState("idle");
  }, [open]);

  /* 焦点 + Esc + 背景滚动锁定 */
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
    const timer = window.setTimeout(() => doneRef.current?.focus(), 0);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      window.clearTimeout(timer);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, [open]);

  /* 复制反馈 2 秒后复位 */
  useEffect(() => {
    if (copyState === "idle") return;
    const timer = window.setTimeout(() => setCopyState("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  if (!open) return null;

  function buildGuideText(): string {
    const lines = IMPORT_PATHS.map(
      (item, index) => `${index + 1}. ${item.platform}：${item.steps}`,
    );
    return [`已导出日历文件：${displayName}`, "", "导入方式：", ...lines].join("\n");
  }

  async function handleCopy(): Promise<void> {
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard) {
        throw new Error("clipboard unavailable");
      }
      await navigator.clipboard.writeText(buildGuideText());
      setCopyState("ok");
    } catch {
      setCopyState("fail");
      copyFallbackRef.current();
    }
  }

  function handleBackdropMouseDown(event: MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget) closeRef.current();
  }

  return (
    <div
      className={`overlay ${styles.sheet}`}
      data-testid="import-guide"
      onMouseDown={handleBackdropMouseDown}
    >
      <div
        className={`dialog ${styles.panel}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-title`}
        aria-describedby={`${uid}-desc`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className={styles.header}>
          <span className={styles.iconWrap}>
            <CheckIcon />
          </span>
          <div className={styles.headingText}>
            <h2 id={`${uid}-title`} className={styles.title}>
              文件已下载
            </h2>
            <p id={`${uid}-desc`} className={styles.subtitle}>
              在系统日历中导入 .ics，即可看到刚勾选的日程。
            </p>
          </div>
          <button
            type="button"
            className={styles.close}
            data-testid="import-guide-close"
            onClick={() => closeRef.current()}
            aria-label="关闭导入指引"
          >
            <CloseIcon />
          </button>
        </header>

        <div className={styles.body}>
          <div className={styles.fileBox}>
            <FileIcon />
            <code className={styles.fileName} title={displayName}>
              {displayName}
            </code>
          </div>

          <p className={styles.sectionLabel}>选择你的平台导入：</p>
          <ol className={styles.paths}>
            {IMPORT_PATHS.map((item) => (
              <li key={item.platform} className={styles.pathItem}>
                <span className={styles.platform}>{item.platform}</span>
                <span className={styles.steps}>{item.steps}</span>
              </li>
            ))}
          </ol>
        </div>

        <footer className={styles.footer}>
          <button type="button" className="btn btn-ghost" onClick={() => void handleCopy()}>
            {copyState === "ok"
              ? "已复制导入说明"
              : copyState === "fail"
                ? "复制失败"
                : "复制导入说明"}
          </button>
          <button
            type="button"
            ref={doneRef}
            className="btn btn-primary"
            onClick={() => closeRef.current()}
          >
            知道了
          </button>
        </footer>
      </div>
    </div>
  );
}