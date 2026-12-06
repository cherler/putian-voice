import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "莆声 · 莆田话译普通话",
  description: "录下莆田话，回听原声，查看普通话译文。支持百炼音频理解、讯飞转写和本机常用句。",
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
