import type { Metadata, Viewport } from "next";
import { AntdRegistry } from "@ant-design/nextjs-registry";
import AntdProvider from "./antd-provider";
import "./globals.css";
import ExtensionAttributeGuard from "./extension-attribute-guard";
import PwaRegistration from "./pwa-registration";
import "./responsive.css";
import "./dark.css";

export const metadata: Metadata = {
  title: "708 La Thành | Quản lý tài chính",
  description: "Quản lý phòng, hóa đơn và thu chi nhà trọ.",
  applicationName: "708 La Thành",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "708 La Thành",
  },
  formatDetection: { telephone: false },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#15231b" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="vi" suppressHydrationWarning>
      <head>
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <script
          dangerouslySetInnerHTML={{
            __html:
              'try{var m=localStorage.getItem("rental-finance-theme");var d=m==="dark"||(m!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d)}catch(e){document.documentElement.classList.toggle("dark",matchMedia("(prefers-color-scheme: dark)").matches)}',
          }}
        />
      </head>
      <body suppressHydrationWarning>
        <ExtensionAttributeGuard />
        <AntdRegistry>
          <AntdProvider>
            <PwaRegistration>{children}</PwaRegistration>
          </AntdProvider>
        </AntdRegistry>
      </body>
    </html>
  );
}
