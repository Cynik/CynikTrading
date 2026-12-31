/* Brings the build on a source page (a poe.ninja character, a Mobalytics guide,
   a pobb.in paste, or the one open in Solved Exile) into the panel. Nothing
   happens without a yes: the toolbar popup asks, and the work runs here. The
   panel's side of it, and the names used from outside, are in service-worker.js. */
const PHPageImport = (() => {
  const CHARACTER = /^https:\/\/poe\.ninja\/poe2\/(?:builds\/[^/]+\/character\/[^/]+|profile\/[^/]+\/[^/]+\/character)\/([^/?#]+)/
  const SOLVED = /^https:\/\/app\.solvedexile\.com\/poe2/
  const GUIDE = /^https:\/\/mobalytics\.gg\/poe-2\/(?:profile\/[^/]+\/)?builds\/([^/?#]+)/
  const PASTE = /^https:\/\/pobb\.in\/(?:u\/[^/?#]+\/)?[\w-]+\/?(?:[?#]|$)/

  const run = async (tabId, func, args = [], world = "ISOLATED") => {
    const [{ result }] = await browserAPI.scripting.executeScript({ target: { tabId }, func, args, world })
    return result
  }

  // Injected. Shows a short notice in the corner. One that `stays` is work under
  // way: it dims the page and holds it, with `progress` as [done, total] when
  // known. The eye puts it aside in the corner, and Cancel calls the work off.
  const card = (text, stays, progress) => {
    const api = typeof browser !== "undefined" ? browser : chrome
    const old = document.getElementById("ph-page-import")
    const aside = old?.dataset.aside === "1"
    old?.remove()
    const host = document.createElement("div")
    host.id = "ph-page-import"
    if (stays) host.dataset.working = "1"
    const root = host.attachShadow({ mode: "closed" })
    const element = (tag, className, textContent = "") => Object.assign(document.createElement(tag), { className, textContent })
    const style = element("style", "", `
      .card { position: fixed; top: 16px; right: 16px; z-index: 2147483647; width: 320px; padding: 14px 16px;
        background: #14120f; color: #e8dcc0; border: 1px solid #8c7a4f; border-radius: 4px;
        font: 14px/1.45 system-ui, sans-serif; box-shadow: 0 8px 30px rgba(0,0,0,.6); }
      button { font: inherit; padding: 5px 14px; border-radius: 3px; border: 1px solid #5d5340;
        background: #221e18; color: #e8dcc0; cursor: pointer; }
      button:disabled { opacity: .45; cursor: default; }
      .veil { position: fixed; inset: 0; z-index: 2147483647; display: flex; align-items: center;
        justify-content: center; background: rgba(0,0,0,.65); }
      .veil .card { position: relative; top: 0; right: 0; text-align: center; }
      .note { margin-top: 8px; opacity: .7; font-size: 12px; }
      .title { margin: 0 24px 8px; color: #f4dc9a; font-weight: 600; }
      .bar { height: 6px; margin-top: 12px; border-radius: 3px; background: #221e18; overflow: hidden; }
      .bar div { height: 100%; background: #c8a85a; }
      .eye { position: absolute; top: 8px; right: 8px; display: flex; padding: 3px; }
      .stop { margin-top: 12px; }
      .veil.aside { inset: 16px 16px auto auto; background: none; display: block; }`)
    const box = element("div", "card", text)
    root.append(style, box)
    document.documentElement.append(host)
    if (!stays) {
      setTimeout(() => host.remove(), 9000)
      return true
    }
    const veil = element("div", "veil")
    const eye = element("button", "eye")
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    for (const [key, value] of Object.entries({ viewBox: "0 0 24 24", width: 16, height: 16, fill: "none",
      stroke: "currentColor", "stroke-width": 2 })) svg.setAttribute(key, value)
    for (const d of ["M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z", "M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6z"]) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path")
      path.setAttribute("d", d)
      svg.append(path)
    }
    eye.append(svg)
    box.textContent = ""
    box.append(eye, element("div", "title", "Importing into Trade Helper"), element("div", "", text))
    if (/^Reading/.test(text)) box.append(element("div", "note", "A trade page opens when the reading is done."))
    if (progress) {
      const bar = element("div", "bar"), fill = element("div", "")
      fill.style.width = `${Math.round(100 * progress[0] / progress[1])}%`
      bar.append(fill)
      box.append(bar)
    }
    const stop = element("button", "stop", "Cancel")
    stop.addEventListener("click", event => {
      if (!event.isTrusted) return
      stop.disabled = true
      stop.textContent = "Cancelling…"
      try {
        api.runtime.sendMessage({ type: "PH_PAGE_IMPORT_CANCEL" })
          .then(reply => { if (!reply?.running) host.remove() }, () => host.remove())
      } catch {
        host.remove()
      }
    })
    box.append(stop)
    const put = away => {
      host.dataset.aside = away ? "1" : "0"
      veil.classList.toggle("aside", away)
      eye.title = away ? "Cover the page again" : "Hide this cover"
      eye.setAttribute("aria-label", eye.title)
    }
    eye.addEventListener("click", () => put(host.dataset.aside !== "1"))
    veil.append(box)
    root.append(veil)
    put(aside)
    // Keys are held back too, apart from those that run the browser.
    const hold = event => {
      if (!host.isConnected) return window.removeEventListener("keydown", hold, true)
      if (host.dataset.aside === "1" || event.ctrlKey || event.metaKey || event.altKey
        || /^(F\d+|Tab|Escape)$/.test(event.key)) return
      if (event.composedPath().includes(host)) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    window.addEventListener("keydown", hold, true)
    // The page isn't left covered, nor the end left untold, if the extension
    // stops midway. Asking throws once the copy that drew this is gone.
    const check = async () => {
      if (!host.isConnected) return
      let state = null
      try {
        state = await api.runtime.sendMessage({ type: "PH_PAGE_IMPORT_STATE" })
      } catch {}
      if (!host.isConnected) return
      if (state?.busy) return setTimeout(check, 20000)
      put(true)
      delete host.dataset.working
      box.textContent = "The import was cut off. Press Alt+E to try again."
      setTimeout(() => host.remove(), 9000)
    }
    setTimeout(check, 20000)
    return true
  }

  // Injected into the page's own world. Presses the page's "Copy PoB code"
  // button and takes the text, leaving the clipboard as it was.
  const takeCode = async () => {
    const button = [...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Copy PoB code")
    if (!button) return null
    const clipboard = navigator.clipboard
    let code = null
    const writeText = clipboard.writeText
    const write = clipboard.write
    clipboard.writeText = async text => { code = text }
    clipboard.write = async items => { code = await (await items[0].getType("text/plain")).text() }
    try {
      button.click()
      for (let tries = 0; tries < 50 && !code; tries++) await new Promise(r => setTimeout(r, 200))
    } finally {
      clipboard.writeText = writeText
      clipboard.write = write
    }
    return code
  }

  // Item and gem names, with uniques' bases, to turn a guide's ids into names.
  // Without them the names are made from the ids, which the closing notice tells.
  // A unique on two bases is first listed on its ordinary one.
  const gameNames = async () => {
    const listed = await fetchJson("https://www.pathofexile.com/api/trade2/data/items").catch(() => null)
    const names = new Map()
    for (const { name, type } of (listed?.result ?? []).flatMap(group => group.entries)) {
      const label = name ?? type
      if (!names.has(label)) names.set(label, { label, base: name ? type : undefined })
    }
    return [...names.values()]
  }

  const CODE = /^[A-Za-z0-9_\-+/=]{100,400000}$/

  // One variant of the guide as a Path of Building code, with anything worth telling.
  const guideCode = async (tabId, id, names) => {
    const guide = await run(tabId, PHMobalytics.readGuide, [id], "MAIN")
    if (!guide) return { notes: [] }
    if (guide.pobCode) return { code: CODE.test(guide.pobCode) ? guide.pobCode : null, notes: [] }
    const { xml, notes } = PHMobalytics.toXml(guide, names)
    if (guide.unread) notes.push("some items' details didn't load, so modifiers may be missing; import it again to fill them in")
    return { code: await encodeBuildCode(xml), notes, unread: guide.unread }
  }

  // What the popup asks about the tab: a question with the plan that answers it,
  // or why there is nothing to ask.
  const prepareImport = async (tab) => {
    const url = tab?.url || ""
    const solved = SOLVED.test(url)
    const character = CHARACTER.exec(url)
    const guide = GUIDE.test(url)
    const paste = PASTE.test(url)
    if (!solved && !character && !guide && !paste) {
      return { say: "Open a PoE 2 character on poe.ninja, a build guide on Mobalytics, a pobb.in paste, or a build in Solved Exile, first." }
    }
    if (solved) {
      // The tab's title can still name the build that was open before.
      const shown = await run(tab.id, () => document.querySelector(".desk-tb-name")?.textContent.trim()).catch(() => null)
      if (shown === "Builds") return { say: "Open a build in Solved Exile first, then press Alt+E again." }
      const name = shown || (tab.title || "").split(" — ")[0].trim() || "this build"
      return { question: `Import ${name}?`, plan: { kind: "solved" } }
    }
    const base = url.split("#")[0].split("?")[0]
    // What is already in Trade Helper is asked about before it is replaced.
    const have = await importedPages()
    const update = name => ({ question: `“${name}” is already in Trade Helper. Update it?`, go: "Update" })
    if (character) {
      const name = decodeURIComponent(character[1])
      return { ...(have.includes(base) ? update(name) : { question: `Import ${name}?` }), plan: { kind: "character", name, base } }
    }
    if (paste) {
      const found = await run(tab.id, PHPobb.readPaste, [null])
      if (!found) return { say: "Couldn't read this paste. Reload the page and try again." }
      if (found.other) return { say: "This paste is a Path of Exile 1 build. Only PoE 2 builds can be imported." }
      const several = found.names.length > 1
      const kept = several ? found.names.filter(id => have.includes(`${base}?variant=${encodeURIComponent(id)}`)) : []
      return {
        ...(!several && have.includes(base) ? update(found.name)
          : { question: several ? "Which build variants would you like to import?" : `Import ${found.name}?` }),
        choices: several ? found.names.map(id => ({
          id, title: kept.includes(id) ? `${id} (imported)` : id, on: id === found.current, kept: kept.includes(id),
        })) : null,
        plan: { kind: "paste", name: found.name, base, code: found.code, several },
      }
    }
    const name = (tab.title || "this guide").split(" - ")[0].trim()
    const listed = await run(tab.id, PHMobalytics.listVariants, [], "MAIN")
    if (!listed) return { say: "Couldn't find the build on this page. If it's still loading, wait and try again." }
    // Each version of a guide becomes its own build.
    const several = listed.variants.length > 1
    const choices = several ? [
      ...listed.variants.map(v => ({ id: v.id, title: v.title, on: v.id === listed.current })),
      ...(listed.own ? [{ id: "own", title: "Author's Path of Building code", on: false }] : []),
    ] : null
    for (const choice of choices ?? []) {
      choice.kept = have.includes(choice.id === "own" ? base : `${base}?activeVariantId=${choice.id}`)
      if (choice.kept) choice.title += " (imported)"
    }
    return {
      ...(!several && have.includes(base) ? update(name)
        : { question: several ? "Which build variants would you like to import?" : `Import ${name}?` }),
      choices,
      plan: { kind: "guide", name, base, listed, several },
    }
  }

  // The run under way, if any. Cancelling lets go of it at once; whatever step it
  // is on finishes and goes no further.
  let job = null
  const CANCELLED = Symbol("cancelled"), MOVED = Symbol("moved")
  const importing = () => Boolean(job)

  const cancelImport = async () => {
    const stopped = job
    if (!stopped) return
    job = null
    stopped.cancelled = true
    stopped.stop?.()
    await run(stopped.tabId, card, ["Import cancelled.", false]).catch(() => {})
  }

  // The build open in Solved Exile is read there, which shows its own progress
  // over the page.
  const bringBuild = async (tabId, say) => {
    await say("Reading the build…")
    const result = await bringOpenBuild(tabId)
    await say(result.name ? `“${result.name}” is on Trade Helper's Builds tab.`
      : result.cancelled ? "Reading was cancelled."
      : result.error)
  }

  // Runs what the popup's question was about. `answer` holds the ids ticked,
  // where there was a list.
  const startImport = async (tabId, plan, answer) => {
    if (job) return
    const mine = job = { tabId, cancelled: false }
    const stop = () => { if (mine.cancelled) throw CANCELLED }
    // Nothing more is drawn once the run has been cancelled.
    const show = async (...args) => {
      stop()
      await run(tabId, card, args)
      stop()
    }
    const say = text => show(text, false)
    try {
      // The page can be left while it is read, and what is read then is another's.
      const page = url => url?.split(/[?#]/)[0]
      const stay = async () => {
        stop()
        if (plan.url && page((await browserAPI.tabs.get(tabId)).url) !== page(plan.url)) throw MOVED
        stop()
      }
      await stay()
      if (plan.kind === "solved") return await bringBuild(tabId, say)
      const { name, base, listed, several } = plan
      const builds = [], notes = []
      let rebuilt = false
      // A version that can't be read is named and the others still go over.
      const attempt = async (title, read) => {
        const found = await read().catch(error => (LOG("version not read:", error), null))
        await stay()
        if (!found) notes.push(`“${title}” couldn't be read, so it was left out`)
        return found
      }
      if (plan.kind === "character") {
        await show("Reading the build…", true)
        const code = await run(tabId, takeCode, [], "MAIN")
        await stay()
        if (code) builds.push({ code, page: base, label: name.slice(0, 40) })
      } else if (plan.kind === "paste") {
        await show("Reading the build…", true)
        for (const id of several ? answer : [null]) {
          // A paste with one loadout goes over as it is.
          const read = id == null ? { code: plan.code, notes: [] } : await attempt(id, async () => {
            const found = await run(tabId, PHPobb.readPaste, [id])
            return found?.xml ? { code: await encodeBuildCode(found.xml), notes: found.notes ?? [] } : null
          })
          if (!read) continue
          notes.push(...read.notes)
          builds.push({
            code: read.code,
            page: id == null ? base : `${base}?variant=${encodeURIComponent(id)}`,
            label: (id == null ? name : `${id} · ${name}`).slice(0, 40),
          })
        }
      } else {
        const wanted = several ? answer : [listed.own ? "own" : listed.current]
        await show("Reading the guide…", true)
        const rebuilds = wanted.some(id => id !== "own")
        const names = rebuilds ? await gameNames() : []
        if (rebuilds && !names.length) notes.push("the game's item names couldn't be downloaded, so some names may be wrong")
        for (const [at, id] of wanted.entries()) {
          const variant = listed.variants.find(v => v.id === id)
          const title = variant?.title
          await show(wanted.length > 1
            ? `Reading ${title ?? "the author's code"} (${at + 1} of ${wanted.length})…`
            : "Reading the guide…", true, wanted.length > 1 ? [at, wanted.length] : null)
          const read = await attempt(title ?? (id === "own" ? "Author's Path of Building code" : name), async () => {
            if (variant) await run(tabId, PHMobalytics.showVariant, [id, title], "MAIN")
            stop()
            const found = await guideCode(tabId, id, names)
            return found.code ? found : null
          })
          if (!read) continue
          notes.push(...read.notes)
          rebuilt ||= id !== "own"
          builds.push({
            code: read.code,
            page: several && variant ? `${base}?activeVariantId=${id}` : base,
            label: (several && title ? `${title} · ${name}` : name).slice(0, 40),
          })
        }
      }
      if (!builds.length) return await say("Couldn't get the build from this page. Wait until it has loaded, or reload it, then press Alt+E again.")
      await show(busyWithSolved()
        ? "Waiting for Solved Exile to finish what it's doing, such as reading gear. The import starts after that."
        : "Importing into Trade Helper…", true)
      const done = await importPages(builds, mine)
      stop()
      if (done?.cancelled) return await say("Import cancelled.")
      if (!done?.name) return await say(done?.error || "The import didn't finish. Press Alt+E to try again.")
      const summary = done.count > 1
        ? `Opened "${done.name}". ${done.count > 2 ? `The other ${done.count - 1} appear` : "The other one appears"} on the Builds tab when read in.`
        : `${done.updated ? "Updated" : "Imported"} and opened "${done.name}".`
      const lost = [...new Set(notes)]
      if (rebuilt) lost.push("the character level is an estimate")
      await say([summary, lost.length ? `Note: ${lost.join("; ")}.` : ""]
        .filter(Boolean).join(" "))
    } catch (error) {
      if (error === CANCELLED || mine.cancelled) return
      if (error === MOVED) return await say("That tab has moved to another page, so nothing was imported. Press Alt+E on the build you want.").catch(() => {})
      LOG("page import failed:", error)
      await say("The import stopped on an error. Reload the page and press Alt+E to try again.").catch(() => {})
    } finally {
      if (job === mine) job = null
    }
  }

  // An imported page's build as it is now. The page is opened in the
  // background, read and closed again. A version that is gone from it is an
  // error, so that another version never takes its place.
  const loaded = async (tabId) => {
    for (let tries = 0; tries < 60; tries++) {
      if ((await browserAPI.tabs.get(tabId)).status === "complete") return
      await new Promise(r => setTimeout(r, 500))
    }
  }
  const until = async (read) => {
    for (let tries = 0; tries < 20; tries++) {
      const found = await read().catch(() => null)
      if (found) return found
      await new Promise(r => setTimeout(r, 1000))
    }
    return null
  }
  const GONE = "That version is no longer on the source page. To pick another, open the page and press Alt+E."
  const readAgain = async (tabId, page) => {
    const asked = new URL(page).searchParams
    if (CHARACTER.test(page)) {
      const code = await until(() => run(tabId, takeCode, [], "MAIN"))
      return code ? { code } : { error: "Couldn't read the build from poe.ninja." }
    }
    if (PASTE.test(page)) {
      const found = await until(() => run(tabId, PHPobb.readPaste, [null]))
      if (!found?.code) return { error: "Couldn't read this paste." }
      const variant = asked.get("variant")
      if (!variant) return { code: found.code }
      if (!found.names.includes(variant)) return { error: GONE }
      const read = await run(tabId, PHPobb.readPaste, [variant])
      return read?.xml ? { code: await encodeBuildCode(read.xml) } : { error: "Couldn't read this paste." }
    }
    const listed = await until(() => run(tabId, PHMobalytics.listVariants, [], "MAIN"))
    if (!listed) return { error: "Couldn't read this guide." }
    // With several versions, only the author's code is kept under the bare address.
    const wanted = asked.get("activeVariantId") ?? (listed.own || listed.variants.length > 1 ? "own" : listed.current)
    if (wanted === "own" && !listed.own) return { error: GONE }
    const variant = listed.variants.find(v => v.id === wanted)
    if (wanted !== "own" && !variant) return { error: GONE }
    const names = wanted === "own" ? [] : await gameNames()
    if (wanted !== "own" && !names.length) return { error: "Couldn't load the item names. Try again." }
    if (variant) await run(tabId, PHMobalytics.showVariant, [wanted, variant.title], "MAIN")
    const read = await guideCode(tabId, wanted, names)
    if (read.unread || read.notes.some(note => /modifiers weren't found/.test(note))) {
      return { error: "The guide didn't finish loading. Try again." }
    }
    return read.code ? { code: read.code } : { error: "Couldn't read this guide." }
  }
  const currentCode = async (page) => {
    if (![CHARACTER, PASTE, GUIDE].some(kind => kind.test(page))) return { error: "This page can't be read again." }
    const tab = await browserAPI.tabs.create({ url: page, active: false })
    try {
      await loaded(tab.id)
      return await readAgain(tab.id, page)
    } finally {
      await browserAPI.tabs.remove(tab.id).catch(() => {})
    }
  }

  return { prepareImport, startImport, cancelImport, importing, currentCode };
})();
