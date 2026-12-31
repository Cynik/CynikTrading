/* Checks what the panel actually paints against the colors in force. Paste into
   the console of a trade page with the panel open; returns one line per kind of
   element. The other tests draw nothing, so they cannot catch this. */
(() => {
  const panel = document.getElementById("ph-panel");
  const root = document.documentElement;
  const probe = document.body.appendChild(document.createElement("div"));
  const rgb = (css) => {
    probe.style.color = "";
    probe.style.color = css;
    return probe.style.color ? parse(getComputedStyle(probe).color)[0] : null;
  };
  /* Every visible color in a computed value, as [r, g, b] out of 255. */
  function parse(text) {
    return [...String(text).matchAll(/(rgba?|color)\(([^()]*)\)/g)].map(([, kind, inner]) => {
      const n = inner.replace("srgb", "").split(/[\s,/]+/).filter(Boolean).map(Number);
      const scale = kind === "color" ? 255 : 1;
      return n.length > 3 && n[3] < 0.3 ? null : n.slice(0, 3).map((v) => v * scale);
    }).filter(Boolean);
  }
  /* Null for grays, which have no hue to tell apart. */
  const hue = ([r, g, b]) => {
    const top = Math.max(r, g, b), span = top - Math.min(r, g, b);
    if (top < 25 || span / top < 0.2) return null;
    const h = top === r ? (g - b) / span : top === g ? 2 + (b - r) / span : 4 + (r - g) / span;
    return Math.round((h * 60 + 360) % 360);
  };
  const near = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) <= 14;
  const own = (el, name) => getComputedStyle(el).getPropertyValue(name).trim();
  const page = (name) => own(root, name);
  const results = [];
  function check(label, selector, wanted, parts = ["backgroundImage", "backgroundColor"]) {
    const el = [...panel.querySelectorAll(selector)].find((e) => e.offsetHeight);
    if (!el) return results.push(`skip ${label}: not on screen`);
    const style = getComputedStyle(el);
    const painted = parts.flatMap((p) => parse(style[p])).map(hue).filter((h) => h !== null);
    const hues = wanted(el).filter(Boolean).map(rgb).filter(Boolean).map(hue).filter((h) => h !== null);
    const missing = hues.filter((h) => !painted.some((p) => near(p, h)));
    const stray = hues.length ? painted.filter((p) => !hues.some((h) => near(p, h))) : painted;
    const ok = !missing.length && (hues.length ? painted.length || !hues.length : true) && !stray.length;
    results.push(`${ok ? "ok  " : "FAIL"} ${label}: wants [${[...new Set(hues)]}] paints [${[...new Set(painted)]}]`);
  }
  const accent = () => [page("--ph-accent")];
  const accentBoth = () => [page("--ph-accent-from"), page("--ph-accent-to")];
  const themeBoth = () => [page("--ph-theme-from"), page("--ph-theme-to")];
  const worn = (el) => {
    const box = el.closest(".ph-styled-folder, .ph-colored") ?? el;
    return [own(box, "--row-a") || own(box, "--folder") || page("--ph-theme"), own(box, "--row-b")];
  };
  check("title text", ".ph-title", accent, ["color", "backgroundImage"]);
  check("selected tab", ".ph-tabs > [aria-selected=true], .ph-tabs > .ph-tab-active", accentBoth);
  check("nameplate", ".ph-plate", worn);
  check("tray bar", ".ph-tray-handle > .ph-bar-count", worn);
  /* A build's folder follows the character's own color, when it has one. */
  check("build folder button", ".ph-hung .ph-search-trade, .ph-hung .ph-register", (el) => [own(el.closest(".ph-colored") ?? el, "--folder") || page("--ph-theme")], ["backgroundColor"]);
  check("item search button", ".ph-saved-list .ph-search-trade", () => [page("--ph-theme")], ["backgroundColor"]);
  check("bookmark folder title", ".ph-folders > .ph-folder:not(.ph-folder-built) > .ph-folder-head", worn);
  check("saved folder title", ".ph-saved-group > .ph-saved-group-head", (el) => {
    const box = el.parentElement;
    return own(box, "--row-a") || own(box, "--folder") ? [own(box, "--row-a") || own(box, "--folder"), own(box, "--row-b")] : [page("--ph-theme")];
  });
  /* The copies pinned while scrolling; scroll the list first. */
  check("pinned folder title", ".ph-dock-item.ph-folder > .ph-folder-head", worn);
  check("pinned saved title", ".ph-dock-item .ph-saved-group > .ph-saved-group-head", (el) => {
    const box = el.parentElement;
    return own(box, "--row-a") || own(box, "--folder") ? [own(box, "--row-a") || own(box, "--folder"), own(box, "--row-b")] : [page("--ph-theme")];
  });
  check("new folder button", ".ph-new-folder", () => [page("--ph-theme")], ["backgroundColor"]);
  check("bottom drawer", ".ph-backup > .ph-backup-toggle", themeBoth);
  probe.remove();
  return results.join("\n");
})();
