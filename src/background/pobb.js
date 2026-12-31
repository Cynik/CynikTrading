const PHPobb = (() => {
  // A pobb.in paste holds one Path of Building file, which may carry several
  // loadouts: trees, skill sets and item sets sharing a name. Each loadout is
  // offered as a variant of its own.

  // Injected into the paste's page. With no name, answers with the loadouts
  // there are; with one, with the file cut down to that loadout.
  const readPaste = async (wanted) => {
    const paste = location.pathname.replace(/\/+$/, "")
    const response = await fetch(`${paste}/raw`)
    if (!response.ok) return null
    const code = (await response.text()).trim()
    const bytes = Uint8Array.from(atob(code.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0))
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"))
    const doc = new DOMParser().parseFromString(await new Response(stream).text(), "application/xml")
    if (doc.documentElement.nodeName !== "PathOfBuilding2") return { other: true }
    const kinds = [
      { name: "tree", holder: "Tree", tag: "Spec", active: "activeSpec", byPlace: true },
      { name: "skills", holder: "Skills", tag: "SkillSet", active: "activeSkillSet" },
      { name: "items", holder: "Items", tag: "ItemSet", active: "activeItemSet" },
      { name: "settings", holder: "Config", tag: "ConfigSet", active: "activeConfigSet" },
    ].map(kind => {
      const holder = doc.querySelector(`:root > ${kind.holder}`)
      const sets = holder ? [...holder.children].filter(e => e.nodeName === kind.tag) : []
      const chosen = holder?.getAttribute(kind.active)
      const current = (kind.byPlace ? sets[Number(chosen) - 1] : sets.find(s => s.getAttribute("id") === chosen)) ?? sets[0]
      return { ...kind, holder, sets, current }
    })
    const title = set => set?.getAttribute("title")?.trim() || "Default"
    // Named after whichever of the tree, skills and items has the most sets.
    const lead = kinds.slice(0, 3).reduce((a, b) => b.sets.length > a.sets.length ? b : a)
    const names = [...new Set(lead.sets.map(title))]
    if (wanted == null) {
      const build = doc.querySelector(":root > Build")
      const ascendancy = build?.getAttribute("ascendClassName")
      return {
        code,
        name: (ascendancy && ascendancy !== "None" ? ascendancy : build?.getAttribute("className")) || "pobb.in build",
        names,
        current: title(lead.current),
      }
    }
    const notes = []
    for (const kind of kinds) {
      if (!kind.sets.length) continue
      const match = kind.sets.find(set => title(set) === wanted)
      const keep = match ?? kind.current
      // One set of a kind serves every loadout, so only a real choice is told.
      if (!match && kind.sets.length > 1 && kind.name !== "settings") {
        notes.push(`“${wanted}” has no ${kind.name} of its own, so “${title(keep)}” was used`)
      }
      kind.sets.filter(set => set !== keep).forEach(set => set.remove())
      kind.holder.setAttribute(kind.active, kind.byPlace ? "1" : keep.getAttribute("id"))
    }
    return { xml: new XMLSerializer().serializeToString(doc), notes }
  }

  return { readPaste };
})();
