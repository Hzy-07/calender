"use client";

/* ------------------------------------------------------------------ *
 * 设置对话框：模型服务 / 图片压缩 / 隐私说明 / 清除 Key
 * 规格：docs/web-demo-spec.md 5、6
 * ------------------------------------------------------------------ */

import { useEffect, useId, useRef, useState, type JSX, type MouseEvent } from "react";
import type { ImageLongEdge, Settings } from "@/lib/types";
import ModelField from "./ModelField";
import styles from "./SettingsDialog.module.css";

export interface SettingsCalendarOption {
  id: number;
  label: string;
  /** 本地日历（不需要账号）会带这个标记 */
  isLocal?: boolean;
}

export interface SettingsDialogProps {
  open: boolean;
  settings: Settings;
  onClose: () => void;
  onSave: (settings: Settings) => void;
  onClearKey: () => void;
  onTest: (settings: Settings) => Promise<{ ok: boolean; message: string }>;
  /** 壳内可写日历；缺省 = 浏览器环境，不显示「写入日历」区块 */
  calendarOptions?: SettingsCalendarOption[];
  calendarsLoading?: boolean;
  onReloadCalendars?: () => void;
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

const LONG_EDGE_OPTIONS: { value: ImageLongEdge; label: string }[] = [
  { value: 512, label: "长边 512px" },
  { value: 768, label: "长边 768px（推荐）" },
  { value: 1024, label: "长边 1024px" },
  { value: 0, label: "原图（不压缩）" },
];

const TEST_FAIL_FALLBACK = "连接失败，请检查 Base URL、API Key 与模型名。";

function parseLongEdge(raw: string): ImageLongEdge {
  const value = Number(raw);
  return value === 512 || value === 768 || value === 1024 ? value : 0;
}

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

export default function SettingsDialog({
  open,
  settings,
  onClose,
  onSave,
  onClearKey,
  onTest,
  calendarOptions,
  calendarsLoading = false,
  onReloadCalendars,
}: SettingsDialogProps): JSX.Element | null {
  const uid = useId();
  const baseUrlId = `${uid}-base-url`;
  const apiKeyId = `${uid}-api-key`;
  const modelId = `${uid}-model`;
  const longEdgeId = `${uid}-long-edge`;
  const calendarId = `${uid}-calendar`;
  const baseUrlErrId = `${uid}-base-url-error`;
  const apiKeyErrId = `${uid}-api-key-error`;
  const modelErrId = `${uid}-model-error`;

  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [model, setModel] = useState(settings.model);
  const [imageLongEdge, setImageLongEdge] = useState<ImageLongEdge>(settings.imageLongEdge);
  /** 0 = 自动；>0 = 指定日历 id */
  const [targetCalendarId, setTargetCalendarId] = useState<number>(settings.nativeCalendarId ?? 0);
  const [showKey, setShowKey] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const baseUrlRef = useRef<HTMLInputElement>(null);
  const apiKeyRef = useRef<HTMLInputElement>(null);
  const modelRef = useRef<HTMLInputElement>(null);
  const testSeq = useRef(0);

  /* 打开时用最新 settings 重置草稿 */
  useEffect(() => {
    if (!open) return;
    setBaseUrl(settings.baseUrl);
    setApiKey(settings.apiKey);
    setModel(settings.model);
    setImageLongEdge(settings.imageLongEdge);
    setTargetCalendarId(settings.nativeCalendarId ?? 0);
    setShowKey(false);
    setErrors({});
    setTesting(false);
    setTestResult(null);
    testSeq.current += 1;
    // settings 只在打开瞬间取值，避免父级重渲染打断输入
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /* Esc 关闭 + 焦点归还 + 背景滚动锁定 */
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
    const timer = window.setTimeout(() => baseUrlRef.current?.focus(), 0);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      window.clearTimeout(timer);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  function readSettings(): Settings {
    return {
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim(),
      model: model.trim(),
      imageLongEdge,
      nativeCalendarId: targetCalendarId > 0 ? targetCalendarId : null,
    };
  }

  function collectErrors(requireKey = true): FormErrors {
    const next: FormErrors = {};
    if (!baseUrl.trim()) next.baseUrl = "请填写 Base URL";
    if (requireKey && !apiKey.trim()) next.apiKey = "请填写 API Key";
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
    // 允许空 Key 保存：「清除 Key」后保存应回到未配置状态
    const nextErrors = collectErrors(false);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      focusFirstError(nextErrors);
      return;
    }
    setErrors({});
    onSave(readSettings());
  }

  function handleClearKey(): void {
    setApiKey("");
    setTestResult(null);
    setTesting(false);
    testSeq.current += 1;
    onClearKey();
  }

  function handleBackdropMouseDown(event: MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget) closeRef.current();
  }

  const hasKey = apiKey.trim().length > 0;

  return (
    <div
      className={`overlay ${styles.sheet}`}
      data-testid="settings-dialog"
      onMouseDown={handleBackdropMouseDown}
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
            设置
          </h2>
          <button
            type="button"
            className={styles.close}
            data-testid="settings-close"
            onClick={() => closeRef.current()}
            aria-label="关闭设置"
          >
            <CloseIcon />
          </button>
        </header>

        <div className={styles.body}>
          <section className={styles.section} aria-labelledby={`${uid}-section-model`}>
            <h3 id={`${uid}-section-model`} className={styles.sectionTitle}>
              模型服务
            </h3>

            <div className="field">
              <label htmlFor={baseUrlId}>Base URL</label>
              <input
                id={baseUrlId}
                ref={baseUrlRef}
                data-testid="settings-base-url"
                className={`input ${errors.baseUrl ? styles.invalid : ""}`}
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://api.deepseek.com/v1"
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
                  data-testid="settings-api-key"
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

            <ModelField
              inputId={modelId}
              testId="settings-model"
              baseUrl={baseUrl}
              apiKey={apiKey}
              value={model}
              inputRef={modelRef}
              error={errors.model}
              errorId={modelErrId}
              hintId={`${uid}-model-hint`}
              onChange={(value) => handleEdit("model", value)}
            />

            <div className={styles.statusRow}>
              <button
                type="button"
                className="btn"
                data-testid="settings-test"
                onClick={() => void handleTest()}
                disabled={testing}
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
                <p className={`hint ${styles.testHint}`}>用一个极小的文本请求验证连接。</p>
              )}
            </div>
          </section>

