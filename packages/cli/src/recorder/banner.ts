/**
 * Injected on every new document. Stop button logs a magic string to console.
 */
export const BANNER_MAGIC = "__webcli_stop__";

export function getBannerScript(): string {
  return `
(function () {
  if (window.__webcli_banner) return;
  window.__webcli_banner = true;
  var d = document.createElement("div");
  d.setAttribute("data-webcli", "banner");
  d.style.cssText = "position:fixed;bottom:12px;right:12px;z-index:2147483647;font:12px/1.4 system-ui,sans-serif;background:#111;color:#fff;padding:10px 12px;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.35);max-width:min(360px,90vw)";
  d.innerHTML = '<div style="font-weight:600;margin-bottom:6px">WebCLI recording</div><div style="opacity:.9;margin-bottom:8px">Interact with the site. Press <strong>Stop</strong> or press Enter in the terminal when done.</div><button type="button" id="__wcli_stop" style="background:#22c55e;color:#052e16;border:none;padding:6px 12px;border-radius:6px;font-weight:600;cursor:pointer">Stop recording</button>';
  var add = function () {
    if (document.body) document.body.appendChild(d);
    else setTimeout(add, 10);
  };
  add();
  document.addEventListener("click", function (e) {
    if (e.target && e.target.id === "__wcli_stop") {
      console.debug("${BANNER_MAGIC}");
    }
  });
})();
`;
}
