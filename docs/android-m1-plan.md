# Android M1 技术方案：WebView 壳 + CalendarContract 读先于写

> 版本：v0.1（2026-10-30）　状态：方案稿（未开工）
> 上游：输入路线与权限边界见 [input-routes.md](./input-routes.md)；解析契约见 [parsing-contract.md](./parsing-contract.md)

## 1. 结论

M1 不重写 UI，用 **WebView 壳复用现有 Web demo**（`repos/calendar-agent-app` 的静态产物），只补三件原生能力：

1. **收分享**：`ACTION_SEND`（图片 / 文字）注入 WebView，免用户手动找图；
2. **读日历**：`CalendarContract` 查询 → JSON → 交给 Web 端 `lib/calendar-contract.ts` 归一化 → 复用 `lib/dedupe.ts` 查重；
3. **写日历**：Web 端勾选结果 → JSON → 原生 `ContentResolver.insert`，失败降级 `INSERT` Intent。

一句话：**解析/查重/确认全部留在 Web 层（唯一实现），原生只做「权限 + 数据搬运」**。这样 Web demo 与 Android 版的判定逻辑天然一致，不会出现两套去重规则。

## 2. 本机工具链现状（Windows 开发机，2026-10-30 实测）

| 项 | 现状 | 结论 |
| --- | --- | --- |
| Android SDK | `%LOCALAPPDATA%\Android\Sdk`（platforms 35 / 36.1、build-tools 36.0.0、platform-tools、emulator、system-images） | 可用 |
| cmdline-tools / sdkmanager | 缺失 | 需要时装（用于补 NDK/新 platform） |
| Gradle | 未安装（无 wrapper 工程） | **用 Gradle Wrapper**（项目自带 `gradlew`，首次运行自动拉取固定版本），无需全局安装 Gradle |
| JDK | 系统 `JAVA_HOME` 指向 25.0.3；**已装 JDK 21.0.13 到 `%USERPROFILE%\tools\jdk-21.0.13`**（用户级，`JAVA_HOME_21` 已设） | 构建 Android 时用 JDK 21：`gradle.properties` 写 `org.gradle.java.home` 或临时 `$env:JAVA_HOME` |
| adb | `...\Google.PlatformTools...\platform-tools\adb.exe` | 可用 |
| 设备 | 无真机常连（可走无线 adb / SSH） | 先用模拟器（system-images 已有） |

工具链现状补充（2026-10-30 13:20 实测）：

```powershell
# JDK 21 用「下载 zip + 解压到用户目录」的方式装的（非管理员，MSI 无法静默提权）：
#   源：https://aka.ms/download-jdk/microsoft-jdk-21-windows-x64.zip（重定向到 21.0.13.0.2 的 zip）
#   落点：%USERPROFILE%\tools\jdk-21.0.13（java/javac 实测 21.0.13.0.2 LTS）
#   已设用户级环境变量 JAVA_HOME_21；系统 JAVA_HOME 保持 JDK 25 不动（避免影响其他工具链）
$env:JAVA_HOME = "$env:USERPROFILE\tools\jdk-21.0.13"   # 仅 Android 构建时用
```

`winget install Microsoft.OpenJDK.21` 在本机不可用：当前 shell 非管理员，MSI 需要提权；且 winget 的非交互模式无法弹 UAC。后续若想系统级安装，用管理员终端执行同一条命令即可。

### 2.1 Gradle Wrapper 是什么

Wrapper 是**项目自带的 Gradle 启动器**，一共 4 个文件提交进仓库：

```
gradlew            # macOS / Linux 启动脚本
gradlew.bat        # Windows 启动脚本
gradle/wrapper/gradle-wrapper.jar         # 下载/校验/启动器（约 60 KB）
gradle/wrapper/gradle-wrapper.properties  # 钉死的版本与下载地址，如 8.9-bin
```

作用：

1. **免装 Gradle**：clone 后直接 `gradlew.bat assembleDebug`，它按 `gradle-wrapper.properties` 里的版本去 `~/.gradle/wrapper/dists` 找，没有就自动下载一次并复用（之后离线可用）。
2. **版本一致**：所有人、CI、IDE 都用同一个 Gradle 版本，不会出现「我这能编你那报错」。
3. **可审计**：版本号在仓库里可见，升级 Gradle = 改一行 properties + 提交。

创建方式（本机不装 Gradle 也能做）：从固定 tag 的 Gradle 发行包/官方仓库取这 4 个文件，把 `distributionUrl` 写成 `gradle-8.9-bin.zip`；或临时装一次 Gradle 跑 `gradle wrapper --gradle-version 8.9 --distribution-type bin` 生成后卸掉。**本项目 A1 步骤会直接提交 wrapper，pin 8.9 + AGP 8.7.x。**

