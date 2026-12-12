import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "莆声 · 莆田话互译实验",
  description: "莆田话与普通话双向试译，支持原声回放和本机常用句。方言识别仍需人工核对。",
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
