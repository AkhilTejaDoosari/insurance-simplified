import type { Metadata } from "next";
// Type: the visitor's system font, named in globals.css; no font is bundled or fetched
// (owner 2026-12-04).
import "./globals.css";
import SiteHeader from "@/app/components/SiteHeader";
import DemoBanner from "@/app/components/DemoBanner";
import { RELOAD_OLD_PAGE } from "@/app/lib/reload-old-page";

export const metadata: Metadata = {
  title: "Insurance Simplified",
  description:
    "Understand and compare US health plans (Summary of Benefits and Coverage), with every value linked to its page.",
  icons: { icon: "/insurance-simplified-icon.png" },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <script dangerouslySetInnerHTML={{ __html: RELOAD_OLD_PAGE }} />
      </head>
      <body>
        <DemoBanner />
        <SiteHeader />
        {children}
      </body>
    </html>
  );
}
