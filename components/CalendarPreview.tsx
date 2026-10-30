"use client";

/* ------------------------------------------------------------------ *
 * 日历预览：月 / 3 日 / 日 三种视图（对齐 Google 日历的版式）
 * 只做「看」：数据来自本次会话解析出的日程 + 系统日历 / .ics 快照
 * ------------------------------------------------------------------ */

import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import {
  activeDays,
  addCalendarDays,
  eventsOfDay,
  formatEventRange,
  formatRangeTitle,
  isSameDay,
  layoutTimedEvents,
  monthMatrix,
  startOfDay,
  threeDayRange,
  weekdayLabels,
  type CalendarView,
  type PreviewEvent,
  type TimedLayout,
} from "@/lib/calendar-grid";
import styles from "./CalendarPreview.module.css";

export interface CalendarPreviewProps {
  events: PreviewEvent[];
  onClose: () => void;
  /** 初始游标日期（默认今天） */
  initialDate?: Date;
  /** 初始视图（默认月视图） */
  initialView?: CalendarView;
  /** 点「在对话中编辑」时回调（不传则详情卡片不显示该按钮） */
  onEditEvent?: (event: PreviewEvent) => void;
  /** 分屏等空间受限场景：每月格只显示 1 条，避免 chip 被压成细条 */
  compact?: boolean;
}

const HOURS = Array.from({ length: 24 }, (_, index) => index);
const HOUR_HEIGHT = 48;
const MONTH_MAX_CHIPS = 3;

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function hourLabel(hour: number): string {
  return `${pad2(hour)}:00`;
}

function timeLabel(event: PreviewEvent): string {
  return `${pad2(event.start.getHours())}:${pad2(event.start.getMinutes())}`;
}

function originClass(origin: PreviewEvent["origin"]): string {
  if (origin === "system") return styles.system;
  if (origin === "snapshot") return styles.snapshot;
  return styles.parsed;
}

