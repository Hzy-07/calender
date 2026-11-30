"use client";

import { Fragment, useMemo } from "react";
import type {
  JSX,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
} from "react";

import { describeRrule } from "@/lib/rrule";
import {
  formatConfidence,
  formatEventEnd,
  formatEventTime,
  formatReminder,
  minConfidence,
} from "@/lib/time";
import type { DuplicateRef, ParsedEvent } from "@/lib/types";

import styles from "./CalendarTable.module.css";

export interface CalendarTableProps {
  events: ParsedEvent[];
  checkedIds: string[];
  note?: string;
  /** 未配置 Key 的示例结果：隐藏操作 / 勾选禁用，仍可展示 */
  readOnly?: boolean;
  /** 多图时按 imageIndex 分组显示「第 N 张图」 */
  showGroupHeaders?: boolean;
  onToggleCheck: (eventId: string, checked: boolean) => void;
  onToggleAll: (checked: boolean) => void;
  onEdit: (event: ParsedEvent) => void;
  onDelete: (eventId: string) => void;
  onAdd: () => void;
  onExport: () => void;
  /** 导出评测 CSV（对接 eval/evaluate.py）；不传则按钮不出现 */
  onExportCsv?: () => void;
  exporting?: boolean;
  onCopyMarkdown: () => void;
  copied?: boolean;
  /**
   * 读日历后的重复映射（eventId → 已存在事件）。
   * 有值表示日历中已存在：行内显示「已存在」，导出的 .ics 会跳过这些行。
   */
  duplicates?: Record<string, DuplicateRef>;
  /** 已被后续「改期」消息覆盖的旧日程（eventId → 新日程信息） */
  superseded?: Record<string, { title: string; newStartAt: string }>;
  /**
   * 本次解析结果内部的时间重叠（eventId → 人话描述，如「与「大学英语」重叠 30 分钟」）。
   * 只提示、不阻止导出——冲突不等于重复，用户自己判断要不要改时间。
   */
  conflicts?: Record<string, string>;
  /** Android 壳里直接写系统日历（浏览器里不传这个 prop，按钮不出现） */
  onWriteToCalendar?: () => void;
  writing?: boolean;
}

const INFERRED_FIELDS: Array<{ key: keyof ParsedEvent["inferred"]; label: string }> = [
  { key: "start", label: "开始时间" },
  { key: "end", label: "结束时间" },
  { key: "location", label: "地点" },
  { key: "rrule", label: "重复规则" },
];

function inferredFieldLabels(event: ParsedEvent): string[] {
  return INFERRED_FIELDS.filter((field) => event.inferred[field.key]).map(
    (field) => field.label,
  );
}

/** 重复列文案：describeRrule 尚未实现/抛错时回退原始 RRULE，保证表格不崩 */
function rruleLabel(event: ParsedEvent): string {
  if (!event.rrule) return "—";
  try {
    const text = describeRrule(event);
    return text && text.trim() ? text : event.rrule;
  } catch {
    return event.rrule;
  }
}

/** 推断字段值后追加 `*` 与 title 提示 */
function InferredValue({
  inferred,
  children,
}: {
  inferred: boolean;
  children: ReactNode;
}) {
  if (!inferred) return <>{children}</>;
  return (
    <span title="该字段为推断">
      {children}
      <span className={styles.inferredMark}>*</span>
    </span>
  );
}

function confidenceClass(score: number): string {
  if (score >= 0.9) return "badge badge-success";
  if (score >= 0.7) return "badge badge-warn";
  return "badge badge-danger";
}

interface ImageGroup {
  imageIndex: number;
  events: ParsedEvent[];
}

function groupByImage(events: ParsedEvent[]): ImageGroup[] {
  const map = new Map<number, ParsedEvent[]>();
  for (const event of events) {
    const bucket = map.get(event.imageIndex);
    if (bucket) bucket.push(event);
    else map.set(event.imageIndex, [event]);
  }
  const rank = (imageIndex: number) =>
    imageIndex < 0 ? Number.MAX_SAFE_INTEGER : imageIndex;
  return [...map.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]))
    .map(([imageIndex, list]) => ({ imageIndex, events: list }));
}

