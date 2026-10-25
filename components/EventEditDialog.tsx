"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent, JSX } from "react";

import {
  addDays,
  browserTimeZone,
  fromDateTimeLocal,
  isDateOnly,
  pad2,
  toDate,
  zonedParts,
} from "@/lib/time";
import type { ParsedEvent } from "@/lib/types";

import styles from "./EventEditDialog.module.css";

export interface EventEditDialogProps {
  open: boolean;
  /** 新建时由父级传入模板（id 可空字符串） */
  event: ParsedEvent | null;
  timeZone: string;
  isNew?: boolean;
  onClose: () => void;
  onSave: (event: ParsedEvent) => void;
  onDelete?: (eventId: string) => void;
}

interface FormState {
  title: string;
  allDay: boolean;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  location: string;
  /** "" 表示不提醒 */
  reminder: string;
  rrule: string;
}

const REMINDER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "", label: "不提醒" },
  { value: "0", label: "准时提醒" },
  { value: "5", label: "提前 5 分钟" },
  { value: "15", label: "提前 15 分钟" },
  { value: "30", label: "提前 30 分钟" },
  { value: "60", label: "提前 1 小时" },
  { value: "1440", label: "提前 1 天" },
];

const EMPTY_FORM: FormState = {
  title: "",
  allDay: false,
  startDate: "",
  startTime: "09:00",
  endDate: "",
  endTime: "10:00",
  location: "",
  reminder: "",
  rrule: "",
};

function localDateParts(value: string | null): { date: string; time: string } {
  if (!value) return { date: "", time: "" };
  const date = toDate(value);
  if (!date) return { date: "", time: "" };
  const parts = zonedParts(date, browserTimeZone());
  return {
    date: `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`,
    time: `${pad2(parts.hour)}:${pad2(parts.minute)}`,
  };
}

/** 全天日期字符串加天（仅用于日期，按本地日历日计算） */
function shiftDateOnly(value: string, days: number): string {
  const date = toDate(value);
  if (!date) return "";
  const next = addDays(date, days);
  return `${next.getFullYear()}-${pad2(next.getMonth() + 1)}-${pad2(next.getDate())}`;
}

/** datetime-local 值 +1 小时 */
function plusOneHour(dateValue: string, timeValue: string): string {
  const date = new Date(`${dateValue}T${timeValue || "00:00"}`);
  if (Number.isNaN(date.getTime())) return "";
  const shifted = new Date(date.getTime() + 60 * 60 * 1000);
  return `${shifted.getFullYear()}-${pad2(shifted.getMonth() + 1)}-${pad2(
    shifted.getDate(),
  )}T${pad2(shifted.getHours())}:${pad2(shifted.getMinutes())}`;
}

function buildForm(event: ParsedEvent | null): FormState {
  if (!event) return { ...EMPTY_FORM };
  const reminder =
    event.reminderMinutes === null || event.reminderMinutes === undefined
      ? ""
      : String(event.reminderMinutes);

  if (event.allDay || isDateOnly(event.startAt)) {
    const startDate = localDateParts(event.startAt).date;
    // UI 上的「结束日期」是含当天的，内部 endAt 为排他结束日
    const endDate = event.endAt ? shiftDateOnly(localDateParts(event.endAt).date, -1) : startDate;
    return {
      title: event.title ?? "",
      allDay: true,
      startDate,
      startTime: "09:00",
      endDate: endDate || startDate,
      endTime: "10:00",
      location: event.location ?? "",
      reminder,
      rrule: event.rrule ?? "",
    };
  }

  const start = localDateParts(event.startAt);
  const end = event.endAt
    ? localDateParts(event.endAt)
    : localDateParts(
        (() => {
          const startDate = toDate(event.startAt);
          if (!startDate) return null;
          return new Date(startDate.getTime() + 60 * 60 * 1000).toISOString();
        })(),
      );
  return {
    title: event.title ?? "",
    allDay: false,
    startDate: start.date,
    startTime: start.time || "09:00",
    endDate: end.date,
    endTime: end.time || "10:00",
    location: event.location ?? "",
    reminder,
    rrule: event.rrule ?? "",
  };
}

