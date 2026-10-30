package org.doublehundred.calendaragent

import android.Manifest
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.provider.CalendarContract
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.util.TimeZone

/**
 * CalendarContract 读写（M1「读先于写」的原生侧）
 *
 * 读：输出 CalendarContract 列名（_ID/TITLE/DTSTART/DTEND/ALL_DAY/EVENT_TIMEZONE/RRULE/
 *     EVENT_LOCATION/CALENDAR_ID），交给 Web 层 lib/calendar-contract.ts 归一化后查重。
 * 写：只写用户勾选且未判重的条目；逐条写，部分失败不回滚，结果里逐条报告。
 */
object CalendarStore {

    private const val DAY_MS = 24L * 60 * 60 * 1000

    fun hasPermission(context: Context, permission: String): Boolean =
        context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    /** 查询窗口内的事件（用 Instances 展开重复事件） */
    fun query(context: Context, daysBack: Int, daysForward: Int): JSONArray {
        val now = System.currentTimeMillis()
        val start = now - daysBack * DAY_MS
        val end = now + daysForward * DAY_MS
        val uri = CalendarContract.Instances.CONTENT_URI.buildUpon()
            .appendPath(start.toString())
            .appendPath(end.toString())
            .build()
        val projection = arrayOf(
            CalendarContract.Instances.EVENT_ID,
            CalendarContract.Instances.TITLE,
            CalendarContract.Instances.BEGIN,
            CalendarContract.Instances.END,
            CalendarContract.Instances.ALL_DAY,
            CalendarContract.Instances.EVENT_TIMEZONE,
            CalendarContract.Instances.RRULE,
            CalendarContract.Instances.EVENT_LOCATION,
            CalendarContract.Instances.CALENDAR_ID,
        )
        val rows = JSONArray()
        context.contentResolver.query(
            uri,
            projection,
            null,
            null,
            "${CalendarContract.Instances.BEGIN} ASC",
        )?.use { cursor ->
            val idxId = cursor.getColumnIndexOrThrow(CalendarContract.Instances.EVENT_ID)
            val idxTitle = cursor.getColumnIndexOrThrow(CalendarContract.Instances.TITLE)
            val idxBegin = cursor.getColumnIndexOrThrow(CalendarContract.Instances.BEGIN)
            val idxEnd = cursor.getColumnIndexOrThrow(CalendarContract.Instances.END)
            val idxAllDay = cursor.getColumnIndexOrThrow(CalendarContract.Instances.ALL_DAY)
            val idxTz = cursor.getColumnIndexOrThrow(CalendarContract.Instances.EVENT_TIMEZONE)
            val idxRrule = cursor.getColumnIndexOrThrow(CalendarContract.Instances.RRULE)
            val idxLocation = cursor.getColumnIndexOrThrow(CalendarContract.Instances.EVENT_LOCATION)
            val idxCalendar = cursor.getColumnIndexOrThrow(CalendarContract.Instances.CALENDAR_ID)
            while (cursor.moveToNext()) {
                val eventId = cursor.getLong(idxId)
                val begin = cursor.getLong(idxBegin)
                rows.put(
                    JSONObject()
                        // Instances 同一条重复事件会出现多次，uid 带上发生时刻避免被当成重复行
                        .put("_ID", "cc:$eventId@$begin")
                        .put("TITLE", cursor.getString(idxTitle) ?: "")
                        .put("DTSTART", begin)
                        .put("DTEND", if (cursor.isNull(idxEnd)) begin else cursor.getLong(idxEnd))
                        .put("ALL_DAY", cursor.getInt(idxAllDay))
                        .put("EVENT_TIMEZONE", cursor.getString(idxTz) ?: TimeZone.getDefault().id)
                        .put("RRULE", cursor.getString(idxRrule) ?: JSONObject.NULL)
                        .put("EVENT_LOCATION", cursor.getString(idxLocation) ?: JSONObject.NULL)
                        .put("CALENDAR_ID", cursor.getLong(idxCalendar)),
                )
            }
        }
        return rows
    }

    /** 默认目标日历：可写、可见、非只读；优先主日历 */
    fun primaryCalendarId(context: Context): Long {
        val projection = arrayOf(
            CalendarContract.Calendars._ID,
            CalendarContract.Calendars.IS_PRIMARY,
            CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
        )
        val selection = "${CalendarContract.Calendars.VISIBLE}=1 AND " +
            "${CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL}>=" +
            CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR
        var fallback = -1L
        context.contentResolver.query(
            CalendarContract.Calendars.CONTENT_URI,
            projection,
            selection,
            null,
            "${CalendarContract.Calendars.IS_PRIMARY} DESC, ${CalendarContract.Calendars._ID} ASC",
        )?.use { cursor ->
            while (cursor.moveToNext()) {
                val id = cursor.getLong(0)
                val isPrimary = cursor.getInt(1) == 1
                if (fallback < 0) fallback = id
                if (isPrimary) return id
            }
        }
        return fallback
    }