## 3. 架构

```
┌──────────────────────────── Android App（Kotlin）────────────────────────────┐
│ MainActivity                                                                 │
│  ├─ WebView (file:///android_asset/web/index.html 或 https 本地服务)          │
│  └─ Bridge (@JavascriptInterface 或 WebMessagePort)                          │
│       ├─ chrome.receive(...)     ← ACTION_SEND / 通知（内测）注入              │
│       ├─ calendar.query(req)     → 查 CalendarContract（±30 天）              │
│       ├─ calendar.insert(req)    → 写系统日历，返回新建 _ID                    │
│       └─ calendar.permissions()  → 返回 READ/WRITE 授权状态                   │
└──────────────────────────────────────────────────────────────────────────────┘
                 │  JSON 字符串（协议见 §4）
┌────────────────▼──────────────── Web demo（唯一解析/查重实现）────────────────┐
│ MessageSource 信封 → 解析 → lib/dedupe.findDuplicates/markDuplicates           │
│ lib/calendar-contract.parseCalendarContractRows(rows)  ← 新增，已实现并测试     │
│ 勾选结果 → 导出 .ics（Web）或 calendar.insert(events)（Android）                │
└──────────────────────────────────────────────────────────────────────────────┘
```

为什么不做原生 UI：Web demo 已有表格编辑、追问、错误卡片、Markdown 表格与 177 个单测；重写成本高且判定逻辑会分叉。

## 4. JS Bridge 协议（契约）

统一信封：`{ "v": 1, "type": string, "requestId"?: string, "payload": object }`；全部走字符串，避免平台对象差异。

### 4.1 Web → Native

| type | payload | 返回 | 说明 |
| --- | --- | --- | --- |
| `calendar.query` | `{ daysBack: 30, daysForward: 30, calendarIds?: string[] }` | `calendar.query.result { rows: RawRow[] }` | 读已有日程；`RawRow` 用 CalendarContract 列名（`_ID`/`TITLE`/`DTSTART`/`DTEND`/`ALL_DAY`/`EVENT_TIMEZONE`/`RRULE`/`EVENT_LOCATION`/`CALENDAR_ID`）；`DTSTART` 为**毫秒时间戳** |
| `calendar.insert` | `{ events: ParsedEvent[], calendarId?: string }` | `calendar.insert.result { inserted: string[], failed: {title, error}[] }` | 只写用户勾选且未判重的条目；逐条写，部分失败不回滚 |
| `calendar.permissions` | `{}` | `calendar.permissions.result { read: boolean, write: boolean }` | 首次进入时调用，决定是否显示「读日历」能力的降级文案 |
| `calendar.ensure` | `{}` | `calendar.ensure.result { calendarId: number, created: boolean }` | 保证存在可写日历：有就复用，没有就建 `ACCOUNT_TYPE_LOCAL` 本地日历（不需要账号/GMS，见 §7.6）；读日历与写日历前各调一次（幂等） |
| `calendar.list` | `{}` | `calendar.list.result { calendars: [{id, displayName, accountName, accountType, accessLevel, isPrimary, isLocal}] }` | 列出可写日历，供设置页「写入哪个日历」下拉（见 §7.7）；无权限时返回空数组 |
| `clipboard.read` | `{}` | `clipboard.read.result { text: string }` | Android 12+ 会弹系统「已粘贴」提示；仅前台调用一次，不轮询 |

### 4.2 Native → Web

| type | payload | 时机 |
| --- | --- | --- |
| `bootstrap` | `{ platform: "android", timeZone, apiLevel, permissions, notification: {enabled} }` | WebView 加载完成后立即发，Web 侧据此把「读日历」从 `.ics` 快照切成实时查询 |
| `share.payload` | `{ source: MessageSource, text?, imageDataUrls?: string[] }` | 收到 `ACTION_SEND` / `ACTION_SEND_MULTIPLE`；`source.type = "share"`，`capturedAt` 为收到 Intent 的时刻 |
| `notification.payload` | `{ source: MessageSource, text, originApp }`（内测版） | `NotificationListenerService` 命中日程关键词时；`source.type = "notification"` |
| `calendar.query.result` / `calendar.insert.result` | 见上 | 对请求的应答，`requestId` 原样回传 |

### 4.3 Kotlin 骨架（关键部分）