          <section className={styles.section} aria-labelledby={`${uid}-section-image`}>
            <h3 id={`${uid}-section-image`} className={styles.sectionTitle}>
              图片压缩
            </h3>
            <div className="field">
              <label htmlFor={longEdgeId}>压缩后长边</label>
              <select
                id={longEdgeId}
                className="select"
                data-testid="settings-long-edge"
                value={String(imageLongEdge)}
                onChange={(event) => setImageLongEdge(parseLongEdge(event.target.value))}
              >
                {LONG_EDGE_OPTIONS.map((option) => (
                  <option key={option.value} value={String(option.value)}>
                    {option.label}
                  </option>
                ))}
              </select>
              <p className="hint">
                上传前按长边等比缩放并输出 JPEG（质量 0.8）；压缩前后大小与耗时可在调试面板查看。
              </p>
            </div>
          </section>

          {calendarOptions ? (
            <section className={styles.section} aria-labelledby={`${uid}-section-calendar`}>
              <h3 id={`${uid}-section-calendar`} className={styles.sectionTitle}>
                写入日历
              </h3>
              <div className="field">
                <label htmlFor={calendarId}>目标日历</label>
                <div className={styles.calendarRow}>
                  <select
                    id={calendarId}
                    className="select"
                    data-testid="settings-calendar"
                    value={String(targetCalendarId)}
                    disabled={calendarsLoading}
                    onChange={(event) => setTargetCalendarId(Number(event.target.value) || 0)}
                  >
                    <option value="0">自动（有可写日历就用主日历，没有则新建本地日历）</option>
                    {calendarOptions.map((option) => (
                      <option key={option.id} value={String(option.id)}>
                        {option.label}
                        {option.isLocal ? "（本地）" : ""}
                      </option>
                    ))}
                  </select>
                  {onReloadCalendars ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid="settings-calendar-reload"
                      onClick={onReloadCalendars}
                      disabled={calendarsLoading}
                    >
                      {calendarsLoading ? "读取中…" : "刷新"}
                    </button>
                  ) : null}
                </div>
                <p className="hint">
                  「写入系统日历」会写到这里选的日历；选自动时，有可写日历就写主日历，一个都没有就自动新建
                  「日程 Agent」本地日历（不需要任何账号，也不依赖 Google 服务）。
                </p>
              </div>
            </section>
          ) : null}

          <section className={styles.section} aria-labelledby={`${uid}-section-privacy`}>
            <h3 id={`${uid}-section-privacy`} className={styles.sectionTitle}>
              隐私说明
            </h3>
            <ul className={styles.privacyList}>
              <li>API Key 仅保存在本机 localStorage（键名前缀 calendar-agent:）。</li>
              <li>图片与文本请求由浏览器直连你配置的模型服务商，本站不转发、不存储。</li>
              <li>清除浏览器站点数据会同时删除 Key 与本地会话记录。</li>
            </ul>
            <p className={`hint ${styles.debugHint}`}>调试面板仅在地址栏带 ?debug=1 时显示。</p>
          </section>

          <section className={styles.section} aria-labelledby={`${uid}-section-danger`}>
            <h3 id={`${uid}-section-danger`} className={styles.sectionTitle}>
              危险区
            </h3>
            <div className={styles.dangerRow}>
              <div className={styles.dangerText}>
                <p className={styles.dangerTitle}>清除 API Key</p>
                <p className="hint">
                  {hasKey
                    ? "仅清除本机 localStorage 中的 Key，不影响服务商账户与额度。"
                    : "当前未配置 Key，点击后仍会清理本机存储。"}
                </p>
              </div>
              <button
                type="button"
                className={`btn btn-danger btn-sm ${styles.dangerButton}`}
                data-testid="settings-clear-key"
                onClick={handleClearKey}
              >
                清除 Key
              </button>
            </div>
          </section>
        </div>

        <footer className={styles.footer}>
          <button type="button" className="btn btn-ghost" onClick={() => closeRef.current()}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-testid="settings-save"
            onClick={handleSave}
          >
            保存
          </button>
        </footer>
      </div>
    </div>
  );
}