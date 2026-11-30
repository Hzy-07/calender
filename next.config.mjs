/** @type {import('next').NextConfig} */
// NEXT_STATIC_EXPORT=1 时输出纯静态站点（Android WebView 壳用）；
// 默认仍是普通 Next 构建（Web demo 本地开发/部署不受影响）。
const isStaticExport = process.env.NEXT_STATIC_EXPORT === "1";

const nextConfig = {
  reactStrictMode: true,
  // 构建目录可配置：让 build / build:webview 不覆盖 dev 的 .next
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  // 关闭开发态悬浮指示器，避免遮挡演示截图（生产构建本就不显示）
  devIndicators: false,
  ...(isStaticExport
    ? {
        output: "export",
        trailingSlash: false,
        images: { unoptimized: true },
      }
    : {}),
};

export default nextConfig;
