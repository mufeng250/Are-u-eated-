import type { Metadata } from "next";
import "./globals.css";
import "./motion.css";
import UserProvider from "@/components/user-provider";
import { SidebarProvider } from "@/components/app-sidebar";
import CartProvider from "@/components/cart-provider";
export const metadata: Metadata = {
  title: "今天吃什么 · 日常食事",
  description:
    "按预算、口味和忌口查看菜单，选择单品或搭配套餐。",
  robots: { index: false, follow: false },
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>
        <UserProvider>
          <SidebarProvider><CartProvider>{children}</CartProvider></SidebarProvider>
        </UserProvider>
      </body>
    </html>
  );
}
