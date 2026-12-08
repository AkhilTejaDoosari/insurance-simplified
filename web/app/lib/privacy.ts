// Privacy wording the owner approved (D-089, 2026-12-08). The upload screen links to the
// privacy page's scanned-pages section; both read these strings, so they cannot drift.

export const SCANNED_PAGES_ANCHOR = "scanned-pages";
export const SCANNED_PAGES_HREF = `/privacy#${SCANNED_PAGES_ANCHOR}`;

export const SCANNED_PAGES_POLICY =
  "Scanned pages of uploaded documents may be processed by Google Cloud Document AI to read text. " +
  "Extracted data is stored and personalised only on our servers.";

/** The line under the upload button; "Learn more" links to the section above. */
export const SCANNED_UPLOAD_NOTE = "Scanned documents may be read by a third-party OCR service.";
export const SCANNED_UPLOAD_LINK = "Learn more";
