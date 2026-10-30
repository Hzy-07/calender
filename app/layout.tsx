import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "日程 Agent · Web Demo",
  description:
    "把课件截图、群聊记录和口头安排，变成可以导入系统日历的日程。纯前端、BYO Key、导出 .ics。",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#3b6ef5",
  // 软键盘弹出时缩小布局视口（默认只缩可视视口），否则输入框会被键盘顶出屏幕
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}