```kotlin
class Bridge(private val ctx: Context, private val web: WebView) {
    private val resolver get() = ctx.contentResolver

    @JavascriptInterface
    fun post(message: String) {
        val req = JSONObject(message)
        when (req.getString("type")) {
            "calendar.query" -> {
                val rows = CalendarStore.query(resolver, daysBack = 30, daysForward = 30)
                reply(req, "calendar.query.result", JSONObject().put("rows", rows))
            }
            "calendar.insert" -> {
                val result = CalendarStore.insertAll(resolver, req.getJSONObject("payload").getJSONArray("events"))
                reply(req, "calendar.insert.result", result)
            }
            else -> reply(req, "error", JSONObject().put("message", "unknown type"))
        }
    }

    private fun reply(req: JSONObject, type: String, payload: JSONObject) {
        val envelope = JSONObject()
            .put("v", 1).put("type", type)
            .put("requestId", req.optString("requestId"))
            .put("payload", payload)
        web.post { web.evaluateJavascript("window.__calendarBridge(${JSONObject.quote(envelope.toString())})", null) }
    }
}
```

`CalendarStore.query` 用 `CalendarContract.Instances`（超过 ±30 天用 `Events` + `RRULE` 规则判定，避免展开过深）：

```kotlin
val uri = CalendarContract.Instances.CONTENT_URI.buildUpon()
    .appendPath(startMs.toString()).appendPath(endMs.toString()).build()
val projection = arrayOf(
    Instances.EVENT_ID, Instances.TITLE, Instances.BEGIN, Instances.END,
    Instances.ALL_DAY, Instances.EVENT_TIMEZONE, Instances.RRULE,
    Instances.EVENT_LOCATION, Instances.CALENDAR_ID,
)
resolver.query(uri, projection, null, null, "${Instances.BEGIN} ASC")
```

写入时 `RRULE` 要放进 `CalendarContract.Events` 的 `RRULE` 列（不是 `Instances`），提醒走 `Reminders` 表：

```kotlin
val values = ContentValues().apply {
    put(Events.CALENDAR_ID, calendarId)
    put(Events.TITLE, event.title)
    put(Events.DTSTART, startMs)
    put(Events.DTEND, endMs)
    put(Events.ALL_DAY, if (event.allDay) 1 else 0)
    put(Events.EVENT_TIMEZONE, event.timeZone ?: TimeZone.getDefault().id)
    event.rrule?.let { put(Events.RRULE, it) }
    event.location?.let { put(Events.EVENT_LOCATION, it) }
}
val eventUri = resolver.insert(Events.CONTENT_URI, values) ?: return failure
event.reminderMinutes?.let { minutes ->
    val eventId = ContentUris.parseId(eventUri)
    resolver.insert(Reminders.CONTENT_URI, ContentValues().apply {
        put(Reminders.EVENT_ID, eventId)
        put(Reminders.MINUTES, minutes)
        put(Reminders.METHOD, Reminders.METHOD_ALERT)
    })
}
```

## 5. 读先于写（M1 时序）

1. Web 启动 → 发 `calendar.permissions`；`read=false` 则「读日历」按钮改为「导入 .ics 快照」降级路径，并在表格提示「未授权读日历，重复判定仅基于本次导入」。**不阻断解析与导出**。
2. Web 解析完成 → 发 `calendar.query`（±30 天）。
3. Native 返回 `rows` → Web 调 `parseCalendarContractRows(rows)` → 得到 `ExistingEvent[]`（与 `.ics` 适配器产物同构，`source: "calendar-contract"`）。
4. `findDuplicates(events, existing)` → `markDuplicates` → 命中项标「已存在」、默认不勾选。
5. 用户确认 → `calendar.insert`（只传勾选且 `!duplicateOf` 的条目，与 `.ics` 导出同一过滤规则）。
6. Native 逐条写 → 回 `inserted/failed` → Web 用 `calendar.query` 回读新 `_ID` 做二次核对（可选，失败不影响主流程）。

`lib/calendar-contract.ts` 已实现并单测（21 例）：兼容驼峰/列名两种键、毫秒时间戳/ISO/日期三种时间形态、全天归一化、坏行跳过、uid 重复跳过、`maxEvents` 截断、多日历提示。

## 6. 权限与合规

| 项 | 处理 |
| --- | --- |
| `READ_CALENDAR` / `WRITE_CALENDAR` | 都在使用点按需申请（先读后写）；拒绝时降级，不退出、不反复弹 |
| 上架目标 | 国内应用商店（不做 Google Play 审核）；隐私政策列明日历读写、截图/文本上传第三方模型 |
| 通知监听 | **不进商店版**，仅内测/侧载；首次开关必须用户手动去「通知使用权」页面 |
| 剪贴板 | 只在前台 App 内读取；Android 12+ 系统提示「已粘贴」要提前在 UI 说明 |
| 无障碍读屏 | 不做（input-routes §3 已定） |
| 目标日历 | 首次询问后记住（`CalendarTarget`），设置页可改；不默认写进「生日/节假日」日历 |

## 7. 里程碑拆解与验收