function groupTitle(imageIndex: number): string {
  return imageIndex < 0 ? "文本输入" : `第 ${imageIndex + 1} 张图`;
}

export default function CalendarTable({
  events,
  checkedIds,
  note,
  readOnly = false,
  showGroupHeaders = false,
  onToggleCheck,
  onToggleAll,
  onEdit,
  onDelete,
  onAdd,
  onExport,
  onExportCsv,
  exporting = false,
  onCopyMarkdown,
  copied = false,
  duplicates,
  superseded,
  conflicts,
  onWriteToCalendar,
  writing = false,
}: CalendarTableProps): JSX.Element {
  const checkedSet = useMemo(() => new Set(checkedIds), [checkedIds]);
  const duplicateCount = useMemo(
    () => (duplicates ? Object.keys(duplicates).length : 0),
    [duplicates],
  );
  const supersededCount = useMemo(
    () => (superseded ? Object.keys(superseded).length : 0),
    [superseded],
  );
  const conflictCount = useMemo(
    () => (conflicts ? Object.keys(conflicts).length : 0),
    [conflicts],
  );
  const needsConfirmCount = events.filter((event) => event.needsConfirm).length;
  const allChecked =
    events.length > 0 && events.every((event) => checkedSet.has(event.id));
  const someChecked = !allChecked && events.some((event) => checkedSet.has(event.id));
  const groups = useMemo(() => groupByImage(events), [events]);
  const columnCount = readOnly ? 9 : 10;

  const handleRowClick = (
    clickEvent: ReactMouseEvent<HTMLTableRowElement>,
    event: ParsedEvent,
  ) => {
    const target = clickEvent.target as HTMLElement | null;
    if (target && target.closest("input, button, a, select, textarea")) return;
    onEdit(event);
  };

  const handleRowKeyDown = (
    keyEvent: ReactKeyboardEvent<HTMLTableRowElement>,
    event: ParsedEvent,
  ) => {
    if (keyEvent.target !== keyEvent.currentTarget) return;
    if (keyEvent.key === "Enter" || keyEvent.key === " ") {
      keyEvent.preventDefault();
      onEdit(event);
    }
  };

  const renderRow = (event: ParsedEvent) => {
    const checked = checkedSet.has(event.id);
    const score = minConfidence(event);
    const inferredLabels = inferredFieldLabels(event);
    const duplicate = duplicates?.[event.id];
    const supersededInfo = superseded?.[event.id];
    const conflict = conflicts?.[event.id];
    return (
      <tr
        key={event.id}
        className={
          duplicate || supersededInfo
            ? `${styles.rowDuplicate} ${event.needsConfirm ? styles.rowNeedsConfirm : ""}`.trim()
            : event.needsConfirm
              ? styles.rowNeedsConfirm
              : styles.row
        }
        tabIndex={0}
        data-testid="event-row"
        data-event-id={event.id}
        data-duplicate={duplicate ? "1" : undefined}
        aria-label={`编辑日程：${event.title || "未命名日程"}`}
        onClick={(clickEvent) => handleRowClick(clickEvent, event)}
        onKeyDown={(keyEvent) => handleRowKeyDown(keyEvent, event)}
      >
        <td className={styles.cellCheck}>
          <input
            type="checkbox"
            className={styles.checkbox}
            checked={checked}
            disabled={readOnly}
            data-testid="event-checkbox"
            data-event-id={event.id}
            aria-label={`${checked ? "取消选择" : "选择"}日程：${event.title || "未命名日程"}`}
            onChange={(changeEvent) =>
              onToggleCheck(event.id, changeEvent.target.checked)
            }
            onClick={(clickEvent) => clickEvent.stopPropagation()}
          />
        </td>
        <td className={styles.cellTitle}>
          <div className={styles.titleRow}>
            <span className={styles.titleText} title={event.title}>
              {event.title || "未命名日程"}
            </span>
            {duplicate ? (
              <span
                className={`badge badge-warn ${styles.duplicateBadge}`}
                data-testid="duplicate-badge"
                title={`日历中已存在：${duplicate.title} @ ${duplicate.startAt}（相似度 ${Math.round(
                  duplicate.score * 100,
                )}%，规则 ${duplicate.reason}）`}
              >
                已存在
              </span>
            ) : null}
            {supersededInfo ? (
              <span
                className={`badge badge-warn ${styles.duplicateBadge}`}
                data-testid="superseded-badge"
                title={`已被「${supersededInfo.title}」改期到 ${supersededInfo.newStartAt}`}
              >
                已被改期
              </span>
            ) : null}
            {conflict ? (
              <span
                className={`badge badge-warn ${styles.conflictBadge}`}
                data-testid="conflict-badge"
                title={conflict}
              >
                时间重叠
              </span>
            ) : null}
            {event.needsConfirm ? (
              <span className={`badge badge-warn ${styles.confirmBadge}`}>请确认</span>
            ) : null}
            {inferredLabels.length > 0 ? (
              <span
                className={`badge ${styles.inferredBadge}`}
                title={`推断字段：${inferredLabels.join("、")}`}
              >
                含推断
              </span>
            ) : null}
          </div>
        </td>
        <td className={styles.nowrap}>
          <InferredValue inferred={event.inferred.start}>
            {formatEventTime(event)}
          </InferredValue>
        </td>
        <td className={styles.nowrap}>
          <InferredValue inferred={event.inferred.end}>
            {formatEventEnd(event)}
          </InferredValue>
        </td>
        <td className={`${styles.nowrap} ${styles.hideNarrow}`}>
          {event.allDay ? "是" : "否"}
        </td>
        <td className={styles.cellLocation}>
          <InferredValue inferred={event.inferred.location}>
            {event.location || "—"}
          </InferredValue>
        </td>
        <td className={styles.nowrap}>{formatReminder(event.reminderMinutes)}</td>
        <td className={`${styles.nowrap} ${styles.hideNarrow}`}>
          <InferredValue inferred={event.inferred.rrule}>
            {rruleLabel(event)}
          </InferredValue>
        </td>
        <td className={`${styles.nowrap} ${styles.hideNarrow}`}>
          <span className={confidenceClass(score)}>{formatConfidence(event)}</span>
        </td>
        {readOnly ? null : (
          <td className={styles.cellActions}>
            <div className={styles.actionGroup}>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                data-testid="event-edit"
                aria-label={`编辑 ${event.title || "未命名日程"}`}
                onClick={(clickEvent) => {
                  clickEvent.stopPropagation();
                  onEdit(event);
                }}
              >
                编辑
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                data-testid="event-delete"
                aria-label={`删除 ${event.title || "未命名日程"}`}
                onClick={(clickEvent) => {
                  clickEvent.stopPropagation();
                  onDelete(event.id);
                }}
              >
                删除
              </button>
            </div>
          </td>
        )}
      </tr>
    );
  };

  return (
    <section className={styles.wrap} aria-label="日程表格" data-testid="calendar-table">
      <div className={styles.summaryBar} data-testid="table-summary">
        <span className={styles.summaryText}>
          解析出 <strong>{events.length}</strong> 条，其中{" "}
          <strong className={needsConfirmCount > 0 ? styles.warnNum : undefined}>
            {needsConfirmCount}
          </strong>{" "}
          条需确认
        </span>
        {supersededCount > 0 ? (
          <span
            className="badge badge-warn"
            data-testid="table-superseded-summary"
            title="这些日程已被后续消息改期；默认不勾选，需要的话可以手动重新勾选"
          >
            已被改期 {supersededCount} 条
          </span>
        ) : null}
        {duplicateCount > 0 ? (
          <span
            className="badge badge-warn"
            data-testid="table-duplicate-summary"
            title="写日历前已读取已有的日历快照；这些日程已存在，导出时会自动跳过"
          >
            日历中已存在 {duplicateCount} 条
          </span>
        ) : null}
        {conflictCount > 0 ? (
          <span
            className="badge badge-warn"
            data-testid="table-conflict-summary"
            title="本次解析结果内部有日程时间重叠；只是提示，导出不会自动跳过"
          >
            时间重叠 {conflictCount} 处
          </span>
        ) : null}
        {checkedIds.length > 0 ? (
          <span className="badge badge-accent">已选 {checkedIds.length} 条</span>
        ) : null}
        <span className={styles.summarySpacer} />
        {events.length > 0 ? (
          <label className={styles.checkAll}>
            <input
              type="checkbox"
              className={styles.checkbox}
              checked={allChecked}
              disabled={readOnly}
              aria-label={allChecked ? "取消全选全部日程" : "全选全部日程"}
              ref={(el) => {
                if (el) el.indeterminate = someChecked;
              }}
              onChange={(changeEvent) => onToggleAll(changeEvent.target.checked)}
            />
            <span>{allChecked ? "取消全选" : "全选"}</span>
          </label>
        ) : null}
      </div>

      {note ? <p className={styles.note}>{note}</p> : null}

      {events.length === 0 ? (
        <div className={styles.empty}>
          <span className={styles.emptyIcon} aria-hidden="true">
            🗓️
          </span>
          <p className={styles.emptyTitle}>没有识别到日程</p>
          <p className="hint">可以点下方「+ 添加一条」手动补充，或换一张更清晰的图片。</p>
        </div>
      ) : (
        <div className={styles.scroll}>
          <table className={styles.table}>
            <caption className="sr-only">解析出的日程列表，共 {events.length} 条</caption>
            <thead>
              <tr>
                <th scope="col" className={styles.cellCheck}>
                  勾选
                </th>
                <th scope="col">标题</th>
                <th scope="col">开始</th>
                <th scope="col">结束</th>
                <th scope="col" className={styles.hideNarrow}>
                  全天
                </th>
                <th scope="col">地点</th>
                <th scope="col">提醒</th>
                <th scope="col" className={styles.hideNarrow}>
                  重复
                </th>
                <th scope="col" className={styles.hideNarrow}>
                  置信度
                </th>
                {readOnly ? null : <th scope="col">操作</th>}
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <Fragment key={`group-${group.imageIndex}`}>
                  {showGroupHeaders ? (
                    <tr className={styles.groupRow}>
                      <th scope="colgroup" colSpan={columnCount}>
                        {groupTitle(group.imageIndex)}
                        <span className={styles.groupCount}>
                          （{group.events.length} 条）
                        </span>
                      </th>
                    </tr>
                  ) : null}
                  {group.events.map((event) => renderRow(event))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className={styles.scrollHint} aria-hidden="true">
        左右滑动查看全部列
      </p>

      <div className={styles.toolbar}>
        {readOnly ? null : (
          <>
            <button type="button" className="btn" onClick={onAdd} data-testid="add-event">
              + 添加一条
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={onExport}
              data-testid="export-ics"
              disabled={exporting || checkedIds.length === 0}
              title={
                checkedIds.length === 0 ? "请先勾选至少一条日程" : "导出勾选的日程为 .ics"
              }
            >
              {exporting ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  正在导出…
                </>
              ) : (
                "导出日历（.ics）"
              )}
            </button>
            {onExportCsv ? (
              <button
                type="button"
                className="btn"
                onClick={onExportCsv}
                data-testid="export-csv"
                title="导出本次解析结果为评测 CSV（列对齐 eval/evaluate.py）"
              >
                导出评测 CSV
              </button>
            ) : null}
          </>
        )}
        {onWriteToCalendar ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={onWriteToCalendar}
            data-testid="write-native-calendar"
            disabled={writing || checkedIds.length === 0}
            title={
              checkedIds.length === 0
                ? "请先勾选至少一条日程"
                : "把勾选的日程直接写入手机系统日历（写入后会回读核对）"
            }
          >
            {writing ? (
              <>
                <span className="spinner" aria-hidden="true" />
                正在写入…
              </>
            ) : (
              "写入系统日历"
            )}
          </button>
        ) : null}
        <button
          type="button"
          className="btn"
          onClick={onCopyMarkdown}
          data-testid="copy-markdown"
        >
          {copied ? "已复制" : "复制 Markdown"}
        </button>
        <span className={styles.toolbarHint}>
          {readOnly ? "示例数据，仅供预览" : "复制得到的是纯 Markdown 表格"}
        </span>
      </div>
    </section>
  );
}