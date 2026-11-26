$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await($op, $resultType) {
  $m = $asTaskGeneric.MakeGenericMethod($resultType)
  $task = $m.Invoke($null, @($op))
  $task.Wait(-1) | Out-Null
  return $task.Result
}

Write-Output "== 1) 加载 WinRT 类型 =="
$type = [Windows.UI.Notifications.Management.UserNotificationListener, Windows.UI.Notifications, ContentType = WindowsRuntime]
Write-Output ("type = " + $type.FullName)

Write-Output "== 2) 取 Current =="
try {
  $listener = [Windows.UI.Notifications.Management.UserNotificationListener]::Current
  Write-Output ("listener = " + ($listener -ne $null))
} catch {
  Write-Output ("FAILED: " + $_.Exception.GetType().FullName + " - " + $_.Exception.Message)
  exit 1
}

Write-Output "== 3) 现有授权状态 =="
$status = $listener.GetAccessStatus()
Write-Output ("status = " + $status)

if ("$status" -ne "Allowed") {
  Write-Output "== 4) 请求授权（可能弹窗） =="
  try {
    $res = Await ($listener.RequestAccessAsync()) ([Windows.UI.Notifications.Management.UserNotificationListenerAccessStatus])
    Write-Output ("request result = " + $res)
  } catch {
    Write-Output ("REQUEST FAILED: " + $_.Exception.GetType().FullName + " - " + $_.Exception.Message)
    exit 2
  }
}

Write-Output "== 5) 读取通知 =="
try {
  $items = Await ($listener.GetNotificationsAsync([Windows.UI.Notifications.NotificationKinds]::Toast)) ([System.Collections.Generic.IReadOnlyList[Windows.UI.Notifications.UserNotification]])
  Write-Output ("count = " + $items.Count)
  foreach ($n in $items) {
    $app = $n.AppInfo.DisplayInfo.DisplayName
    $t = $n.Notification.Visual.Bindings[0].GetTextElements() -join " | "
    Write-Output ("[$app] " + $t)
  }
} catch {
  Write-Output ("READ FAILED: " + $_.Exception.GetType().FullName + " - " + $_.Exception.Message)
  exit 3
}
