/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // 关闭开发态悬浮指示器，避免遮挡演示截图（生产构建本就不显示）
  devIndicators: false,
};

export default nextConfig;