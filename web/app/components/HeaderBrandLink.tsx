"use client";

export default function HeaderBrandLink() {
  const home = "/";
  return (
    <a
      className="site-header__brand"
      href={home}
      aria-label="Insurance Simplified home"
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        const state = { ...window.history.state, appPage: "welcome" };
        window.history.pushState(state, "", home);
        window.dispatchEvent(new PopStateEvent("popstate", { state }));
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a small decorative static icon; next/image adds nothing here */}
      <img src="/insurance-simplified-icon.png" alt="" aria-hidden="true" />
      <span className="site-header__wordmark">
        Insurance<b>Simplified</b>
      </span>
    </a>
  );
}