| 步骤 | 内容 | 验收 |
| --- | --- | --- |
| A1 | WebView 壳 + 静态产物打包 + `ACTION_SEND` 注入 | 分享一张截图 → Web 收到并解析出表格；E2E 手动清单通过 |
| A2 | `calendar.query` + `parseCalendarContractRows` + 查重 UI | 先在系统日历建「高等数学 11/4 14:00」→ 解析同一条 → 标「已存在」且默认不勾选 |
| A3 | `calendar.insert` + 回读核对 | 勾选 2 条写入系统日历可见；提醒生效；重复项未写入 |
| A4 | 前台剪贴板按钮 + 通知监听（内测） | 微信通知「明天 10 点开会」→ 生成日程；同会议多 App 推送只产生 1 条（U1 聚合） |
| A5 | 分层评测 | 按 `source.type` 报告：图片/文字/剪贴板/通知各 ≥30 条样本 |

### 7.1 A1 实现记录（2026-10-30，可构建）

**已落地**（`android/` 与 Web 侧 `scripts/build-webview.mjs`、`lib/native-bridge.ts`）：

| 层 | 文件 | 作用 |
| --- | --- | --- |
| 构建 | `android/settings.gradle.kts`、`android/build.gradle.kts`、`android/app/build.gradle.kts` | AGP 8.7.3 + Kotlin 2.0.21，`compileSdk 35` / `minSdk 26` / `targetSdk 35`，包名 `org.doublehundred.calendaragent` |
| 壳 | `android/app/src/main/java/org/doublehundred/calendaragent/MainActivity.kt` | `WebViewAssetLoader`（`"/"` → assets 根）+ `CalendarBridge` JS 接口 + `ACTION_SEND` 文本注入 + 权限申请 |
| 数据 | `.../CalendarStore.kt` | `CalendarContract.Instances` 读（`uid=cc:<eventId>@<begin>`）、`Events`+`Reminders` 写、`primaryCalendarId` 选取 |
| Web 适配 | `lib/native-bridge.ts` | `isNativeShell()` / `requestNative()` / `startNativeBridge()`，bootstrap 与 `share.payload` 分发 |
| 打包 | `scripts/build-webview.mjs`（`pnpm build:webview`） | `NEXT_STATIC_EXPORT=1` 静态导出 `out/` → `android/app/src/main/assets/` |

**构建命令（CLI 复现）**：

```powershell
# 1) 前置：JDK 21（%USERPROFILE%\tools\jdk-21.0.13）+ SDK 路径（android/local.properties）
$env:JAVA_HOME = "$env:USERPROFILE\tools\jdk-21.0.13"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
# 2) 先出 Web 产物（仓库根执行）
node scripts/build-webview.mjs
# 3) 再打 APK
cd android; .\gradlew.bat assembleDebug
# 产物：android/app/build/outputs/apk/debug/app-debug.apk（≈2.4 MB，21 个 assets 文件）
```

Android Studio 打开 `android/` 目录即可（自动同步 Gradle；JDK 选 21，SDK 指向 `%LOCALAPPDATA%\Android\Sdk`）。

**三个必须知道的坑（均已修，勿回退）**：

1. **`const val` 不能是 Array**：`private const val CALENDAR_PERMISSIONS = arrayOf(...)` 编译报 `Const 'val' has type 'kotlin.Array<kotlin.String>'`，改 `private val`。
2. **AGP 会静默丢弃下划线开头的目录**：`mergeDebugAssets` 后 APK 里 `assets/_next/**` 全部消失（只剩 index.html，WebView 白屏）。`build-webview.mjs` 已把 `_next/` 改名 `web_next/`、`_not-found/` 改名 `not-found-dir/`，并把文本产物里的路径引用同步替换；脚本末尾会校验「无下划线目录 / 无 `/_next/` 残留」，不通过直接失败。
3. **Gradle JVM 不读 Windows 系统代理**：`%USERPROFILE%\.gradle\gradle.properties` 里需写 `systemProp.https.proxyHost=127.0.0.1` / `proxyPort=7897`（Clash mixed-port），否则 wrapper 校验 distributionUrl 失败。
4. **https 静态页 + http 本地 mock = Mixed Content 被拦**：静态产物跑在 `https://appassets.androidplatform.net`，若 Base URL 填 `http://10.0.2.2:4567/v1`（模拟器打宿主），WebView 会直接拦掉请求，前端只看到 `TypeError: Failed to fetch`。debug 包已在 `MainActivity` 里开 `MIXED_CONTENT_ALWAYS_ALLOW`（release 不开，线上端点必须 https）。

