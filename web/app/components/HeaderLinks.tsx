import Link from "next/link";

/** At the top of every page, beside each other (owner 2026-12-27): the measured accuracy and the
 *  privacy notice (FR-016). /demo has invented plans, so it shows only the notice. */
export default function HeaderLinks({ accuracy = true }: { accuracy?: boolean }) {
  return (
    <nav className="header-links" aria-label="About this site">
      {accuracy && <Link href="/accuracy">How accurate is this?</Link>}
      <Link href="/privacy">Privacy</Link>
    </nav>
  );
}
