import Link from "next/link";

/** On every page, from the root layout: the way to the privacy notice (FR-016). */
export default function SiteFooter() {
  return (
    <footer className="site-footer">
      <Link href="/privacy">Privacy</Link>
    </footer>
  );
}
