"use client";

/* ------------------------------------------------------------------ *
 * 轻提示 Toast：底部居中浮层，默认 4.2s 自动关闭
 * 规格：docs/web-demo-spec.md 2.4、7
 * ------------------------------------------------------------------ */

import { useEffect, useRef, type JSX } from "react";
import styles from "./Toast.module.css";

export interface ToastItem {
  id: string;
  message: string;
  kind?: "info" | "success" | "error";
  actionLabel?: string;
  onAction?: () => void;
}

export interface ToastProps {
  toast: ToastItem | null;
  onClose: () => void;
  /** 默认 4200ms，0 表示不自动关闭 */
  duration?: number;
}

const DEFAULT_DURATION = 4200;

function InfoIcon(): JSX.Element {
  return (
    <svg
      className={styles.icon}
      width="16"
      height="16"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.6" />
      <path d="M10 9v4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="10" cy="6.6" r="1.05" fill="currentColor" />
    </svg>
  );
}

function SuccessIcon(): JSX.Element {
  return (
    <svg
      className={styles.icon}
      width="16"
      height="16"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M6.4 10.2 8.8 12.6 13.6 7.4"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ErrorIcon(): JSX.Element {
  return (
    <svg
      className={styles.icon}
      width="16"
      height="16"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.6" />
      <path d="M10 6v5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="10" cy="13.7" r="1.05" fill="currentColor" />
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

export default function Toast({
  toast,
  onClose,
  duration = DEFAULT_DURATION,
}: ToastProps): JSX.Element | null {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const toastId = toast?.id ?? null;

  useEffect(() => {
    if (toastId === null || duration <= 0) return;
    const timer = window.setTimeout(() => onCloseRef.current(), duration);
    return () => window.clearTimeout(timer);
  }, [toastId, duration]);

  if (!toast) return null;

  const kind = toast.kind ?? "info";
  const isError = kind === "error";

  return (
    <div className={styles.wrap} data-testid="toast">
      <div
        key={toast.id}
        className={`${styles.toast} ${styles[kind]}`}
        role={isError ? "alert" : "status"}
        aria-live={isError ? "assertive" : "polite"}
      >
        {kind === "success" ? <SuccessIcon /> : isError ? <ErrorIcon /> : <InfoIcon />}
        <p className={styles.message}>{toast.message}</p>
        {toast.actionLabel ? (
          <button
            type="button"
            className={styles.action}
            onClick={() => toast.onAction?.()}
          >
            {toast.actionLabel}
          </button>
        ) : null}
        <button type="button" className={styles.close} onClick={onClose} aria-label="关闭提示">
          <CloseIcon />
        </button>
      </div>
    </div>
  );
}