**A1 已验/待验**：`assembleDebug` 成功、APK 内 21 个 assets 与 `android/app/src/main/assets` 一一对应；Web 侧 `tsc --noEmit` 0 错误、vitest 177 全绿；`node scripts/verify-webview-assets.mjs`（`pnpm verify:webview`）用本地静态服务器 + Chrome 加载改名后的产物，验证「渲染成功、无 404、无控制台错误」（截图 `e2e/artifacts/14-webview-assets.png`）。真机/模拟器上的「分享 → 解析 → 表格」与 Bridge 往返留待 Android Studio 安装验收。

> 注意：`verify:webview` 只证明 **静态产物**（`web_next/` 改名与引用重写）是好的，不覆盖 WebView 的 `addJavascriptInterface`、`ACTION_SEND` 和 `CalendarContract`——那三样必须在模拟器/真机上验。

### 7.2 A2 实现记录：读系统日历 → 查重（2026-10-30，Web 侧已接线）

Web 侧现在能在壳里直接拿系统日历做写前查重，浏览器里行为不变（仍是 `.ics` 快照）：

| 文件 | 改动 |
| --- | --- |
| `app/page.tsx` | `refreshNativeCalendar()`：`calendar.permissions` → `calendar.query(30,30)` → `parseCalendarContractRows` → `nativeCalendar` state；`existingEvents` 把「系统日历实时 + `.ics` 快照」合成一份喂给 `findDuplicates`；收到 `bootstrap` 且已授权时自动读一次；顶栏在壳里多一个「系统日历 · N」按钮（`data-testid="refresh-native-calendar"`，可手动重读） |
| `lib/native-bridge.ts` | 复用既有 `requestCalendarPermissions()` / `queryCalendarNative()`；`NativeRawRow` 与 `CalendarContract` 列名对齐 |
| `lib/calendar-contract.ts` | 复用 A1 前落地的行适配器（不改） |

行为约定：
- 未授权读日历 → toast「未授权读日历，暂按 .ics 快照查重」，不影响解析与导出。
- Android 读到的重复项与快照重复项一视同仁：标「已存在」、默认取消勾选；用户手动勾选仍可导出。
- 每次进入壳或点按钮都会重新 query（前后 30 天），不缓存到 localStorage——系统日历才是事实来源。

**验证**：`e2e/run.mjs` 新增用例「Android 壳：Bridge 读系统日历后查重并标『已存在』」——用 `context.addInitScript` 伪造 `window.CalendarBridge`（应答 `calendar.permissions` / `calendar.query`，并主动下发 `bootstrap`），断言顶栏出现「系统日历 · 1」、解析同名日程后出现「已存在」徽标且只剩 1 条勾选（截图 `e2e/artifacts/15-native-calendar-dedupe.png`）。e2e 21/21 通过。

### 7.3 A3 实现记录：写系统日历 + 回读核对（2026-10-30）

| 文件 | 改动 |
| --- | --- |
| `lib/native-insert.ts`（新） | `toNativeInsertEvent(s)`：`ParsedEvent` → 原生 `insertOne` 认识的字段白名单（`title`/`startAt`/`endAt`/`allDay`/`timeZone`/`rrule`/`location`/`reminderMinutes`），空值不下发；`verifyInsertedEvents(inserted, existing)`：写入后按「标题 + 开始日」核对（标题一致即视为命中，兼容系统改写开始时刻），返回 `{verified, missing}` |
| `components/CalendarTable.tsx` | 新增可选 `onWriteToCalendar` / `writing`：壳里在「导出 .ics」旁多一个「写入系统日历」按钮（`data-testid="write-native-calendar"`），浏览器不传该 prop 则不渲染 |
| `components/MessageList.tsx` | 透传 `onWriteToCalendar(message)` 与 `writingMessageId` |
| `app/page.tsx` | `handleWriteNative(message)`：取勾选事件 → `insertCalendarNative` → **回读**（`queryNativeEvents`）→ `verifyInsertedEvents` → 刷新 `nativeCalendar`；提示区分「全部写入且回读通过」「部分失败」「写入成功但回读没找到」三种 |

行为约定：
- 只写勾选条目；重复项默认未勾选，因此默认不会被重复写入。用户手动勾选重复项则按用户意愿写入。
- 部分失败不回滚（原生 `insertAll` 逐条写、逐条报错），toast 里给第一条失败原因。
- 写完立刻回读：系统日历改写/丢弃的事件会被识别为「回读没找到」，提示用户去系统日历确认，而不是假装成功。
- 回读失败（Bridge 超时等）不掩盖写入结果，只降级为「无法核对」。

