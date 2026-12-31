/* The import question. On a page that holds a build the popup asks about that
   instead of showing its settings; the background reads the page and does the
   work. Closing the popup any way is a no. */
(() => {
  const api = typeof browser !== "undefined" ? browser : chrome;
  const find = (id) => document.getElementById(id);
  const text = find("import-text"), list = find("import-choices"), go = find("import-go"), logo = find("import-logo");

  /* The pages worth asking about, with the mark of each site. */
  const SITES = [
    [/^https:\/\/poe\.ninja\/poe2\/.*\/?character\/[^/]+/, "poe-ninja.png"],
    [/^https:\/\/mobalytics\.gg\/poe-2\/(?:profile\/[^/]+\/)?builds\/[^/?#]+/, "mobalytics.ico"],
    [/^https:\/\/pobb\.in\/(?:u\/[^/?#]+\/)?[\w-]+/, "pobb.svg"],
    [/^https:\/\/app\.solvedexile\.com\/poe2/, "solved-exile.png"],
  ];

  /* The versions to pick from. The button reads "Update" where anything ticked
     is already in Trade Helper. */
  function tickList(choices) {
    const every = Object.assign(document.createElement("input"), { type: "checkbox" });
    const all = Object.assign(document.createElement("label"), { className: "every" });
    all.append(every, "Select all");
    const boxes = choices.map((choice) => Object.assign(document.createElement("input"),
      { type: "checkbox", checked: choice.on, value: choice.id }));
    list.replaceChildren(all, ...boxes.map((box, at) => {
      const label = document.createElement("label");
      label.append(box, choices[at].title);
      return label;
    }));
    const paint = () => {
      const ticked = boxes.filter((box) => box.checked).length;
      go.disabled = !ticked;
      go.textContent = boxes.some((box, at) => box.checked && choices[at].kept) ? "Update" : "Import";
      every.checked = ticked === boxes.length;
      every.indeterminate = ticked > 0 && !every.checked;
    };
    list.addEventListener("change", (event) => {
      if (event.target === every) boxes.forEach((box) => { box.checked = every.checked; });
      paint();
    });
    list.hidden = false;
    paint();
    return () => boxes.filter((box) => box.checked).map((box) => box.value);
  }

  async function ask(tab, mark) {
    find("settings").hidden = true;
    find("import").hidden = false;
    logo.src = `../assets/icons/sites/${mark}`;
    logo.hidden = false;
    text.textContent = "Reading this page…";
    const found = await api.runtime.sendMessage({ type: "PH_PAGE_IMPORT_ASK", tabId: tab.id }).catch(() => null)
      ?? { say: "Couldn't read this page. Reload it and press Alt+E again." };
    text.textContent = found.say ?? found.question;
    if (!found.plan) return;
    go.textContent = found.go ?? "Import";
    const ticked = found.choices ? tickList(found.choices) : () => null;
    go.addEventListener("click", async () => {
      go.disabled = true;
      try {
        await api.runtime.sendMessage({ type: "PH_PAGE_IMPORT_START", tabId: tab.id,
          plan: { ...found.plan, url: tab.url }, answer: ticked() });
        window.close();
      } catch (err) {
        console.log("[PoE Helper]", err);
        text.textContent = "The import couldn't start. Press Import to try again.";
        go.textContent = "Import";
        go.disabled = false;
      }
    });
    go.hidden = false;
    go.focus();
  }

  /* A browser that gave the key to something else leaves it unset, silently.
     Firefox keeps its shortcut page to itself, so there it is only named. */
  async function checkShortcut() {
    const command = (await api.commands.getAll()).find((c) => c.name === "_execute_action");
    if (!command || command.shortcut) return;
    const note = find("shortcut");
    note.hidden = false;
    if (api.runtime.getURL("").startsWith("moz-extension:")) {
      note.textContent = "Alt+E isn't set for Trade Helper. Set it under Add-ons, Manage Extension Shortcuts.";
      note.disabled = true;
    } else note.addEventListener("click", () => api.tabs.create({ url: "chrome://extensions/shortcuts" }));
  }

  find("import-close").addEventListener("click", () => window.close());
  api.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
    const site = SITES.find(([address]) => address.test(tab?.url ?? ""));
    if (site) return ask(tab, site[1]);
    return checkShortcut();
  }).catch((err) => console.log("[PoE Helper]", err));
})();
