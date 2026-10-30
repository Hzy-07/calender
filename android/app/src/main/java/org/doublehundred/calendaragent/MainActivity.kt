package org.doublehundred.calendaragent

import android.Manifest
import android.app.Activity
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import org.json.JSONArray
import org.json.JSONObject

/**
 * A1：最小 WebView 壳
 *
 * - 用 WebViewAssetLoader 从 assets/ 提供 Web demo 静态产物（https 域，fetch/localStorage 可用）
 * - JS Bridge 协议见 docs/android-m1-plan.md §4
 * - ACTION_SEND 文本分享注入 Web 层（图片分享留 A2）
 */
class MainActivity : Activity() {

    companion object {
        private const val TAG = "CalendarAgent"
        private const val BASE_URL = "https://appassets.androidplatform.net/index.html"
        private const val REQ_CALENDAR_PERMISSIONS = 4001
        private val CALENDAR_PERMISSIONS = arrayOf(
            Manifest.permission.READ_CALENDAR,
            Manifest.permission.WRITE_CALENDAR,
        )
    }

    private lateinit var webView: WebView
    private val mainHandler = Handler(Looper.getMainLooper())
    private var pageReady = false
    private var pendingShare: JSONObject? = null
    /** 待回应的 calendar.permissions 请求 id（回包要带回，否则 Web 侧会超时） */
    private var pendingPermissionRequestId = ""
    /** 稳定引用，供 onDestroy 注销通知监听 */
    private val notificationHandler: (JSONObject) -> Unit = { onNotificationPosted(it) }

    /** JSON 字符串转义后注入 JS 时更安全 */
    private fun jsString(value: String): String = JSONObject.quote(value)