**验证**：`tests/native-insert.test.ts` 7 个用例（字段白名单、空标题回退、全天事件、批量顺序、核对命中/退化命中/missing）；e2e 在原生用例里扩展「点『写入系统日历』→ 提示『已写入系统日历 1 条（回读核对通过）』→ 顶栏变『系统日历 · 2』」（截图 `e2e/artifacts/16-native-write-verify.png`）。单测 184 全绿、e2e 21/21。

### 7.4 A4 实现记录：前台剪贴板 + 通知监听（内测版，2026-10-30）

| 文件 | 改动 |
| --- | --- |
| `.../NotificationRelay.kt`（新） | `NotificationListenerService`：过滤本应用通知 / 常驻 / 前台服务 / 无文字通知，把「标题：正文」+ 包名 + `postTime` 转成 `notification.payload`；用 `CopyOnWriteArrayList` 维护监听者，Activity `onDestroy` 注销 |
| `AndroidManifest.xml` | 注册 `NotificationRelay`，`android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"`（用户手动授予「通知使用权」后系统才绑定） |
| `.../MainActivity.kt` | Bridge 新增 `notification.status`（读 `Settings.Secure.enabled_notification_listeners` 判断是否已授权）、`notification.openSettings`（跳系统设置）；`bootstrap` 带上 `notification.enabled`；`readClipboard` 走 `ClipboardManager.primaryClip`（已有） |
| `lib/native-bridge.ts` | 新增 `notificationStatus()` / `openNotificationSettings()` |
| `components/Composer.tsx` | 「读剪贴板」按钮支持 `onReadClipboard` 注入：壳里走原生 `clipboard.read`，浏览器仍用 `navigator.clipboard` |
| `app/page.tsx` | 处理 `notification.payload`：注入输入框并把来源标为「通知 · 包名」；`share.payload` 来源标为「系统分享」；`pendingSource` 保证注入内容的 `source` 在发送时随行带上；`bootstrap` 里通知未授权时弹带「去开启」动作的 toast |

合规边界（与 [input-routes.md](./input-routes.md) §6 一致）：通知监听**只做内测/侧载版**，国内商店版默认不带这个入口；通知内容不做本地留存，进 Web 层后与手输文本同等对待（解析时只看 `capturedAt` 与文本）。

**验证**：e2e 原生用例继续扩展——http mock 桥接应答 `clipboard.read`（读回「下周二下午三点图书馆还书」并断言输入框内容）、主动推 `notification.payload`（断言输入框被填充、发送后消息来源显示「通知 · com.tencent.mm」，截图 `e2e/artifacts/17-native-notification.png`）。`assembleDebug` 通过（含通知监听 Service），e2e 21/21、单测 184 全绿。

### 7.5 真机/模拟器联调记录（2026-10-30，Android Studio MCP）

**环境**：`androidstudio` MCP（`asmcp-start.ps1`，73 个 `as_*` 工具）+ `Medium_Phone_API_37.0`（API 37 / Google Play 镜像）；本机 mock 模型 `node e2e/mock-llm.mjs 4567`，壳里 Base URL 填 `http://10.0.2.2:4567/v1`。

**已验（设备上真实 WebView，非浏览器模拟）**：

| 项 | 结果 |
| --- | --- |
| 静态产物加载 | 首屏直接渲染「配置你的模型」向导，无白屏/无 404 |
| Bridge bootstrap | 顶栏出现「系统日历 · 0」按钮，`calendar.permissions` + `calendar.query` 往返成功 |
| 解析链路 | mock 模型返回 2 条日程，表格/勾选/工具栏正常 |
| 写入错误分支 | 「写入系统日历」→ toast「已写入 0 条，1 条失败：没有可写的系统日历」（明确报错，不假成功） |

**环境限制（已被 §7.6 解决）**：模拟器是全新 Google Play 镜像，**没登录任何账号 ⇒ 系统日历里 0 个日历**；`CalendarContract` 又不允许非 sync-adapter 直接写 `account_name`（`adb shell content insert` 报 `Only sync adapters may write to account_name`）。这暴露了一个真实场景：新机/无账号设备上「写系统日历」必然失败。解决方式见 §7.6（应用自动创建 `ACCOUNT_TYPE_LOCAL` 本地日历）。

**设备联调脚本**：`scripts/android-device-smoke.mjs` —— WebView CDP（`adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>`）+ Playwright 驱动设备内页面：注入 mock 配置 → 断言 Bridge 按钮 → 发文本解析 → 点「写入系统日历」→ 断言回读通过 → 再发同一条断言「已存在」且自动取消勾选。截图落 `e2e/artifacts/20-device-*` ~ `24-device-duplicate.png`。另有 `scripts/android-diag-bridge.mjs`（`--snapshot` 模式一次打印 permissions/notification/ensure/query 的原始回包，排查桥问题用）。

### 7.6 无账号设备：自动创建本地日历（2026-10-30，设备上验证通过）