export default function CalendarPreview({
  events,
  onClose,
  initialDate,
  initialView = "month",
  onEditEvent,
  compact = false,
}: CalendarPreviewProps): JSX.Element {
  const maxChips = compact ? 1 : MONTH_MAX_CHIPS;
  const today = useMemo(() => startOfDay(new Date()), []);
  const [view, setView] = useState<CalendarView>(initialView);
  const [cursor, setCursor] = useState<Date>(() => startOfDay(initialDate ?? new Date()));
  const [openDay, setOpenDay] = useState<Date | null>(null);
  const [selected, setSelected] = useState<PreviewEvent | null>(null);
  const timelineRef = useRef<HTMLDivElement>(null);

  // 打开日视图/时间轴时滚到 8:00 附近，避免一进来是凌晨空档
  useEffect(() => {
    if (!timelineRef.current) return;
    if (view === "month") return;
    timelineRef.current.scrollTop = HOUR_HEIGHT * 7.5;
  }, [view, cursor]);

  const days = useMemo(
    () => (view === "month" ? monthMatrix(cursor).flat() : activeDays(view, cursor)),
    [view, cursor],
  );
  const monthDays = useMemo(() => monthMatrix(cursor), [cursor]);
  const title = formatRangeTitle(view, cursor);

  const step = (direction: -1 | 1) => {
    if (view === "month") {
      setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + direction, 1));
      return;
    }
    setCursor(addCalendarDays(cursor, direction * (view === "3day" ? 3 : 1)));
  };

  const goToday = () => setCursor(startOfDay(new Date()));

  return (
    <section className={styles.wrap} data-testid="calendar-preview" aria-label="日历预览">
      <header className={styles.toolbar}>
        <button
          type="button"
          className="btn btn-icon btn-ghost"
          data-testid="preview-close"
          aria-label="返回对话"
          title="返回对话"
          onClick={onClose}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="M15 5l-7 7 7 7"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        <button
          type="button"
          className="btn btn-sm"
          data-testid="preview-today"
          onClick={goToday}
        >
          今天
        </button>
        <div className={styles.navGroup}>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            data-testid="preview-prev"
            aria-label={view === "month" ? "上个月" : "上一段"}
            onClick={() => step(-1)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path
                d="M14 6l-6 6 6 6"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            data-testid="preview-next"
            aria-label={view === "month" ? "下个月" : "下一段"}
            onClick={() => step(1)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path
                d="M10 6l6 6-6 6"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
        <h2 className={styles.title} data-testid="preview-title">
          {title}
        </h2>
        <div className={styles.viewSwitch} role="group" aria-label="切换视图">
          {(
            [
              ["month", "月"],
              ["3day", "3 日"],
              ["day", "日"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`${styles.viewBtn} ${view === value ? styles.viewBtnActive : ""}`}
              data-testid={`preview-view-${value}`}
              aria-pressed={view === value}
              onClick={() => setView(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {view === "month" ? (
        <div className={styles.monthWrap} data-testid="preview-month">
          <div className={styles.weekdayRow} aria-hidden>
            {weekdayLabels().map((label) => (
              <span key={label} className={styles.weekdayCell}>
                {label}
              </span>
            ))}
          </div>
          <div className={styles.monthGrid}>
            {monthDays.map((week, weekIndex) => (
              <div key={`week-${weekIndex}`} className={styles.weekRow}>
                {week.map((day) => {
                  const dayEvents = eventsOfDay(events, day);
                  const inMonth = day.getMonth() === cursor.getMonth();
                  const isToday = isSameDay(day, today);
                  const chips = dayEvents.slice(0, maxChips);
                  const hidden = dayEvents.length - chips.length;
                  return (
                    <div
                      key={day.toISOString()}
                      className={`${styles.dayCell} ${inMonth ? "" : styles.dayCellMuted}`}
                      data-testid="preview-day"
                      data-date={`${day.getFullYear()}-${pad2(day.getMonth() + 1)}-${pad2(day.getDate())}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setCursor(startOfDay(day));
                        setView("day");
                        setOpenDay(startOfDay(day));
                      }}
                      onKeyDown={(keyEvent) => {
                        if (keyEvent.key !== "Enter" && keyEvent.key !== " ") return;
                        keyEvent.preventDefault();
                        setCursor(startOfDay(day));
                        setView("day");
                        setOpenDay(startOfDay(day));
                      }}
                    >
                      <span className={`${styles.dayNumber} ${isToday ? styles.todayNumber : ""}`}>
                        {day.getDate()}
                      </span>
                      <span className={styles.chipList}>
                        {chips.map((event) => (
                          <button
                            key={event.id}
                            type="button"
                            className={`${styles.chip} ${originClass(event.origin)}`}
                            data-testid="preview-chip"
                            title={`${event.title}${event.allDay ? "（全天）" : ` · ${timeLabel(event)}`}`}
                            onClick={(clickEvent) => {
                              clickEvent.stopPropagation();
                              setSelected(event);
                            }}
                          >
                            {!event.allDay ? (
                              <span className={styles.chipDot} aria-hidden />
                            ) : null}
                            <span className={styles.chipText}>{event.title}</span>
                          </button>
                        ))}
                        {hidden > 0 ? (
                          <span className={styles.moreChip} data-testid="preview-more">
                            还有 {hidden} 项
                          </span>
                        ) : null}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className={styles.timeWrap} data-testid="preview-time">
          <div className={styles.timeHeader}>
            <span className={styles.gutterHeader} aria-hidden />
            {days.map((day) => (
              <div
                key={day.toISOString()}
                className={styles.dayHead}
                data-testid="preview-day-head"
              >
                <span className={styles.dayHeadWeek}>{weekdayLabels()[day.getDay()]}</span>
                <span
                  className={`${styles.dayHeadNumber} ${
                    isSameDay(day, today) ? styles.todayNumber : ""
                  }`}
                >
                  {day.getDate()}
                </span>
              </div>
            ))}
          </div>

          <div className={styles.allDayRow}>
            <span className={styles.gutterHeader}>全天</span>
            {days.map((day) => {
              const allDayEvents = eventsOfDay(events, day).filter((event) => event.allDay);
              return (
                <div key={`allday-${day.toISOString()}`} className={styles.allDayCell}>
                  {allDayEvents.map((event) => (
                    <button
                      key={event.id}
                      type="button"
                      className={`${styles.allDayChip} ${originClass(event.origin)}`}
                      data-testid="preview-allday"
                      title={event.title}
                      onClick={() => setSelected(event)}
                    >
                      {event.title}
                    </button>
                  ))}
                </div>
              );
            })}
          </div>

          <div className={styles.timelineScroll} ref={timelineRef}>
            <div className={styles.timelineInner}>
              <div className={styles.hourGutter} aria-hidden>
                {HOURS.map((hour) => (
                  <div key={hour} className={styles.hourLabel} style={{ height: HOUR_HEIGHT }}>
                    {hour === 0 ? "" : hourLabel(hour)}
                  </div>
                ))}
              </div>
              {days.map((day) => {
                const layouts = layoutTimedEvents(events, day);
                return (
                  <div
                    key={`col-${day.toISOString()}`}
                    className={styles.dayColumn}
                    data-testid="preview-day-column"
                  >
                    {HOURS.map((hour) => (
                      <div
                        key={hour}
                        className={styles.hourLine}
                        style={{ height: HOUR_HEIGHT }}
                        aria-hidden
                      />
                    ))}
                    {layouts.map((layout) => (
                      <TimeEvent
                        key={layout.event.id}
                        layout={layout}
                        onSelect={() => setSelected(layout.event)}
                      />
                    ))}
                  </div>
                );
              })}
              {/* 「现在」红线横跨所有可见日（与 Google 日历一致） */}
              {days.some((day) => isSameDay(day, today)) ? <NowLine /> : null}
            </div>
          </div>
        </div>
      )}

      {events.length === 0 ? (
        <p className={styles.emptyHint} data-testid="preview-empty">
          还没有可预览的日程：先在对话里解析几条，或在壳里读一次系统日历。
        </p>
      ) : null}

      {openDay && view !== "month" ? (
        <span className={styles.hiddenMarker} data-open-day={openDay.toISOString()} aria-hidden />
      ) : null}

      {selected ? (
        <EventDetail
          event={selected}
          onClose={() => setSelected(null)}
          onEdit={
            onEditEvent
              ? () => {
                  onEditEvent(selected);
                  setSelected(null);
                }
              : undefined
          }
        />
      ) : null}
    </section>
  );
}

const ORIGIN_LABELS: Record<PreviewEvent["origin"], string> = {
  parsed: "对话解析",
  system: "系统日历",
  snapshot: ".ics 快照",
};

function EventDetail({
  event,
  onClose,
  onEdit,
}: {
  event: PreviewEvent;
  onClose: () => void;
  onEdit?: () => void;
}): JSX.Element {
  return (
    <div
      className={styles.detailBackdrop}
      data-testid="event-detail"
      onClick={onClose}
      role="presentation"
    >
      <div
        className={styles.detailCard}
        onClick={(clickEvent) => clickEvent.stopPropagation()}
        role="dialog"
        aria-label="日程详情"
      >
        <header className={styles.detailHeader}>
          <h3 className={styles.detailTitle} data-testid="event-detail-title">
            {event.title}
          </h3>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            data-testid="event-detail-close"
            aria-label="关闭详情"
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <dl className={styles.detailList}>
          <div className={styles.detailRow}>
            <dt>时间</dt>
            <dd>
              {formatEventRange(event)}
              {event.allDay ? <span className={styles.detailHint}>（全天）</span> : null}
              {event.timeZone ? <span className={styles.detailHint}>（{event.timeZone}）</span> : null}
            </dd>
          </div>
          <div className={styles.detailRow}>
            <dt>地点</dt>
            <dd>{event.location || "—"}</dd>
          </div>
          <div className={styles.detailRow}>
            <dt>来源</dt>
            <dd>
              <span className={`${styles.detailBadge} ${originClass(event.origin)}`}>
                {ORIGIN_LABELS[event.origin]}
              </span>
            </dd>
          </div>
        </dl>
        <footer className={styles.detailFooter}>
          <button
            type="button"
            className="btn"
            data-testid="event-detail-close-btn"
            onClick={onClose}
          >
            关闭
          </button>
          {onEdit ? (
            <button
              type="button"
              className="btn btn-primary"
              data-testid="event-detail-edit"
              onClick={onEdit}
            >
              在对话中编辑
            </button>
          ) : null}
        </footer>
      </div>
    </div>
  );
}

function NowLine(): JSX.Element {
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  return (
    <div
      className={styles.nowLine}
      style={{ top: `${(minutes / (24 * 60)) * 100}%` }}
      aria-hidden
    />
  );
}

function TimeEvent({
  layout,
  onSelect,
}: {
  layout: TimedLayout;
  onSelect: () => void;
}): JSX.Element {
  const { event, top, height, column, columns } = layout;
  const width = 100 / columns;
  const start = `${pad2(event.start.getHours())}:${pad2(event.start.getMinutes())}`;
  const end = `${pad2(event.end.getHours())}:${pad2(event.end.getMinutes())}`;
  return (
    <button
      type="button"
      className={`${styles.timeEvent} ${originClass(event.origin)}`}
      data-testid="preview-time-event"
      onClick={onSelect}
      style={{
        top: `${top * 100}%`,
        height: `${Math.max(height * 100, 0.8)}%`,
        left: `calc(${column * width}% + 3px)`,
        width: `calc(${width}% - 6px)`,
      }}
      title={`${event.title} ${start}–${end}${event.location ? ` · ${event.location}` : ""}`}
    >
      <span className={styles.timeEventTitle}>{event.title}</span>
      <span className={styles.timeEventTime}>
        {start}–{end}
      </span>
    </button>
  );
}
