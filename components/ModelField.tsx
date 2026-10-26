"use client";

/* ------------------------------------------------------------------ *
 * 模型名字段：从 Base URL 拉取 /models，供下拉选择，也允许手动填写
 * 口径照搬 NextChat v2.16.1 的 models()：GET {baseUrl}/models → data[].id
 * ------------------------------------------------------------------ */

import { useEffect, useId, useRef, useState, type JSX, type RefObject } from "react";
import { listModels, type ModelInfo } from "@/lib/models";
import type { UiError } from "@/lib/types";
import styles from "./ModelField.module.css";

export interface ModelFieldProps {
  inputId: string;
  /** E2E / 单测锚点，如 onboarding-model */
  testId: string;
  baseUrl: string;
  apiKey: string;
  value: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** 校验错误文案 */
  error?: string;
  errorId?: string;
  hintId: string;
  onChange: (value: string) => void;
}

interface FetchState {
  status: "idle" | "loading" | "done" | "error";
  models: ModelInfo[];
  message: string;
  /** 已拉取对应的 baseUrl + apiKey 签名，避免重复请求 */
  signature?: string;
}

const EMPTY_STATE: FetchState = { status: "idle", models: [], message: "" };

function signatureOf(baseUrl: string, apiKey: string): string {
  return `${baseUrl.trim().replace(/\/+$/, "")}\u0000${apiKey.trim()}`;
}

function describeError(error: UiError): string {
  if (error.status === 404 || error.status === 405) {
    return "该服务商没有 /models 接口，请手动填写模型名。";
  }
  if (error.kind === "auth") return "Key 无效，无法拉取模型列表。";
  if (error.kind === "network") return "连不上 Base URL，无法拉取模型列表。";
  if (error.kind === "timeout") return "拉取超时，可重试或手动填写。";
  return error.message || "拉取失败，请手动填写模型名。";
}

export default function ModelField({
  inputId,
  testId,
  baseUrl,
  apiKey,
  value,
  inputRef,
  error,
  errorId,
  hintId,
  onChange,
}: ModelFieldProps): JSX.Element {
  const uid = useId();
  const listId = `${uid}-model-options`;
  const [state, setState] = useState<FetchState>(EMPTY_STATE);
  const seqRef = useRef(0);
  const stateRef = useRef(state);
  stateRef.current = state;

  const ready = baseUrl.trim().length > 0 && apiKey.trim().length > 0;

  async function load(force: boolean): Promise<void> {
    if (!ready) return;
    const signature = signatureOf(baseUrl, apiKey);
    if (!force && stateRef.current.signature === signature) return;

    const seq = seqRef.current + 1;
    seqRef.current = seq;
    setState({ status: "loading", models: stateRef.current.models, message: "正在从 Base URL 拉取模型列表…" });

    try {
      const models = await listModels({ baseUrl, apiKey });
      if (seq !== seqRef.current) return;
      setState({
        status: "done",
        models,
        signature,
        message:
          models.length > 0
            ? `已获取 ${models.length} 个模型，点击输入框下拉选择。`
            : "接口没有返回模型，请手动填写模型名。",
      });
    } catch (err) {
      if (seq !== seqRef.current) return;
      const uiError = err as UiError;
      setState({
        status: "error",
        models: [],
        signature,
        message: describeError(uiError),
      });
    }
  }

  /* Base URL / Key 填齐后自动拉一次（400ms 防抖，避免逐字符请求） */
  useEffect(() => {
    if (!ready) {
      setState(EMPTY_STATE);
      return;
    }
    const timer = window.setTimeout(() => void load(false), 400);
    return () => window.clearTimeout(timer);
    // load 依赖 baseUrl / apiKey，由下方签名去重
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseUrl, apiKey, ready]);

  const loading = state.status === "loading";
  const unknownModel =
    state.status === "done" &&
    state.models.length > 0 &&
    value.trim().length > 0 &&
    !state.models.some((m) => m.name === value.trim());

  function handlePick(next: string): void {
    onChange(next);
  }

  return (
    <div className="field">
      <div className={styles.labelRow}>
        <label htmlFor={inputId}>模型名</label>
        <button
          type="button"
          className={`btn btn-sm ${styles.fetchBtn}`}
          data-testid={`${testId}-fetch`}
          onClick={() => void load(true)}
          disabled={!ready || loading}
          title={ready ? "GET {Base URL}/models" : "先填 Base URL 与 API Key"}
        >
          {loading ? (
            <>
              <span className="spinner" aria-hidden="true" />
              拉取中…
            </>
          ) : (
            "拉取模型列表"
          )}
        </button>
      </div>

      <input
        id={inputId}
        ref={inputRef}
        data-testid={testId}
        className={`input ${error ? styles.invalid : ""}`}
        type="text"
        autoComplete="off"
        spellCheck={false}
        list={state.models.length > 0 ? listId : undefined}
        placeholder={ready ? "点击下拉选择，或手动填写" : "先填写 Base URL 与 API Key"}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : hintId}
        onChange={(event) => handlePick(event.target.value)}
      />

      <datalist id={listId} data-testid={`${testId}-options`}>
        {state.models.map((m) => (
          <option key={m.name} value={m.name} />
        ))}
      </datalist>

      {error ? (
        <p id={errorId} className={styles.errorText} role="alert">
          {error}
        </p>
      ) : (
        <p id={hintId} className="hint">
          {state.message || "模型名来自 Base URL 的 /models 接口，也可手动填写；需支持图片输入（视觉/全模态）。"}
        </p>
      )}

      {unknownModel && !error ? (
        <p className={styles.warnText} role="status">
          ⚠ 当前填写的模型不在接口返回的列表里，检查是否拼写错误。
        </p>
      ) : null}
    </div>
  );
}