**问题**：`CalendarContract` 的模型是「先有日历，才能写事件」。真机一般有账号同步出来的日历，但没有 Google 账号/未登录/纯本地设备上日历表是空的，写入直接失败。用户明确要求：**不能靠用户自己去别处建日历账号，也不能依赖 Google 服务**。

**方案（三层，从轻到重）**：

1. **写前 ensure**：`CalendarStore.ensureWritableCalendar(context)` —— 有可写日历（`primaryCalendarId()`：VISIBLE=1 且 access≥CONTRIBUTOR，优先 IS_PRIMARY）就直接用；一个都没有就创建 `ACCOUNT_TYPE_LOCAL` 本地日历：

   | 字段 | 值 |
   | --- | --- |
   | `ACCOUNT_NAME` | `CalendarAgent` |
   | `ACCOUNT_TYPE` | `CalendarContract.ACCOUNT_TYPE_LOCAL` |
   | `NAME` | `calendar-agent-local` |
   | `CALENDAR_DISPLAY_NAME` | 日程 Agent |
   | `CALENDAR_ACCESS_LEVEL` / `OWNER_ACCOUNT` | `CAL_ACCESS_OWNER` / `CalendarAgent` |
   | `VISIBLE` / `SYNC_EVENTS` | 1 / 1 |

   普通 `insert` 失败时回退 `CALLER_IS_SYNCADAPTER=true` 的 URI 形式（部分 ROM 只认这个）。返回 `{ calendarId, created }`，Web 侧据此提示「已创建本地日历「日程 Agent」（无需账号）」。
2. **桥接口**：新增 `calendar.ensure`（Web→Native），`lib/native-bridge.ts` 的 `ensureWritableCalendarNative(): Promise<{calendarId,created}>`；`refreshNativeCalendar()` 在读之前 ensure，`handleWriteNative()` 在写之前再 ensure（幂等）。
3. **兜底**：若 provider 连本地日历也拒绝创建，写入仍报明确错误（`没有可写的系统日历，且创建本地日历失败`），用户可改用「导出 .ics」；**全程只用 AOSP `CalendarContract`，不需要 GMS、不需要账号、不联网**。

**设备验证（emulator-5556，API 37，未登录任何账号）**：

```
content query calendars → _id=1, account_name=CalendarAgent, account_type=LOCAL,
                          calendar_displayName=日程 Agent, calendar_access_level=700, visible=1
content query events    → calendar_id=1, 高等数学（第 3–10 周） dtstart=1793772000000
                          eventTimezone=Asia/Shanghai rrule=FREQ=WEEKLY;BYDAY=WE;COUNT=8
                          提交实验报告 dtstart=1793980740000
```

`scripts/android-device-smoke.mjs`：**5/5 通过**（进入主界面 → Bridge bootstrap → 文本解析 2 条 → 写入并回读核对通过 → 重复添加识别「已存在」且默认不勾选）。

**结论**：M1 在「无 Google 账号、无 GMS 依赖」的纯本地设备上完成 A2/A3 闭环；本地日历对用户可见（系统日历 App 里显示「日程 Agent」），可自行删除，删掉后下次写入会重建。

### 7.7 设置项：写入哪个日历（2026-10-30）

**背景**：自动建本地日历解决了「没有日历」，但用户可能希望日程进自己常用的日历（比如手机厂商账号同步的日历），而不是进 App 私有日历。

**实现**：

| 层 | 改动 |
| --- | --- |
| 原生 | `CalendarStore.listCalendars(context)`：查 `Calendars`（`VISIBLE=1` 且 `CALENDAR_ACCESS_LEVEL>=CONTRIBUTOR`，按 `IS_PRIMARY DESC, _ID ASC`），返回 `{id, displayName, accountName, accountType, accessLevel, isPrimary, isLocal}`；`isLocal` 由 `ACCOUNT_TYPE_LOCAL` 判定 |
| 桥 | 新增 `calendar.list`（返回 `{calendars:[...]}`）；`lib/native-bridge.ts` 的 `listNativeCalendars()` |
| 设置 | `Settings.nativeCalendarId?: number \| null`（null = 自动），持久化在 `calendar-agent:settings`；`SettingsDialog` 新增「写入日历 → 目标日历」下拉（`data-testid="settings-calendar"`，选项含「自动」+ 各可写日历）+「刷新」按钮（`settings-calendar-reload`）；**只有壳内才显示该区块**（浏览器不传 `calendarOptions`） |
| 写入 | `handleWriteNative()`：`nativeCalendarId` 有值就直接 `calendar.insert(events, calendarId)`，不再 ensure；为「自动」时才 ensure（没有可写日历就建本地日历） |

