"use client";

/* ------------------------------------------------------------------ *
 * 首启向导（1 屏）：Base URL / API Key / 模型名 → 测试连接 → 保存
 * 规格：docs/web-demo-spec.md 2.1、5
 * ------------------------------------------------------------------ */

import { useEffect, useId, useRef, useState, type JSX } from "react";
import type { Settings } from "@/lib/types";
import styles from "./OnboardingWizard.module.css";

export interface OnboardingWizardProps {
  open: boolean;
  initial: Settings;
  /** 保存并进入对话页 */
  onSave: (settings: Settings) => void;
  /** 使用示例结果（不配 Key 先逛） */
  onSkip: () => void;
  /** 测试连接：父级用 lib/llm.testConnection 实现 */
  onTest: (settings: Settings) => Promise<{ ok: boolean; message: string }>;
}

interface FormErrors {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
}

interface TestResult {
  ok: boolean;
  message: string;
}

type FieldKey = keyof FormErrors;

const TEST_FAIL_FALLBACK = "连接失败，请检查 Base URL、API Key 与模型名。";

function CheckIcon(): JSX.Element {
  return (
    <svg
      className={styles.statusIcon}
      width="14"
      height="14"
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

function CrossIcon(): JSX.Element {
  return (
    <svg
      className={styles.statusIcon}
      width="14"
      height="14"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="m7.2 7.2 5.6 5.6M12.8 7.2l-5.6 5.6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ShieldIcon(): JSX.Element {
  return (
    <svg
      className={styles.privacyIcon}
      width="15"
      height="15"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M10 2.5 4 4.7v5.1c0 3.4 2.5 6.3 6 7.7 3.5-1.4 6-4.3 6-7.7V4.7L10 2.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="m7.4 9.8 1.8 1.8 3.5-3.6"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function OnboardingWizard({
  open,
  initial,
  onSave,
  onSkip,
  onTest,
}: OnboardingWizardProps): JSX.Element | null {
  const uid = useId();
  const baseUrlId = `${uid}-base-url`;
  const apiKeyId = `${uid}-api-key`;
  const modelId = `${uid}-model`;
  const baseUrlErrId = `${uid}-base-url-error`;
  const apiKeyErrId = `${uid}-api-key-error`;
  const modelErrId = `${uid}-model-error`;

  const [baseUrl, setBaseUrl] = useState(initial.baseUrl);
  const [apiKey, setApiKey] = useState(initial.apiKey);
  const [model, setModel] = useState(initial.model);
  const [showKey, setShowKey] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const initialRef = useRef(initial);
  initialRef.current = initial;

  const baseUrlRef = useRef<HTMLInputElement>(null);
  const apiKeyRef = useRef<HTMLInputElement>(null);
  const modelRef = useRef<HTMLInputElement>(null);
  const testSeq = useRef(0);

  /* 打开时重置草稿（initial 只在打开瞬间取一次，避免父级重渲染打断输入） */
  useEffect(() => {
    if (!open) return;
    const s = initialRef.current;
    setBaseUrl(s.baseUrl);
    setApiKey(s.apiKey);
    setModel(s.model);
    setShowKey(false);
    setErrors({});
    setTesting(false);
    setTestResult(null);
    testSeq.current += 1;
  }, [open]);

  /* 打开时聚焦首个输入框，关闭时归还焦点 */
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const timer = window.setTimeout(() => baseUrlRef.current?.focus(), 0);
    return () => {
      window.clearTimeout(timer);
      previous?.focus?.();
    };
  }, [open]);

  /* 锁定背景滚动 */
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  if (!open) return null;

  function readSettings(): Settings {
    return {
      ...initialRef.current,
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim(),
      model: model.trim(),
    };
  }

  function collectErrors(): FormErrors {
    const next: FormErrors = {};
    if (!baseUrl.trim()) next.baseUrl = "请填写 Base URL";
    if (!apiKey.trim()) next.apiKey = "请填写 API Key";
    if (!model.trim()) next.model = "请填写模型名";
    return next;
  }

  function focusFirstError(next: FormErrors): void {
    if (next.baseUrl) baseUrlRef.current?.focus();
    else if (next.apiKey) apiKeyRef.current?.focus();
    else if (next.model) modelRef.current?.focus();
  }

  function clearFieldError(field: FieldKey): void {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function handleEdit(field: FieldKey, value: string): void {
    if (field === "baseUrl") setBaseUrl(value);
    else if (field === "apiKey") setApiKey(value);
    else setModel(value);
    clearFieldError(field);
    if (testResult) setTestResult(null);
  }

  async function handleTest(): Promise<void> {
    const nextErrors = collectErrors();
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setTestResult(null);
      focusFirstError(nextErrors);
      return;
    }
    setErrors({});
    const seq = testSeq.current + 1;
    testSeq.current = seq;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await onTest(readSettings());
      if (seq !== testSeq.current) return;
      const ok = Boolean(res.ok);
      setTestResult({
        ok,
        message: res.message.trim() || (ok ? "连接成功，模型可用。" : TEST_FAIL_FALLBACK),
      });
    } catch (error) {
      if (seq !== testSeq.current) return;
      const message =
        error instanceof Error && error.message.trim() ? error.message : TEST_FAIL_FALLBACK;
      setTestResult({ ok: false, message });
    } finally {
      if (seq === testSeq.current) setTesting(false);
    }
  }

  function handleSave(): void {
    const nextErrors = collectErrors();
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      focusFirstError(nextErrors);
      return;
    }
    setErrors({});
    onSave(readSettings());
  }

  const complete =
    baseUrl.trim().length > 0 && apiKey.trim().length > 0 && model.trim().length > 0;

  return (
    <div className={`overlay ${styles.sheet}`} data-testid="onboarding">
      <div
        className={`dialog ${styles.panel}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-title`}
        aria-describedby={`${uid}-desc`}
      >
        <header className={styles.header}>
          <span className={`badge badge-accent ${styles.eyebrow}`}>首次使用</span>
          <h2 id={`${uid}-title`} className={styles.title}>
            配置你的模型
          </h2>
          <p id={`${uid}-desc`} className={styles.subtitle}>
            自带 API Key（BYO Key）。请求由浏览器直接发往你填写的 Base URL，本站不经手。
          </p>
        </header>

        <div className={styles.body}>
          <div className="field">
            <label htmlFor={baseUrlId}>Base URL</label>
            <input
              id={baseUrlId}
              ref={baseUrlRef}
              data-testid="onboarding-base-url"
              className={`input ${styles.input} ${errors.baseUrl ? styles.invalid : ""}`}
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://api.xiaomimimo.com/v1"
              value={baseUrl}
              aria-invalid={errors.baseUrl ? true : undefined}
              aria-describedby={errors.baseUrl ? baseUrlErrId : `${uid}-base-url-hint`}
              onChange={(event) => handleEdit("baseUrl", event.target.value)}
            />
            {errors.baseUrl ? (
              <p id={baseUrlErrId} className={styles.errorText} role="alert">
                {errors.baseUrl}
              </p>
            ) : (
              <p id={`${uid}-base-url-hint`} className="hint">
                OpenAI 兼容接口地址，一般以 <code>/v1</code> 结尾。
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor={apiKeyId}>API Key</label>
            <div className={styles.keyRow}>
              <input
                id={apiKeyId}
                ref={apiKeyRef}
                data-testid="onboarding-api-key"
                className={`input ${styles.keyInput} ${errors.apiKey ? styles.invalid : ""}`}
                type={showKey ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                placeholder="sk-..."
                value={apiKey}
                aria-invalid={errors.apiKey ? true : undefined}
                aria-describedby={errors.apiKey ? apiKeyErrId : `${uid}-api-key-hint`}
                onChange={(event) => handleEdit("apiKey", event.target.value)}
              />
              <button
                type="button"
                className={styles.reveal}
                aria-pressed={showKey}
                aria-label={showKey ? "隐藏 API Key" : "显示 API Key"}
                onClick={() => setShowKey((prev) => !prev)}
              >
                {showKey ? "隐藏" : "显示"}
              </button>
            </div>
            {errors.apiKey ? (
              <p id={apiKeyErrId} className={styles.errorText} role="alert">
                {errors.apiKey}
              </p>
            ) : (
              <p id={`${uid}-api-key-hint`} className="hint">
                仅保存在本机浏览器（localStorage），不会上传到本站。
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor={modelId}>模型名</label>
            <input
              id={modelId}
              ref={modelRef}
              data-testid="onboarding-model"
              className={`input ${styles.input} ${errors.model ? styles.invalid : ""}`}
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder="mimo-2.6-flash"
              value={model}
              aria-invalid={errors.model ? true : undefined}
              aria-describedby={errors.model ? modelErrId : `${uid}-model-hint`}
              onChange={(event) => handleEdit("model", event.target.value)}
            />
            {errors.model ? (
              <p id={modelErrId} className={styles.errorText} role="alert">
                {errors.model}
              </p>
            ) : (
              <p id={`${uid}-model-hint`} className="hint">
                需支持图片输入（视觉/全模态），默认 mimo-2.6-flash。
              </p>
            )}
          </div>

          <div className={styles.statusRow}>
            <button
              type="button"
              className="btn"
              data-testid="onboarding-test"
              onClick={() => void handleTest()}
              disabled={testing || !complete}
            >
              {testing ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  测试中…
                </>
              ) : (
                "测试连接"
              )}
            </button>
            {testResult ? (
              <p
                role="status"
                aria-live="polite"
                className={testResult.ok ? styles.statusOk : styles.statusError}
              >
                {testResult.ok ? <CheckIcon /> : <CrossIcon />}
                <span>{testResult.message}</span>
              </p>
            ) : (
              <p className={`hint ${styles.testHint}`}>
                {complete ? "可选：保存前先验证 Key 是否可用。" : "填完三项后可测试连接。"}
              </p>
            )}
          </div>

          <div className={styles.privacyNote}>
            <ShieldIcon />
            <p className={styles.privacyText}>
              Key 只存本机；图片与文本直连你配置的模型服务商，本站不转发、不存储。
            </p>
          </div>
        </div>

        <footer className={styles.footer}>
          <div className={styles.actions}>
            <button
              type="button"
              className="btn btn-primary"
              data-testid="onboarding-save"
              onClick={handleSave}
            >
              保存并开始
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              data-testid="onboarding-skip"
              onClick={onSkip}
            >
              先看示例
            </button>
          </div>
          <p className={styles.footnote}>
            M0 不弹第三方告知，公网演示前会补齐；图片会直接发送给你配置的模型服务商。
          </p>
        </footer>
      </div>
    </div>
  );
}