// Applies the saved (or OS) theme before the first paint, so dark-mode users never see a flash of the light
// theme while the app loads. Served from our own origin, so the strict CSP (script-src 'self') allows it.
// Keep in sync with web/src/lib/theme.ts.
;(function () {
  try {
    var p = localStorage.getItem("orca-theme")
    var dark = p === "dark" || ((p === null || p === "system" || (p !== "light" && p !== "dark")) && window.matchMedia("(prefers-color-scheme: dark)").matches)
    if (dark) document.documentElement.classList.add("dark")
  } catch {
    /* storage unavailable: the app applies the OS preference once it loads */
  }
})()
