/** Owner order 2026-12-04 (demo-first): the live app is an unlisted interview demo. Every page
 *  carries this notice: it sits in the root layout (so `/`, every DemoApp screen, /demo,
 *  /view/... and the error and not-found pages show it), in the page flow above everything
 *  else (never fixed or sticky, so it covers no content at any width), and it cannot be
 *  dismissed. Light theme only (D-038). The 24 hours are the session lifetime
 *  (app/lib/ops/session-lifetime.ts, docs/operations.md §2). */
export const DEMO_BANNER_TEXT =
  "Demo - use sample or public plan documents, not personal medical information. Deleted after 24 hours.";

export default function DemoBanner() {
  return (
    <div className="demo-banner" role="note" aria-label="Demo notice">
      <p className="demo-banner__text">{DEMO_BANNER_TEXT}</p>
    </div>
  );
}
