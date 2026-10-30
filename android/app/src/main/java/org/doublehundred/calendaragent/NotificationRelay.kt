package org.doublehundred.calendaragent

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList

/**
 * 路线②：通知监听（内测/侧载版能力，国内商店版本默认不启用）
 *
 * 只在用户手动授予「通知使用权」后才会被系统绑定；把通知里的文字（标题 + 正文）
 * 原样转给 Web 层，**不做任何解析**——解析、查重都在 Web 层完成，这与
 * docs/input-routes.md 的「原生只做权限 + 数据搬运」约定一致。
 *
 * 过滤规则：
 * - 跳过本应用自己的通知
 * - 跳过常驻/进行中通知（音乐播放器、下载进度、前台服务）
 * - 跳过没有文字的通知（纯图标/自定义 RemoteViews 布局，取不到 EXTRA_TEXT）
 */
class NotificationRelay : NotificationListenerService() {

    override fun onListenerConnected() {
        connected = true
    }

    override fun onListenerDisconnected() {
        connected = false
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val notification = sbn?.notification ?: return
        if (sbn.packageName == packageName) return
        val flags = notification.flags
        if (flags and Notification.FLAG_ONGOING_EVENT != 0) return
        if (flags and Notification.FLAG_FOREGROUND_SERVICE != 0) return

        val extras = notification.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val text = buildString {
            append(title.trim())
            val body = sequenceOf(
                extras.getCharSequence(Notification.EXTRA_TEXT),
                extras.getCharSequence(Notification.EXTRA_BIG_TEXT),
            ).mapNotNull { it?.toString()?.trim() }.firstOrNull { it.isNotBlank() }
            if (!body.isNullOrBlank()) {
                if (isNotEmpty()) append("：")
                append(body)
            }
        }.trim()
        if (text.isBlank()) return

        val envelope = JSONObject()
            .put("text", text)
            .put("originApp", sbn.packageName)
            .put("capturedAt", sbn.postTime)
            .put("title", title)
        for (listener in listeners) {
            runCatching { listener(envelope) }
        }
    }

    companion object {
        private val listeners = CopyOnWriteArrayList<(JSONObject) -> Unit>()

        @Volatile
        private var connected = false

        fun isConnected(): Boolean = connected

        fun addListener(listener: (JSONObject) -> Unit) {
            listeners.add(listener)
        }

        fun removeListener(listener: (JSONObject) -> Unit) {
            listeners.remove(listener)
        }
    }
}