export default function EventEditDialog({
  open,
  event,
  timeZone,
  isNew = false,
  onClose,
  onSave,
  onDelete,
}: EventEditDialogProps): JSX.Element | null {
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [error, setError] = useState("");

  const titleRef = useRef<HTMLInputElement>(null);
  const startDateRef = useRef<HTMLInputElement>(null);

  // 打开或切换事件时重置表单
  useEffect(() => {
    if (!open) return;
    setForm(buildForm(event));
    setError("");
  }, [open, event]);

  // Esc 关闭
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (keyboardEvent: KeyboardEvent) => {
      if (keyboardEvent.key === "Escape") {
        keyboardEvent.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  // 打开时聚焦标题
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => titleRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  if (!open || !event) return null;

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
  };

  const endWarning = (() => {
    if (form.allDay) return "";
    if (!form.startDate || !form.startTime || !form.endDate || !form.endTime) return "";
    const startMs = new Date(`${form.startDate}T${form.startTime}`).getTime();
    const endMs = new Date(`${form.endDate}T${form.endTime}`).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return "";
    return endMs <= startMs ? "结束时间早于开始时间，保存时将自动顺延为开始 +1 小时。" : "";
  })();

  const displayTimeZone = event.timeZone || timeZone || browserTimeZone();
  const browserZone = browserTimeZone();

  const handleSubmit = (formEvent: FormEvent<HTMLFormElement>) => {
    formEvent.preventDefault();
    const startDate = form.startDate.trim();
    if (!startDate) {
      setError("请填写开始日期");
      startDateRef.current?.focus();
      return;
    }
    if (!form.allDay && !form.startTime) {
      setError("请填写开始时间");
      return;
    }

    const title = form.title.trim() || "未命名日程";
    let startAt: string;
    let endAt: string;

    if (form.allDay) {
      startAt = startDate;
      const endUi = form.endDate.trim() ? form.endDate.trim() : startDate;
      const endExclusive =
        endUi < startDate ? startDate : endUi; // 结束早于开始则以开始当天为准
      endAt = shiftDateOnly(endExclusive, 1);
    } else {
      startAt = fromDateTimeLocal(`${startDate}T${form.startTime}`);
      const endUi = form.endDate.trim();
      const startMs = new Date(`${startDate}T${form.startTime}`).getTime();
      const endMs = endUi && form.endTime
        ? new Date(`${endUi}T${form.endTime}`).getTime()
        : Number.NaN;
      if (!Number.isFinite(endMs) || !Number.isFinite(startMs) || endMs <= startMs) {
        endAt = fromDateTimeLocal(plusOneHour(startDate, form.startTime));
      } else {
        endAt = fromDateTimeLocal(`${endUi}T${form.endTime}`);
      }
    }

    const nextEvent: ParsedEvent = {
      ...event,
      title,
      allDay: form.allDay,
      startAt,
      endAt,
      timeZone: displayTimeZone,
      location: form.location.trim() ? form.location.trim() : null,
      reminderMinutes: form.reminder === "" ? null : Number(form.reminder),
      rrule: form.rrule.trim() ? form.rrule.trim() : null,
    };
    onSave(nextEvent);
  };

  return (
    <div
      className="overlay"
      role="presentation"
      onClick={(clickEvent) => {
        if (clickEvent.target === clickEvent.currentTarget) onClose();
      }}
    >
      <div
        className={`dialog ${styles.dialog}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="event-edit-heading"
        data-testid="event-edit-dialog"
        onClick={(clickEvent) => clickEvent.stopPropagation()}
      >
        <form className={styles.form} onSubmit={handleSubmit}>
          <header className={styles.header}>
            <h2 id="event-edit-heading" className={styles.heading}>
              {isNew ? "新增日程" : "编辑日程"}
            </h2>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={onClose}
              aria-label="关闭编辑面板"
            >
              ✕
            </button>
          </header>

          <div className={styles.body}>
            {error ? (
              <p className={styles.error} role="alert">
                {error}
              </p>
            ) : null}

            <div className="field">
              <label htmlFor="ev-title">标题</label>
              <input
                id="ev-title"
                ref={titleRef}
                className="input"
                type="text"
                data-testid="edit-title"
                value={form.title}
                placeholder="未命名日程"
                onChange={(changeEvent) => update("title", changeEvent.target.value)}
              />
            </div>

            <div className="field">
              <span className="label">日程类型</span>
              <label className={styles.switchRow}>
                <input
                  type="checkbox"
                  className={styles.checkbox}
                  data-testid="edit-all-day"
                  checked={form.allDay}
                  onChange={(changeEvent) => update("allDay", changeEvent.target.checked)}
                />
                <span>全天事件（只有日期，没有具体时间）</span>
              </label>
            </div>

            <div className="field">
              <label htmlFor="ev-start-date">开始</label>
              <div className={styles.inputRow}>
                <input
                  id="ev-start-date"
                  ref={startDateRef}
                  className="input"
                  type="date"
                  data-testid="edit-start"
                  value={form.startDate}
                  onChange={(changeEvent) => update("startDate", changeEvent.target.value)}
                />
                {form.allDay ? null : (
                  <input
                    className="input"
                    type="time"
                    aria-label="开始时间"
                    data-testid="edit-start-time"
                    value={form.startTime}
                    onChange={(changeEvent) => update("startTime", changeEvent.target.value)}
                  />
                )}
              </div>
            </div>

            <div className="field">
              <label htmlFor="ev-end-date">
                结束{form.allDay ? "日期（含当天）" : ""}
              </label>
              <div className={styles.inputRow}>
                <input
                  id="ev-end-date"
                  className="input"
                  type="date"
                  data-testid="edit-end"
                  value={form.endDate}
                  onChange={(changeEvent) => update("endDate", changeEvent.target.value)}
                />
                {form.allDay ? null : (
                  <input
                    className="input"
                    type="time"
                    aria-label="结束时间"
                    data-testid="edit-end-time"
                    value={form.endTime}
                    onChange={(changeEvent) => update("endTime", changeEvent.target.value)}
                  />
                )}
              </div>
              {form.allDay ? (
                <p className="hint">全天事件按日期导出，结束日期包含当天。</p>
              ) : (
                <p className="hint">留空或早于开始时间时，默认按开始 + 1 小时处理。</p>
              )}
              {endWarning ? (
                <p className={styles.warnHint} role="status">
                  {endWarning}
                </p>
              ) : null}
            </div>

            <div className="field">
              <span className="label">时区</span>
              <div className={styles.readonlyBox}>
                <span className={styles.readonlyValue}>{displayTimeZone}</span>
                <span className="hint">
                  只读（浏览器本地时区 {browserZone}），编辑时按浏览器本地时间填写。
                </span>
              </div>
            </div>

            <div className="field">
              <label htmlFor="ev-location">地点</label>
              <div className={styles.inputRow}>
                <input
                  id="ev-location"
                  className="input"
                  type="text"
                  data-testid="edit-location"
                  value={form.location}
                  placeholder="如：三教 301（可留空）"
                  maxLength={120}
                  onChange={(changeEvent) => update("location", changeEvent.target.value)}
                />
                <button
                  type="button"
                  className="btn"
                  disabled
                  title="地图入口将在后续版本提供"
                >
                  地图
                </button>
              </div>
            </div>

            <div className="field">
              <label htmlFor="ev-reminder">提醒</label>
              <select
                id="ev-reminder"
                className="select"
                data-testid="edit-reminder"
                value={form.reminder}
                onChange={(changeEvent) => update("reminder", changeEvent.target.value)}
              >
                {REMINDER_OPTIONS.map((option) => (
                  <option key={option.value || "none"} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="ev-rrule">重复规则（RRULE）</label>
              <div className={styles.inputRow}>
                <input
                  id="ev-rrule"
                  className="input"
                  type="text"
                  data-testid="edit-rrule"
                  value={form.rrule}
                  placeholder="如 FREQ=WEEKLY;BYDAY=WE（可留空）"
                  onChange={(changeEvent) => update("rrule", changeEvent.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => update("rrule", "FREQ=WEEKLY")}
                >
                  每周 FREQ=WEEKLY
                </button>
              </div>
              <p className="hint">
                常用：每周 FREQ=WEEKLY、隔周 FREQ=WEEKLY;INTERVAL=2、共 16 次
                FREQ=WEEKLY;BYDAY=WE;COUNT=16。留空表示不重复。
              </p>
            </div>
          </div>

          <footer className={styles.footer}>
            {!isNew && onDelete ? (
              <button
                type="button"
                className="btn btn-danger"
                data-testid="edit-delete"
                onClick={() => onDelete(event.id)}
              >
                删除
              </button>
            ) : (
              <span />
            )}
            <div className={styles.footerActions}>
              <button type="button" className="btn" onClick={onClose} data-testid="edit-cancel">
                取消
              </button>
              <button type="submit" className="btn btn-primary" data-testid="edit-save">
                保存
              </button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  );
}