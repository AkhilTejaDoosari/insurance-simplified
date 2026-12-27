"use client";

/** The last safety net: shown when a page cannot start at all, instead of the browser's
 *  technical text. It replaces the whole page, so it needs no other file of ours. */
export default function GlobalError() {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", maxWidth: 560, margin: "15vh auto", padding: "0 20px", lineHeight: 1.5 }}>
        <main role="alert">
          <h1 style={{ fontSize: 28 }}>Something went wrong on our side</h1>
          <p>The page couldn&apos;t load. Your documents were not changed. Please load it again.</p>
          <button type="button" style={{ font: "inherit", padding: "10px 18px", cursor: "pointer" }} onClick={() => window.location.reload()}>
            Load again
          </button>
        </main>
      </body>
    </html>
  );
}