    /** 批量写入；返回 { inserted: [{title, id}], failed: [{title, error}] } */
    fun insertAll(context: Context, events: JSONArray, calendarId: Long): JSONObject {
        val inserted = JSONArray()
        val failed = JSONArray()
        val targetCalendar = if (calendarId > 0) calendarId else primaryCalendarId(context)
        if (targetCalendar <= 0) {
            return JSONObject().put("inserted", inserted).put(
                "failed",
                JSONArray().put(JSONObject().put("title", "").put("error", "没有可写的系统日历")),
            )
        }
        for (index in 0 until events.length()) {
            val event = events.optJSONObject(index) ?: continue
            val title = event.optString("title", "").ifBlank { "未命名日程" }
            runCatching {
                insertOne(context, event, targetCalendar)
            }.fold(
                onSuccess = { newId -> inserted.put(JSONObject().put("title", title).put("id", newId)) },
                onFailure = { error ->
                    failed.put(
                        JSONObject().put("title", title).put("error", error.message ?: "写入失败"),
                    )
                },
            )
        }
        return JSONObject().put("inserted", inserted).put("failed", failed)
    }

    private fun insertOne(context: Context, event: JSONObject, calendarId: Long): Long {
        val allDay = event.optBoolean("allDay", false)
        val startAt = event.optString("startAt", "")
        val startMs = toMillis(startAt, allDay) ?: throw IllegalArgumentException("开始时间无法解析：$startAt")
        val endAt = event.optString("endAt", "")
        val endMs = if (endAt.isBlank()) {
            if (allDay) startMs + DAY_MS else startMs + 60 * 60 * 1000
        } else {
            toMillis(endAt, allDay) ?: (if (allDay) startMs + DAY_MS else startMs + 60 * 60 * 1000)
        }
        // CalendarContract 的 DTEND 对全天事件是「次日零点」（exclusive）
        val effectiveEnd = if (allDay && endMs <= startMs) startMs + DAY_MS else endMs
        val timeZone = event.optString("timeZone", "").ifBlank { TimeZone.getDefault().id }
        val values = ContentValues().apply {
            put(CalendarContract.Events.CALENDAR_ID, calendarId)
            put(CalendarContract.Events.TITLE, event.optString("title", "未命名日程"))
            put(CalendarContract.Events.DTSTART, startMs)
            put(CalendarContract.Events.DTEND, effectiveEnd)
            put(CalendarContract.Events.ALL_DAY, if (allDay) 1 else 0)
            put(CalendarContract.Events.EVENT_TIMEZONE, timeZone)
        }
        val rrule = event.optString("rrule", "")
        if (rrule.isNotBlank()) values.put(CalendarContract.Events.RRULE, rrule)
        val location = event.optString("location", "")
        if (location.isNotBlank()) values.put(CalendarContract.Events.EVENT_LOCATION, location)
        val reminder = if (event.has("reminderMinutes") && !event.isNull("reminderMinutes")) {
            event.optInt("reminderMinutes", -1)
        } else {
            -1
        }
        if (reminder >= 0) values.put(CalendarContract.Events.HAS_ALARM, 1)

        val uri = context.contentResolver.insert(CalendarContract.Events.CONTENT_URI, values)
            ?: throw IllegalStateException("Events.insert 返回 null（可能没有写权限）")
        val eventId = ContentUris.parseId(uri)
        if (reminder >= 0) {
            val reminderValues = ContentValues().apply {
                put(CalendarContract.Reminders.EVENT_ID, eventId)
                put(CalendarContract.Reminders.MINUTES, reminder)
                put(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALERT)
            }
            runCatching { context.contentResolver.insert(CalendarContract.Reminders.CONTENT_URI, reminderValues) }
        }
        return eventId
    }

    /** ParsedEvent.startAt/endAt 是 ISO 8601（含偏移）或全天 YYYY-MM-DD */
    private fun toMillis(value: String, allDay: Boolean): Long? {
        if (value.isBlank()) return null
        if (Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(value)) {
            return LocalDate.parse(value).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
        }
        return runCatching { OffsetDateTime.parse(value).toInstant().toEpochMilli() }
            .getOrElse {
                runCatching {
                    LocalDateTime.parse(value.replace(" ", "T"))
                        .atZone(ZoneId.systemDefault())
                        .toInstant()
                        .toEpochMilli()
                }.getOrNull()
            }
    }

    @Suppress("unused")
    private fun hasRead(context: Context) = hasPermission(context, Manifest.permission.READ_CALENDAR)
}
