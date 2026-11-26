<#
.SYNOPSIS
  轮询 Windows 通知中心，把新通知投递给本地桥（notify-bridge.mjs）。

.DESCRIPTION
  依赖 WinRT 的 UserNotificationListener：无需装 App，但需要在系统里允许一次
  「通知访问」权限（本机已授权 → GetAccessStatus() = Allowed）。

.PARAMETER IncludeExisting
  启动时把通知中心里已有的通知也投递一遍（默认只投递启动之后新到的）。

.PARAMETER IntervalSeconds
  轮询间隔，默认 2 秒。

.PARAMETER Bridge
  桥地址，默认 http://127.0.0.1:3101

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\win\notification-collector.ps1
#>
param(
  [switch]$IncludeExisting,
  [int]$IntervalSeconds = 2,
  [string]$Bridge = "http://127.0.0.1:3101"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
[Windows.UI.Notifications.Management.UserNotificationListener, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.UI.Notifications.NotificationKinds, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  })[0]

function Await($operation, $resultType) {
  $method = $asTaskGeneric.MakeGenericMethod($resultType)
  $task = $method.Invoke($null, @($operation))
  $task.Wait(-1) | Out-Null
  return $task.Result
}

$listener = [Windows.UI.Notifications.Management.UserNotificationListener]::Current
if ($null -eq $listener) {
  throw "拿不到 UserNotificationListener（系统可能未授予通知访问权限）"
}

$status = $listener.GetAccessStatus()
Write-Output "[collector] 通知访问权限: $status"
if ("$status" -ne "Allowed") {
  throw "通知访问权限不是 Allowed（当前 $status）；请先在系统设置里允许"
}

$seen = @{}
$firstRound = $true
Write-Output "[collector] 开始轮询，每 $IntervalSeconds 秒一次；桥: $Bridge"

while ($true) {
  try {
    $items = Await ($listener.GetNotificationsAsync([Windows.UI.Notifications.NotificationKinds]::Toast)) ([System.Collections.Generic.IReadOnlyList[Windows.UI.Notifications.UserNotification]])
    foreach ($notification in $items) {
      $id = [string]$notification.Id
      if ($seen.ContainsKey($id)) { continue }
      $seen[$id] = $true

      if ($firstRound -and -not $IncludeExisting) { continue }

      $app = $notification.AppInfo.DisplayInfo.DisplayName
      $appId = $notification.AppInfo.AppUserModelId

      $title = ""
      $bodyParts = @()
      try {
        $bindings = $notification.Notification.Visual.Bindings
        foreach ($binding in $bindings) {
          $texts = @($binding.GetTextElements() | ForEach-Object { $_.Text })
          if ($texts.Count -gt 0) {
            if (-not $title) { $title = $texts[0] }
            if ($texts.Count -gt 1) { $bodyParts += $texts[1..($texts.Count - 1)] }
            break
          }
        }
      } catch {
        Write-Output "[collector] 解析文本失败: $($_.Exception.Message)"
      }

      $payload = @{
        id    = $id
        app   = $app
        appId = $appId
        title = $title
        body  = ($bodyParts -join "`n")
        at    = ([DateTimeOffset]$notification.CreationTime).ToUnixTimeMilliseconds()
      } | ConvertTo-Json -Compress

      try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
        Invoke-RestMethod -Uri "$Bridge/ingest" -Method Post -ContentType "application/json; charset=utf-8" -Body $bytes -TimeoutSec 3 | Out-Null
        Write-Output "[collector] 采集 [$app] $title"
      } catch {
        Write-Output "[collector] 投递失败（桥没起？）: $($_.Exception.Message)"
      }
    }
    $firstRound = $false
  } catch {
    Write-Output "[collector] 读取通知失败: $($_.Exception.Message)"
  }
  Start-Sleep -Seconds $IntervalSeconds
}
