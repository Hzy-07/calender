"use client";

/* ------------------------------------------------------------------ *
 * 导出评测 CSV：把解析结果拍平成 eval/evaluate.py 认的 predictions 表
 * 规格：eval/SPEC.md、eval/README.md
 * ------------------------------------------------------------------ */

import { useEffect, useId, useRef, useState, type JSX, type MouseEvent } from "react";

import { formatSampleId, parseSampleId, validateSampleId } from "@/lib/eval-export";

import styles from "./EvalExportDialog.module.css";

export type EvalExportScope = "message" | "session";

export interface EvalExportConfirm {
  sampleId: string;
  scope: EvalExportScope;
}

export interface EvalExportDialogProps {
  open: boolean;
  /** 按钮所在的这次解析里有多少条事件 */
  messageEventCount: number;
  /** 本会话里真正产出过事件的解析次数 */
  sessionSampleCount: number;
  /** 上次导出后自动 +1 的编号 */
  defaultSampleId: string;
  onClose: () => void;
  onConfirm: (options: EvalExportConfirm) => void;
}

export default function EvalExportDialog({
  open,
  messageEventCount,
  sessionSampleCount,
  defaultSampleId,
  onClose,
  onConfirm,
}: EvalExportDialogProps): JSX.Element | null {
  const titleId = useId();
  const sampleInputId = useId();
  const scopeMessageId = useId();
  const scopeSessionId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const [sampleId, setSampleId] = useState(defaultSampleId);
  const [scope, setScope] = useState<EvalExportScope>("message");
  const [error, setError] = useState<string | null>(null);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  /* 每次打开都回到「本次解析 + 推荐编号」，避免沿用上一次的选择 */
  useEffect(() => {
    if (!open) return;
    setSampleId(defaultSampleId);
    setScope("message");
    setError(null);
  }, [open, defaultSampleId]);

  /* 焦点 + Esc + 背景滚动锁定（与站内其它弹窗一致） */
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
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      window.clearTimeout(timer);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const sessionStart = parseSampleId(sampleId);
  const sessionBase = sessionStart ?? 1;
  const sessionRange =
    sessionSampleCount <= 1
      ? formatSampleId(sessionBase)
      : `${formatSampleId(sessionBase)} – ${formatSampleId(sessionBase + sessionSampleCount - 1)}`;

  function handleSubmit(): void {
    const invalid = validateSampleId(sampleId);
    if (invalid) {
      setError(invalid);
      inputRef.current?.focus();
      return;
    }
    if (scope === "session" && sampleStartMissing()) {
      setError("批量导出请用 S0001 形式的起始编号，才能顺序编排");
      inputRef.current?.focus();
      return;
    }
    onConfirm({ sampleId: sampleId.trim(), scope });
  }

  function sampleStartMissing(): boolean {
    return parseSampleId(sampleId) === null;
  }

  function handleBackdropMouseDown(event: MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget) closeRef.current();
  }

  const canExportMessage = messageEventCount > 0;
  const canExportSession = sessionSampleCount > 0;

  return (
    <div className="overlay" data-testid="eval-export" onMouseDown={handleBackdropMouseDown}>
      <div className={`dialog ${styles.panel}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            导出评测 CSV
          </h2>
          <p className={styles.subtitle}>
            一行一条解析结果，列对齐 <code>eval/evaluate.py</code>：sample_id, title, start, end, all_day,
            location。时间按事件时区写成 <code>YYYY-MM-DD HH:MM</code>，全天只写日期。
          </p>
        </header>

        <div className={styles.body}>
          <fieldset className={styles.fieldset}>
            <legend className={styles.legend}>导出范围</legend>

            <label className={styles.option} htmlFor={scopeMessageId}>
              <input
                id={scopeMessageId}
                type="radio"
                name="eval-scope"
                value="message"
                checked={scope === "message"}
                onChange={() => {
                  setScope("message");
                  setError(null);
                }}
                disabled={!canExportMessage}
              />
              <span>
                本次解析
                <span className={styles.optionMeta}>
                  {canExportMessage ? `${messageEventCount} 条事件` : "这次没有解析出事件"}
                </span>
              </span>
            </label>

            {sessionSampleCount > 1 ? (
              <label className={styles.option} htmlFor={scopeSessionId}>
                <input
                  id={scopeSessionId}
                  type="radio"
                  name="eval-scope"
                  value="session"
                  checked={scope === "session"}
                  onChange={() => {
                    setScope("session");
                    setError(null);
                  }}
                  disabled={!canExportSession}
                />
                <span>
                  本会话全部
                  <span className={styles.optionMeta}>
                    共 {sessionSampleCount} 次解析，按顺序编号 {sessionRange}
                  </span>
                </span>
              </label>
            ) : null}
          </fieldset>

          <div className={styles.field}>
            <label htmlFor={sampleInputId}>
              {scope === "session" ? "起始编号" : "sample_id"}
              <span className={styles.fieldHint}>
                {scope === "session"
                  ? "必须和 labels 里的编号对得上"
                  : "对应 eval/labels_dev.csv 里的编号"}
              </span>
            </label>
            <input
              id={sampleInputId}
              ref={inputRef}
              className="input"
              value={sampleId}
              spellCheck={false}
              autoComplete="off"
              inputMode="text"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${sampleInputId}-error` : undefined}
              onChange={(event) => {
                setSampleId(event.target.value);
                setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleSubmit();
                }
              }}
            />
            {error ? (
              <p id={`${sampleInputId}-error`} className={styles.error} role="alert">
                {error}
              </p>
            ) : (
              <p className={styles.help}>
                下载后直接对拍：<code>python eval/evaluate.py --labels eval/labels_dev.csv --pred 下载的文件.csv</code>
              </p>
            )}
          </div>

          <p className={styles.tip}>
            导出的是模型抽出来的全部事件，<strong>不看勾选状态</strong>——查重和取消勾选是后处理，
            算进指标会让数字虚高。
          </p>
        </div>

        <footer className={styles.footer}>
          <button type="button" className="btn" onClick={() => closeRef.current()}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleSubmit}
            disabled={scope === "session" ? !canExportSession : !canExportMessage}
          >
            下载 CSV
          </button>
        </footer>
      </div>
    </div>
  );
}
