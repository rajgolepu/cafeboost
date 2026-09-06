// Theme application — runs synchronously BEFORE React loads.
// Prevents FOUC and ensures landing pages respect device theme
// (Landing.tsx / CustomerLanding.tsx don't call useTheme, so without
// this the .dark class would never be set on those routes).
//
// External file (not inline in index.html) so the production
// Content-Security-Policy can keep script-src free of 'unsafe-inline'.
(function () {
  try {
    function resolve() {
      var saved = localStorage.getItem("cafeboost:theme");
      return saved === "light" || saved === "dark"
        ? saved
        : (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    }
    function apply() {
      var r = resolve();
      if (r === "dark") document.documentElement.classList.add("dark");
      else document.documentElement.classList.remove("dark");
      // Keep the theme-color metas in sync so the address bar / status bar
      // matches (index.html ships a light + dark media pair; set both).
      var metas = document.querySelectorAll('meta[name="theme-color"]');
      for (var i = 0; i < metas.length; i++) {
        metas[i].setAttribute("content", r === "dark" ? "#131110" : "#fbf9f7");
      }
    }
    apply();
    // Live-update the .dark class when the OS / browser theme changes
    // — required for landing pages that don't mount the useTheme hook.
    var mq = window.matchMedia("(prefers-color-scheme: dark)");
    // Safari < 14 uses addListener; modern browsers use addEventListener
    if (mq.addEventListener) mq.addEventListener("change", apply);
    else if (mq.addListener) mq.addListener(apply);
  } catch (e) { /* localStorage unavailable — defaults to :root (light) */ }
})();
