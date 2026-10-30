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

    /**
     * 列出可写日历（供设置页选择「写入哪个日历」）。
     *
     * 只返回可见且 access≥CONTRIBUTOR 的日历；`isPrimary` 供 UI 排序/标注，
     * `accountType` 为 `LOCAL` 时说明是本应用建的本地日历（或用户自建的无账号日历）。
     */
    fun listCalendars(context: Context): JSONArray {
        val rows = JSONArray()
        val projection = arrayOf(
            CalendarContract.Calendars._ID,
            CalendarContract.Calendars.CALENDAR_DISPLAY_NAME,
            CalendarContract.Calendars.ACCOUNT_NAME,
            CalendarContract.Calendars.ACCOUNT_TYPE,
            CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
            CalendarContract.Calendars.IS_PRIMARY,
            CalendarContract.Calendars.VISIBLE,
        )
        val selection = "${CalendarContract.Calendars.VISIBLE}=1 AND " +
            "${CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL}>=" +
            CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR
        context.contentResolver.query(
            CalendarContract.Calendars.CONTENT_URI,
            projection,
            selection,
            null,
            "${CalendarContract.Calendars.IS_PRIMARY} DESC, ${CalendarContract.Calendars._ID} ASC",
        )?.use { cursor ->
            val idxId = cursor.getColumnIndexOrThrow(CalendarContract.Calendars._ID)
            val idxName = cursor.getColumnIndexOrThrow(CalendarContract.Calendars.CALENDAR_DISPLAY_NAME)
            val idxAccount = cursor.getColumnIndexOrThrow(CalendarContract.Calendars.ACCOUNT_NAME)
            val idxType = cursor.getColumnIndexOrThrow(CalendarContract.Calendars.ACCOUNT_TYPE)
            val idxAccess = cursor.getColumnIndexOrThrow(CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL)
            val idxPrimary = cursor.getColumnIndexOrThrow(CalendarContract.Calendars.IS_PRIMARY)
            while (cursor.moveToNext()) {
                rows.put(
                    JSONObject()
                        .put("id", cursor.getLong(idxId))
                        .put("displayName", cursor.getString(idxName) ?: "未命名日历")
                        .put("accountName", cursor.getString(idxAccount) ?: "")
                        .put("accountType", cursor.getString(idxType) ?: "")
                        .put("accessLevel", cursor.getInt(idxAccess))
                        .put("isPrimary", cursor.getInt(idxPrimary) == 1)
                        // LOCAL 账号类型 = 不需要任何账号/同步的本地日历
                        .put(
                            "isLocal",
                            (cursor.getString(idxType) ?: "") == CalendarContract.ACCOUNT_TYPE_LOCAL,
                        ),
                )
            }
        }
        return rows
    }

    /** 本地日历（本应用私有）的固定标识，用于「不依赖任何账号」地落日程 */
    private const val LOCAL_ACCOUNT_NAME = "CalendarAgent"
    private const val LOCAL_CALENDAR_NAME = "calendar-agent-local"
    private const val LOCAL_CALENDAR_LABEL = "日程 Agent"

    /**
     * 确保有一个可写日历：[primaryCalendarId] 找不到时，自动创建一个
     * `ACCOUNT_TYPE_LOCAL` 的本地日历（不依赖 Google 账号与任何云同步）。
     *
     * 返回 { calendarId, created }；创建失败抛异常由调用方提示。
     */
    fun ensureWritableCalendar(context: Context): JSONObject {
        val existing = primaryCalendarId(context)
        if (existing > 0) {
            return JSONObject().put("calendarId", existing).put("created", false)
        }
        val id = createLocalCalendar(context)
        return JSONObject().put("calendarId", id).put("created", true)
    }

    /** 建本地日历：普通插入失败时退回 sync-adapter 形式的 URI（部分 ROM 要求） */
    private fun createLocalCalendar(context: Context): Long {
        val values = ContentValues().apply {
            put(CalendarContract.Calendars.ACCOUNT_NAME, LOCAL_ACCOUNT_NAME)
            // ACCOUNT_TYPE_LOCAL：系统日历里「不与账号关联」的本地日历，不需要 Google 服务
            put(CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL)
            put(CalendarContract.Calendars.NAME, LOCAL_CALENDAR_NAME)
            put(CalendarContract.Calendars.CALENDAR_DISPLAY_NAME, LOCAL_CALENDAR_LABEL)
            put(CalendarContract.Calendars.CALENDAR_COLOR, 0xFF3B82F6.toInt())
            put(
                CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
                CalendarContract.Calendars.CAL_ACCESS_OWNER,
            )
            put(CalendarContract.Calendars.OWNER_ACCOUNT, LOCAL_ACCOUNT_NAME)
            put(CalendarContract.Calendars.CALENDAR_TIME_ZONE, TimeZone.getDefault().id)
            put(CalendarContract.Calendars.VISIBLE, 1)
            put(CalendarContract.Calendars.SYNC_EVENTS, 1)
        }
        val direct = runCatching {
            context.contentResolver.insert(CalendarContract.Calendars.CONTENT_URI, values)
        }.getOrNull()
        if (direct != null) return ContentUris.parseId(direct)

        val syncAdapterUri = CalendarContract.Calendars.CONTENT_URI.buildUpon()
            .appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
            .appendQueryParameter(CalendarContract.Calendars.ACCOUNT_NAME, LOCAL_ACCOUNT_NAME)
            .appendQueryParameter(
                CalendarContract.Calendars.ACCOUNT_TYPE,
                CalendarContract.ACCOUNT_TYPE_LOCAL,
            )
            .build()
        val inserted = context.contentResolver.insert(syncAdapterUri, values)
            ?: throw IllegalStateException("系统日历不允许创建本地日历（写入被拒绝）")
        return ContentUris.parseId(inserted)
    }

    /** 批量写入；返回 { inserted: [{title, id}], failed: [{title, error}] } */
    fun insertAll(context: Context, events: JSONArray, calendarId: Long): JSONObject {
        val inserted = JSONArray()
        val failed = JSONArray()
        // 没有可写日历时先自动建本地日历（不依赖账号/Google 服务），再逐条写
        val targetCalendar = if (calendarId > 0) {
            calendarId
        } else {
            runCatching { ensureWritableCalendar(context).optLong("calendarId", -1L) }
                .getOrDefault(-1L)
        }
        if (targetCalendar <= 0) {
            return JSONObject().put("inserted", inserted).put(
                "failed",
                JSONArray().put(
                    JSONObject().put("title", "").put("error", "没有可写的系统日历，且创建本地日历失败"),
                ),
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