**设备验证**（emulator-5556，先造两个日历：`日程 Agent`(id=1) + 测试日历(id=2)）：

```
下拉选项 = 自动 / 日程 Agent（主日历）· CalendarAgent（本地） / 测试日历（主日历）· TestSync（本地）
选 id=2 保存 → localStorage.nativeCalendarId=2 → 写入 2 条 → toast「已写入系统日历 2 条（回读核对通过）」
content query events → 新增行 calendar_id=2（选 id=1 时则写进 calendar_id=1）
```

脚本：`scripts/android-device-settings-calendar.mjs`（`TARGET_CALENDAR_ID=2` 指定目标；截图 `e2e/artifacts/25-device-settings-calendar.png`、`26-device-write-target-calendar.png`）。

**顺带修掉的真实 bug**：`calendar.permissions` 的回包原本 `requestId` 写死为 `""`（只为 bootstrap 设计），而 Web 侧 `requestCalendarPermissions()` 用 requestId 匹配 Promise ⇒ **每次手动点「读取系统日历」都会等 5s 后报「原生调用超时：calendar.permissions」**。现在 `MainActivity` 记录 `pendingPermissionRequestId` 并在回包里带回，权限授予回调也用它回填；bootstrap 主动下发时仍为空（Web 侧本就不等它）。

### 7.8 布局修复：输入框固定在底部（2026-10-30）

**现象**：手机上整页可以上下滚，输入框跟着内容一起滚走，不在底部固定。

**根因**：`CalendarTable` 里给无障碍用的 `<caption class="sr-only">` 是 `position: absolute`，而祖先链上没有定位元素 ⇒ 包含块退化成**初始包含块**，这些 caption 以「静态位置」参与文档滚动尺寸计算，把 `documentElement.scrollHeight` 撑到 3172px（视口 914px），于是整页可滚。

**修复**：
1. `app/page.module.css` 的 `.scrollArea` 加 `position: relative`（caption 的包含块变成这个滚动容器，溢出被 `overflow-y:auto` 吃掉）+ `overscroll-behavior: contain`（触底不带动整页橡皮筋）。
2. `app/layout.tsx` 的 `viewport` 加 `interactiveWidget: "resizes-content"`：软键盘弹出时缩小布局视口，避免输入框被键盘顶出可视区。

**验证**（设备 CDP 量）：修复前 `doc.scrollH=3172 / scrollY=276`；修复后 **`scrollH=914 = clientH`、`scrollY=0`**，`composerArea` 固定在 820–914（视口底部），`document.elementFromPoint` 命中发送按钮本身。

**调试脚本**：`scripts/android-layout-check.mjs`（视口/文档/各层矩形）、`scripts/android-layout-hit.mjs`（命中测试 + `elementsFromPoint`）、`scripts/android-layout-overflow.mjs`（找出撑高文档的元素）、`scripts/android-keyboard-diag.mjs`（填充前后视口与 `visualViewport` 变化）、`scripts/android-page-state.mjs`（toast/表格数量/末尾文本快照）。**坑**：软键盘弹出后 `visualViewport` 会偏移，Playwright 的坐标点击会打偏 —— 设备脚本里要么按 Enter 发送、要么先 `blur()` 再点。

## 8. 风险
| 风险 | 影响 | 应对 |
| --- | --- | --- |
| WebView 版本碎片 | `navigator.clipboard`、`Intl` 时区行为差异 | 关键能力做特性检测 + 降级按钮；低版本 WebView 提示升级 |
| ROM 差异 | 小米/华为等对 `CalendarContract` 直写可能不落主日历 | A3 必须先覆盖主流机型内测；写失败降级 `INSERT` Intent 让用户确认 |
| 时区 | `EVENT_TIMEZONE` 缺失时按设备时区 | 已按 fallbackTimeZone 处理；导出 `.ics` 用 TZID |
| 工具链 | JDK 25 不兼容 AGP 8.x；无 Gradle | 动手前先装 JDK 21 + 生成 wrapper，写进部署记录 |
| 包体 | Web 产物 + 模型 Key 输入页 | 不内置 Key，沿用 BYO Key；静态资源走本地 asset，不依赖公网 |

## 9. 未决

- U-A1：~~Web 产物用 `file:///android_asset` 还是内嵌 `WebViewAssetLoader`~~ → **已定**：`WebViewAssetLoader` + `https://appassets.androidplatform.net/index.html`（A1 已按此实现）。
- U-A2：`calendar.insert` 是否要在原生侧再跑一次「标题+时间」查重（双保险 vs 逻辑分叉）——倾向不在原生重复实现，只做回读核对。
- U-A3：包名与签名密钥（放 `keystore/` 忽略提交，见 Gitea 备份规范）。
