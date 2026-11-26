Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
[Windows.UI.Notifications.Management.UserNotificationListener, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.UI.Notifications.NotificationKinds, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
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
$listener = [Windows.UI.Notifications.Management.UserNotificationListener]::Current
$items = Await ($listener.GetNotificationsAsync([Windows.UI.Notifications.NotificationKinds]::Toast)) ([System.Collections.Generic.IReadOnlyList[Windows.UI.Notifications.UserNotification]])
foreach ($n in $items) {
  $binding = $n.Notification.Visual.Bindings[0]
  Write-Output "----"
  Write-Output ("appId   = " + $n.AppInfo.AppUserModelId)
  Write-Output ("appName = " + $n.AppInfo.DisplayInfo.DisplayName)
  Write-Output ("id      = " + $n.Id)
  Write-Output ("created = " + $n.CreationTime.ToString("yyyy-MM-dd HH:mm:ss"))
  $texts = $binding.GetTextElements()
  Write-Output ("textCount = " + $texts.Count)
  $i = 0
  foreach ($t in $texts) {
    Write-Output ("  text[$i] type=" + $t.GetType().FullName + " value=" + ($t -as [string]) + " .Text=" + $t.Text)
    $i++
  }
  Write-Output ("title = " + $binding.GetTextElements()[0].Text)
}
