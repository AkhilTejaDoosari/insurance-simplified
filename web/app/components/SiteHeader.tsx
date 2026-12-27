"use client";

import { usePathname } from "next/navigation";
import HeaderBrandLink from "@/app/components/HeaderBrandLink";
import HeaderLinks from "@/app/components/HeaderLinks";

/** The previous screens' header (/view). The V2 screens at /, /demo, /accuracy and /privacy draw their own. */
export default function SiteHeader() {
  const pathname = usePathname();
  // "/", /demo, /accuracy and /privacy draw the V2 header themselves; /view keeps this one.
  if (pathname === "/" || pathname === "/accuracy" || pathname === "/privacy" || pathname === "/demo" || pathname?.startsWith("/demo/")) return null;
  return (
    <header className="site-header">
      <div className="site-header__inner">
        <HeaderBrandLink />
        <div className="topright">
          <span className="pill">Document-first. Evidence-led.</span>
          <HeaderLinks />
        </div>
      </div>
    </header>
  );
}
