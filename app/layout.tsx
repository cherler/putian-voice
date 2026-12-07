import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "莆声 · 莆田话与普通话互译",
  description: "莆田话与普通话双向参考翻译，支持录音、文字输入和本机原声播放。",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="antialiased">{children}</body>
    </html>
  );
}
