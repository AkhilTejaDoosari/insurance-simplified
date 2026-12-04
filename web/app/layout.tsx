import type { Metadata } from "next";
// V2 fonts on every page (docs/v2/design.md "Type", D-038), self-hosted from the
// installed @fontsource packages (OFL-1.1, D-050): the @font-face rules are global, the
// families are named in globals.css.
import "@fontsource-variable/bricolage-grotesque/opsz.css";
import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/400-italic.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "./globals.css";
import SiteHeader from "@/app/components/SiteHeader";
import DemoBanner from "@/app/components/DemoBanner";

export const metadata: Metadata = {
  title: "Insurance Simplified",
  description:
    "Understand insurance documents or compare plans with source evidence.",
  icons: { icon: "/insurance-simplified-icon.png" },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head></head>
      <body>
        <DemoBanner />
        <SiteHeader />
        {children}
      </body>
    </html>
  );
}
