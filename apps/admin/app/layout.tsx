import type { Metadata } from "next";
import type { ReactNode } from "react";

import { AdminThemeProvider, adminThemeScript } from "../components/theme-provider";
import "./globals.css";
import "./admin-app.css";

export const metadata: Metadata = {
  title: "Beryl Shelter Admin",
  description: "Beryl Shelter Admin Portal",
  icons: { icon: "/brand/beryl-shelter-logo.png" },
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: adminThemeScript }} />
      </head>
      <body>
        <AdminThemeProvider>{children}</AdminThemeProvider>
      </body>
    </html>
  );
}
