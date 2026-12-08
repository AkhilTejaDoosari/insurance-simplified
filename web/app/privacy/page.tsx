import type { Metadata } from "next";
import { SCANNED_PAGES_ANCHOR, SCANNED_PAGES_POLICY } from "@/app/lib/privacy";

export const metadata: Metadata = { title: "Privacy · Insurance Simplified" };

// D-089 (owner 2026-12-08): the scanned-pages section the upload screen links to. The rest
// of the notice is docs/privacy-notice-draft.md, still awaiting the owner's review.
export default function PrivacyPage() {
  return (
    <main style={{ maxWidth: 720, margin: "0 auto", padding: "32px var(--gutter)" }}>
      <h1>Privacy</h1>
      <section id={SCANNED_PAGES_ANCHOR} aria-labelledby="scanned-pages-heading">
        <h2 id="scanned-pages-heading">Scanned pages</h2>
        <p>{SCANNED_PAGES_POLICY}</p>
      </section>
    </main>
  );
}