    private val assetLoader: WebViewAssetLoader by lazy {
        WebViewAssetLoader.Builder()
            // 静态产物直接放在 assets 根：Next.js 导出的 /_next/... 绝对路径才能命中
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.javaScriptCanOpenWindowsAutomatically = true
            settings.mediaPlaybackRequiresUserGesture = false
            // 静态产物走 https://appassets.androidplatform.net，而本地 mock 模型服务是 http://10.0.2.2:port
            // ⇒ 默认会被当成 Mixed Content 拦掉（TypeError: Failed to fetch）。
            // 只在 debug 包里放开，release 仍要求模型端点必须 https。
            if (BuildConfig.DEBUG) {
                settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                Log.d(TAG, "console: ${message.message()} (${message.sourceId()}:${message.lineNumber()})")
                return true
            }
        }
        webView.webViewClient = object : WebViewClientCompat() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest,
            ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest,
            ): Boolean {
                val url = request.url.toString()
                if (url.startsWith("https://appassets.androidplatform.net") || url.startsWith("about:")) {
                    return false
                }
                runCatching { startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
                return true
            }

            override fun onPageFinished(view: WebView, url: String) {
                pageReady = true
                deliver(bootstrapEnvelope())
                pendingShare?.let {
                    deliver(it)
                    pendingShare = null
                }
                deliverPermissions()
            }
        }
        webView.addJavascriptInterface(Bridge(this), "CalendarBridge")
        setContentView(webView)
        webView.loadUrl(BASE_URL)
        intent?.let { captureShareIntent(it) }
        NotificationRelay.addListener(notificationHandler)
    }

    /** 通知监听（路线②，内测版）：随 Activity 生命周期注册/注销 */

    /** Web → Native 入口（Bridge.post 转交 UI 线程执行） */
    fun handleBridgeMessage(raw: String) {
        val request: JSONObject = runCatching { JSONObject(raw) }.getOrElse {
            deliver(errorEnvelope("", "非法 JSON：" + (it.message ?: "parse error")))
            return
        }
        val type = request.optString("type")
        val requestId = request.optString("requestId")
        val payload = request.optJSONObject("payload") ?: JSONObject()
        when (type) {
            "ping" -> deliver(reply("pong", requestId, JSONObject().put("ok", true)))
            "calendar.permissions" -> {
                // 必须把 requestId 记下来并回传，否则 Web 侧的 Promise 永远等不到回应
                pendingPermissionRequestId = requestId
                ensureCalendarPermissions()
            }
            "calendar.query" -> queryCalendar(requestId, payload)
            "calendar.insert" -> insertCalendar(requestId, payload)
            "calendar.ensure" -> ensureCalendar(requestId)
            "calendar.list" -> listCalendars(requestId)
            "clipboard.read" -> readClipboard(requestId)
            "notification.status" -> deliver(
                reply(
                    "notification.status.result",
                    requestId,
                    JSONObject().put("enabled", notificationAccessEnabled()),
                ),
            )
            "notification.openSettings" -> openNotificationSettings(requestId)
            else -> deliver(errorEnvelope(requestId, "未知消息类型：$type"))
        }
    }

    /* ---------- Native → Web ---------- */

    fun deliver(envelope: JSONObject) {
        val json = envelope.toString()
        mainHandler.post {
            if (!pageReady) return@post
            webView.evaluateJavascript(
                "window.__calendarBridge && window.__calendarBridge(${jsString(json)})",
                null,
            )
        }
    }

    private fun reply(type: String, requestId: String, payload: JSONObject): JSONObject =
        JSONObject()
            .put("v", 1)
            .put("type", type)
            .put("requestId", requestId)
            .put("payload", payload)

    private fun errorEnvelope(requestId: String, message: String): JSONObject =
        reply("error", requestId, JSONObject().put("message", message))

    private fun bootstrapEnvelope(): JSONObject =
        JSONObject().put("v", 1).put("type", "bootstrap").put(
            "payload",
            JSONObject()
                .put("platform", "android")
                .put("apiLevel", android.os.Build.VERSION.SDK_INT)
                .put("timeZone", java.util.TimeZone.getDefault().id)
                .put(
                    "permissions",
                    JSONObject()
                        .put("read", wantsCalendarRead())
                        .put("write", wantsCalendarWrite()),
                )
                .put("notification", JSONObject().put("enabled", notificationAccessEnabled())),
        )

    /* ---------- 通知监听（路线②，内测版） ---------- */

    /** 系统设置里是否已授予本应用「通知使用权」 */
    private fun notificationAccessEnabled(): Boolean {
        val enabled = Settings.Secure.getString(
            contentResolver,
            "enabled_notification_listeners",
        ).orEmpty()
        return enabled.split(':').any { it.startsWith(packageName) }
    }

    private fun openNotificationSettings(requestId: String) {
        runCatching {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }.onFailure {
            deliver(errorEnvelope(requestId, "打不开通知使用权设置：" + (it.message ?: "unknown")))
            return
        }
        deliver(
            reply(
                "notification.openSettings.result",
                requestId,
                JSONObject().put("enabled", notificationAccessEnabled()),
            ),
        )
    }

    private fun onNotificationPosted(payload: JSONObject) {
        deliver(JSONObject().put("v", 1).put("type", "notification.payload").put("payload", payload))
    }

    /* ---------- 日历 ---------- */

    private fun wantsCalendarRead(): Boolean = CalendarStore.hasPermission(this, Manifest.permission.READ_CALENDAR)

    private fun wantsCalendarWrite(): Boolean = CalendarStore.hasPermission(this, Manifest.permission.WRITE_CALENDAR)

    /** 回权限结果；requestId 为空时取正在等待的那个请求（bootstrap 主动下发时两者都为空） */
    private fun deliverPermissions() {
        val requestId = pendingPermissionRequestId
        pendingPermissionRequestId = ""
        deliver(
            reply(
                "calendar.permissions.result",
                requestId,
                JSONObject().put("read", wantsCalendarRead()).put("write", wantsCalendarWrite()),
            ),
        )
    }

    private fun ensureCalendarPermissions() {
        val missing = CALENDAR_PERMISSIONS.filter {
            checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isEmpty()) {
            deliverPermissions()
            return
        }
        requestPermissions(CALENDAR_PERMISSIONS, REQ_CALENDAR_PERMISSIONS)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_CALENDAR_PERMISSIONS) deliverPermissions()
    }

    private fun queryCalendar(requestId: String, payload: JSONObject) {
        val daysBack = payload.optInt("daysBack", 30)
        val daysForward = payload.optInt("daysForward", 30)
        if (!wantsCalendarRead()) {
            ensureCalendarPermissions()
            deliver(errorEnvelope(requestId, "没有日历读取权限"))
            return
        }
        Thread {
            val result = runCatching { CalendarStore.query(this, daysBack, daysForward) }
            mainHandler.post {
                result.fold(
                    onSuccess = { rows ->
                        deliver(
                            reply(
                                "calendar.query.result",
                                requestId,
                                JSONObject().put("rows", rows),
                            ),
                        )
                    },
                    onFailure = {
                        deliver(errorEnvelope(requestId, "读取日历失败：" + (it.message ?: "unknown")))
                    },
                )
            }
        }.start()
    }

    /** 列出可写日历，供设置页「写入哪个日历」选择 */
    private fun listCalendars(requestId: String) {
        if (!wantsCalendarWrite()) {
            deliver(reply("calendar.list.result", requestId, JSONObject().put("calendars", JSONArray())))
            return
        }
        Thread {
            val calendars = runCatching { CalendarStore.listCalendars(this) }.getOrElse { JSONArray() }
            mainHandler.post {
                deliver(
                    reply(
                        "calendar.list.result",
                        requestId,
                        JSONObject().put("calendars", calendars),
                    ),
                )
            }
        }.start()
    }

    /**
     * 确保有一个可写日历：已有可写日历直接返回；没有就建一个本地日历
     * （ACCOUNT_TYPE_LOCAL，不依赖 Google 账号 / 任何云同步）。
     */
    private fun ensureCalendar(requestId: String) {
        if (!wantsCalendarWrite()) {
            ensureCalendarPermissions()
            deliver(errorEnvelope(requestId, "没有日历写入权限，无法创建本地日历"))
            return
        }
        Thread {
            val result = runCatching { CalendarStore.ensureWritableCalendar(this) }
            mainHandler.post {
                result.fold(
                    onSuccess = { info -> deliver(reply("calendar.ensure.result", requestId, info)) },
                    onFailure = {
                        deliver(
                            errorEnvelope(
                                requestId,
                                "创建本地日历失败：" + (it.message ?: "unknown"),
                            ),
                        )
                    },
                )
            }
        }.start()
    }

    private fun insertCalendar(requestId: String, payload: JSONObject) {
        val events = payload.optJSONArray("events")
        if (events == null) {
            deliver(errorEnvelope(requestId, "calendar.insert 缺少 events"))
            return
        }
        if (!wantsCalendarWrite()) {
            ensureCalendarPermissions()
            deliver(errorEnvelope(requestId, "没有日历写入权限"))
            return
        }
        val calendarId = payload.optLong("calendarId", 0L)
        Thread {
            val result = runCatching { CalendarStore.insertAll(this, events, calendarId) }
            mainHandler.post {
                result.fold(
                    onSuccess = { data ->
                        deliver(reply("calendar.insert.result", requestId, data))
                    },
                    onFailure = {
                        deliver(errorEnvelope(requestId, "写入日历失败：" + (it.message ?: "unknown")))
                    },
                )
            }
        }.start()
    }

    /* ---------- 剪贴板 ---------- */

    private fun readClipboard(requestId: String) {
        val manager = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clip = manager.primaryClip
        val text = if (clip != null && clip.itemCount > 0) {
            clip.getItemAt(0).coerceToText(this).toString()
        } else {
            ""
        }
        deliver(reply("clipboard.read.result", requestId, JSONObject().put("text", text)))
    }

    /* ---------- 分享注入 ---------- */

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        captureShareIntent(intent)
    }

    private fun captureShareIntent(intent: Intent) {
        if (intent.action != Intent.ACTION_SEND) return
        val type = intent.type ?: ""
        if (type.startsWith("image/")) {
            Toast.makeText(this, "图片分享将在 A2 接入，本次请用文字分享", Toast.LENGTH_LONG).show()
            return
        }
        val text = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
        if (text.isEmpty()) return
        val envelope = JSONObject().put("v", 1).put("type", "share.payload").put(
            "payload",
            JSONObject()
                .put(
                    "source",
                    JSONObject()
                        .put("type", "share")
                        .put("capturedAt", System.currentTimeMillis())
                        .put("originApp", intent.getStringExtra(Intent.EXTRA_REFERRER_NAME) ?: JSONObject.NULL),
                )
                .put("text", text),
        )
        if (pageReady) deliver(envelope) else pendingShare = envelope
    }

    /* ---------- 生命周期 ---------- */

    override fun onDestroy() {
        NotificationRelay.removeListener(notificationHandler)
        runCatching { webView.destroy() }
        super.onDestroy()
    }
}

/** @JavascriptInterface 只做线程转交，业务在 MainActivity 里处理 */
class Bridge(private val activity: MainActivity) {
    @JavascriptInterface
    fun post(message: String) {
        activity.runOnUiThread { activity.handleBridgeMessage(message) }
    }
}
