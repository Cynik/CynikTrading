/* =========================================================================
   runeless.js — what a listing's damage and defenses are without its runes.
   =========================================================================
   The trade site counts socketed runes in the figures it states, filters and
   sorts by, so a listing can meet a minimum only through runes its buyer
   would replace. Each PoE 2 result whose runes raise a figure says what the
   figure is without them, and those that then fall short of the search's
   minimum are marked and shown below the rest. Everything is read from the
   page; nothing is requested.
   ========================================================================= */

window.PH = window.PH || {};

PH.runeless = (() => {
  const ROW = ".resultset > div.row[data-id]";
  const FIGURES = { dps: "DPS", pdps: "Physical DPS", edps: "Elemental DPS",
    ar: "Armour", ev: "Evasion", es: "Energy Shield", ward: "Runic Ward" };

  /* A listing's figures without its runes, for those the runes raise. The site
     states them at 20% quality, unless the item is past raising. `own` and
     `runes` are the lines of each. */
  function without({ figures, aps, quality = 0, corrupted, own, runes }) {
    const at = 1 + (corrupted ? quality : Math.max(quality, 20)) / 100;
    const out = {};
    if (figures.dps != null && aps) {
      const mine = PH.find.raisedDamage(own);
      const rune = PH.find.raisedDamage(runes);
      const { dps, pdps = 0, edps = 0 } = figures;
      /* To two decimals, as the site's own figures use it. */
      const speed = rune.faster
        ? Math.round(aps * (1 + mine.faster / 100) / (1 + (mine.faster + rune.faster) / 100) * 100) / 100 : aps;
      const share = 1 + mine.percent / 100;
      const physical = Math.max(0, pdps / aps / (share + rune.percent / 100) - rune.physical * at) * share * speed;
      const elemental = Math.max(0, edps / aps - rune.elemental) * speed;
      const chaos = Math.max(0, (dps - pdps - edps) / aps - rune.chaos) * speed;
      if (rune.percent || rune.physical || rune.faster) out.pdps = physical;
      if (rune.elemental || rune.faster) out.edps = elemental;
      if ("pdps" in out || "edps" in out || rune.chaos) out.dps = physical + elemental + chaos;
    }
    for (const [key, word] of [["ar", "Armour"], ["ev", "Evasion"], ["es", "Energy Shield"], ["ward", "Runic Ward"]]) {
      if (!figures[key]) continue;
      const rune = PH.find.raisedDefence(runes, word);
      if (!rune.percent && !rune.flat) continue;
      const share = 1 + PH.find.raisedDefence(own, word).percent / 100;
      out[key] = Math.max(0, figures[key] / (share + rune.percent / 100) - rune.flat * (key === "ward" ? 1 : at)) * share;
    }
    for (const key of Object.keys(out)) {
      if (figures[key]) out[key] = Math.round(out[key]);
      else delete out[key];
    }
    return out;
  }

  /* What to say of them: the figures the search has a minimum for, or else the
     one that sums the item up, as { key, value, min } with `min` only where the
     value falls short of it. */
  function verdict(bare, asks) {
    const known = Object.keys(FIGURES).filter((key) => key in bare); // in the site's order
    const asked = known.filter((key) => asks[key] != null);
    const keys = asked.length ? asked
      : "dps" in bare ? [["pdps", "edps"].find((key) => bare[key] === bare.dps) ?? "dps"]
      : known;
    return keys.map((key) => ({ key, value: bare[key], min: bare[key] < asks[key] ? asks[key] : null }));
  }

  /* The minimums a search sets on these figures. */
  function asksOf(query) {
    const group = (query?.query ?? query)?.filters?.equipment_filters;
    const asks = {};
    if (!group || group.disabled) return asks;
    for (const key of Object.keys(FIGURES)) {
      const min = group.filters?.[key]?.min;
      if (min != null && min !== "") asks[key] = Number(min);
    }
    return asks;
  }

  const numberIn = (node) => {
    const found = node?.textContent.replace(/,/g, "").match(/\d+(?:\.\d+)?/);
    return found ? Number(found[0]) : null;
  };

  function read(row) {
    const figures = {};
    for (const key of Object.keys(FIGURES)) {
      const field = row.querySelector(`.itemPopupAdditional [data-field="${key}"]:not(.invisible)`);
      const value = numberIn(field?.querySelector(".colourDefault, .colourAugmented"));
      if (value != null) figures[key] = value;
    }
    const lines = [...row.querySelectorAll('.item-mod:not(.item-mod--pseudo) [data-field^="stat."]')]
      .map((node) => ({ rune: node.dataset.field.startsWith("stat.rune."), text: node.textContent.trim() }));
    return {
      figures,
      aps: numberIn(row.querySelector('.item-popup__content [data-field="aps"]')),
      quality: numberIn(row.querySelector('.item-popup__content [data-field="quality"]')) ?? 0,
      corrupted: PH.saved.isCorrupted(row),
      own: lines.filter((line) => !line.rune).map((line) => line.text),
      runes: lines.filter((line) => line.rune).map((line) => line.text),
    };
  }

  function judge(row, asks) {
    const { el } = PH.ui;
    row.querySelectorAll(".ph-runeless").forEach((old) => old.remove());
    const stated = row.querySelector(".itemPopupAdditional");
    const item = stated ? read(row) : null;
    const said = item?.runes.length ? verdict(without(item), asks) : [];
    row.toggleAttribute("data-ph-short", said.some(({ min }) => min !== null));
    if (!said.length) return;
    stated.after(el("div", { class: "ph-runeless" }, ...said.map(({ key, value, min }) =>
      el("div", {}, `${FIGURES[key]} without runes: `, el("b", { text: String(value) }),
        min === null ? null : el("span", { class: "ph-runeless-short", text: `under your ${min}` })))));
  }

  const judged = new WeakMap(); // row -> the listing and search it was judged for
  let turn = 0;
  let settled = 0; // the last turn to finish
  /* Whether results are still being judged: what is cheapest waits for it. */
  const pending = () => turn !== settled;
  /* Whether a listing meets the search's minimums only through its runes. */
  const isShort = (row) => row.hasAttribute("data-ph-short");

  /* Judges every result not yet judged for the search it came from. */
  async function mark(page = null) {
    const list = PH.ui.tradeRoot().querySelector(".resultset");
    if (!list || PH.location.current().version !== "2") return;
    const rows = [...list.querySelectorAll(`:scope > div.row[data-id]:not(.exchange)`)];
    /* The page is asked for its search only when there is something to judge. */
    if (!page && rows.every((row) => judged.get(row)?.id === row.dataset.id)) return;
    const { slug, run = "" } = page ?? PH.location.shown();
    const search = `${run} ${slug}`;
    const due = rows.filter((row) => judged.get(row)?.id !== row.dataset.id || judged.get(row).search !== search);
    if (due.length) {
      const now = ++turn;
      const asks = asksOf(await PH.location.readQuery(slug).catch(() => null));
      if (now !== turn) return;
      settled = now;
      for (const row of due) {
        judged.set(row, { id: row.dataset.id, search });
        judge(row, asks);
      }
      const mins = Object.values(asks);
      list.dataset.phMinimum = mins.length === 1 ? `your ${mins[0]}` : "your minimums";
    }
    const short = list.querySelectorAll(":scope > [data-ph-short]").length;
    const note = short ? `${short} under ${list.dataset.phMinimum ?? "your minimums"} without runes` : "";
    if ((list.dataset.phShortNote ?? "") !== note) list.dataset.phShortNote = note;
  }

  return { mark, pending, isShort, without, verdict, asksOf };
})();
