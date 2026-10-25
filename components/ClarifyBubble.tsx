"use client";

import { useState } from "react";
import type { JSX } from "react";

import {
  browserTimeZone,
  fromDateTimeLocal,
  isDateOnly,
  pad2,
  toDate,
  zonedParts,
} from "@/lib/time";
import type { ClarifyOption, ClarifyPayload } from "@/lib/types";

import styles from "./ClarifyBubble.module.css";

export interface ClarifyBubbleProps {
  clarify: ClarifyPayload;
  answeredLabel?: string;
  disabled?: boolean;
  onAnswer: (option: ClarifyOption) => void;
  onAnswerCustom?: (value: string, label: string) => void;
}

const WEEKDAY_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

const FALLBACK_CONFIRM_OPTIONS: ClarifyOption[] = [
  { label: "都是", value: "yes" },
  { label: "都不是", value: "no" },
];

function formatItemTime(value: string): string {
  const date = toDate(value);
  if (!date) return value || "—";
  const parts = zonedParts(date, browserTimeZone());
  const weekday = WEEKDAY_CN[new Date(parts.year, parts.month - 1, parts.day).getDay()];
  const day = `${parts.month}/${parts.day} ${weekday}`;
  if (isDateOnly(value)) return `${day} 全天`;
  return `${day} ${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

export default function ClarifyBubble({
  clarify,
  answeredLabel,
  disabled = false,
  onAnswer,
  onAnswerCustom,
}: ClarifyBubbleProps): JSX.Element {
  const [showCustom, setShowCustom] = useState(false);
  const [customDate, setCustomDate] = useState("");
  const [customTime, setCustomTime] = useState("");

  const answered = Boolean(answeredLabel);
  const locked = answered || disabled;
  const options =
    clarify.options && clarify.options.length > 0
      ? clarify.options
      : clarify.kind === "confirm"
        ? FALLBACK_CONFIRM_OPTIONS
        : [];

  const handleCustomSubmit = () => {
    const date = customDate.trim();
    if (!date || locked) return;
    const time = customTime.trim();
    const value = time ? fromDateTimeLocal(`${date}T${time}`) : date;
    const label = time ? `${date} ${time}` : date;
    if (onAnswerCustom) onAnswerCustom(value, label);
    else onAnswer({ label, value });
  };

  return (
    <div
      className={`${styles.bubble} ${answered ? styles.bubbleAnswered : ""}`}
      aria-live="polite"
      data-testid="clarify-bubble"
    >
      <div className={styles.head}>
        <span className={styles.avatar} aria-hidden="true">
          💬
        </span>
        <p className={styles.question}>{clarify.question}</p>
      </div>

      {clarify.kind === "confirm" ? (
        <ul className={styles.items}>
          {clarify.items.map((item, index) => (
            <li key={`${item.title}-${index}`} className={styles.item}>
              <div className={styles.itemTitle}>{item.title || "未命名日程"}</div>
              <div className={styles.itemMeta}>{formatItemTime(item.startAt)}</div>
              {item.reason ? <div className={styles.itemReason}>{item.reason}</div> : null}
            </li>
          ))}
        </ul>
      ) : null}

      <div className={styles.options}>
        {options.map((option) => (
          <button
            key={`${option.value}-${option.label}`}
            type="button"
            className={`btn ${styles.option}`}
            disabled={locked}
            data-testid="clarify-option"
            data-value={option.value}
            onClick={() => onAnswer(option)}
          >
            {option.label}
          </button>
        ))}
      </div>

      {clarify.kind === "missing_time" ? (
        <div className={styles.customArea}>
          {showCustom ? (
            <div className={styles.customPanel}>
              <div className={styles.customRow}>
                <input
                  type="date"
                  className="input"
                  aria-label="自己选择日期"
                  data-testid="clarify-custom-input"
                  value={customDate}
                  disabled={locked}
                  onChange={(changeEvent) => setCustomDate(changeEvent.target.value)}
                />
                <input
                  type="time"
                  className="input"
                  aria-label="自己选择时间（可选）"
                  data-testid="clarify-custom-time"
                  value={customTime}
                  disabled={locked}
                  onChange={(changeEvent) => setCustomTime(changeEvent.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  data-testid="clarify-custom-submit"
                  disabled={locked || !customDate.trim()}
                  onClick={handleCustomSubmit}
                >
                  确定
                </button>
              </div>
              <p className="hint">只选日期即可；补上具体时间会更准确。</p>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={locked}
              data-testid="clarify-custom-toggle"
              onClick={() => setShowCustom(true)}
            >
              自己选…
            </button>
          )}
        </div>
      ) : null}

      {answeredLabel ? (
        <p className={styles.answeredBar} role="status">
          已选择：<strong>{answeredLabel}</strong>
        </p>
      ) : null}
    </div>
  );
}