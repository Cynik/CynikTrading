const PHMobalytics = (() => {
  // Turns a Mobalytics PoE 2 build guide, as loaded in the tab, into a Path of
  // Building code. Nothing is requested from Mobalytics.

  // A guide is in the data a page came with only on some pages, and never when it
  // was reached by a link within the site. It is always in the store the page
  // itself draws from, which hangs off its React root.

  // Injected into the page's own world. Lists the guide's variants by the names
  // on their tabs, which one is showing, and whether the author gave a code.
  const listVariants = () => {
    const store = () => {
      const isRoot = key => key.startsWith("__reactContainer")
      const root = [document, ...document.querySelectorAll("body, body *")].find(node => Object.keys(node).some(isRoot))
      const top = root?.[Object.keys(root).find(isRoot)]
      const left = [top?.stateNode?.current ?? top]
      for (let steps = 0; left.length && steps < 20000; steps++) {
        const part = left.pop()
        if (!part) continue
        const props = part.memoizedProps
        const client = [props?.client, props?.value, props?.value?.client].find(c => typeof c?.getQueryCache === "function")
        if (client) return client.getQueryCache().getAll()
        left.push(part.sibling, part.child)
      }
      return []
    }
    const slug = location.pathname.replace(/\/$/, "").split("/").pop()
    const guideIn = queries => queries.filter(q => q.queryKey.includes(slug))
      .flatMap(q => [q.state?.data].flat()).flatMap(d => Object.values(d?.game?.documents ?? {}))
      .map(entry => entry?.data).find(entry => entry?.data?.buildVariants)
    const doc = guideIn(window.__PRELOADED_STATE__?.poe2State?.apollo?.graphqlV2?.queries ?? []) ?? guideIn(store())
    if (!doc) return null
    const titles = {}
    const walk = (node, depth) => {
      if (!node || typeof node !== "object" || depth > 12) return
      for (const child of node.childrenVariants ?? []) if (child?.title) titles[child.id] ??= child.title.trim()
      Object.values(node).forEach(value => walk(value, depth + 1))
    }
    walk(doc.content, 0)
    const variants = doc.data.buildVariants.values.map((v, at) => ({ id: v.id, title: titles[v.id] || `Variant ${at + 1}` }))
    const open = document.querySelector('[role="tab"][aria-selected="true"]')?.textContent.trim()
    const current = variants.find(v => location.href.includes(v.id)) ?? variants.find(v => v.title === open)
    return {
      variants, current: (current ?? variants[0])?.id,
      own: /^[A-Za-z0-9_\-+/=]{100,}$/.test((doc.data.pobCode ?? "").trim()),
    }
  }

  // Injected. Turns the page to a variant, whose items then have tooltips to read.
  const showVariant = async (id, title) => {
    const tab = [...document.querySelectorAll('[role="tab"]')].find(t => t.textContent.trim() === title)
    if (!tab || tab.getAttribute("aria-selected") === "true") return
    tab.click()
    for (let tries = 0; tries < 30 && !location.href.includes(id); tries++) await new Promise(r => setTimeout(r, 100))
    await new Promise(r => setTimeout(r, 1500))
  }

  // Injected into the page's own world, so it uses nothing outside its body.
  // Returns the author's Path of Building code when `wanted` is "own", and else
  // that variant with the text of each item's tooltip, which holds what the page
  // data leaves out: unique bases, anoints and rune effects.
  const readGuide = async (wanted) => {
    const store = () => {
      const isRoot = key => key.startsWith("__reactContainer")
      const root = [document, ...document.querySelectorAll("body, body *")].find(node => Object.keys(node).some(isRoot))
      const top = root?.[Object.keys(root).find(isRoot)]
      const left = [top?.stateNode?.current ?? top]
      for (let steps = 0; left.length && steps < 20000; steps++) {
        const part = left.pop()
        if (!part) continue
        const props = part.memoizedProps
        const client = [props?.client, props?.value, props?.value?.client].find(c => typeof c?.getQueryCache === "function")
        if (client) return client.getQueryCache().getAll()
        left.push(part.sibling, part.child)
      }
      return []
    }
    const slug = location.pathname.replace(/\/$/, "").split("/").pop()
    const guideIn = queries => queries.filter(q => q.queryKey.includes(slug))
      .flatMap(q => [q.state?.data].flat()).flatMap(d => Object.values(d?.game?.documents ?? {}))
      .map(entry => entry?.data).find(entry => entry?.data?.buildVariants)
    const doc = guideIn(window.__PRELOADED_STATE__?.poe2State?.apollo?.graphqlV2?.queries ?? []) ?? guideIn(store())
    if (!doc) return null
    if (wanted === "own") return { title: doc.data.name, pobCode: (doc.data.pobCode ?? "").trim() }
    const variants = doc.data.buildVariants.values
    const chosen = variants.find(v => v.id === wanted)
    if (!chosen) return null
    const tags = Object.fromEntries((doc.tags?.data ?? doc.tags ?? []).map(t => [t.groupSlug, t.slug]))

    const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
    const tooltips = []
    const images = [...document.querySelectorAll('img[alt="item"]')].slice(0, 40)
    for (const image of images) {
      const box = image.getBoundingClientRect()
      const at = { bubbles: true, cancelable: true, pointerType: "mouse",
        clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 }
      const around = [image, image.parentElement, image.parentElement?.parentElement].filter(Boolean)
      const send = names => around.forEach(node => names.forEach(name => node.dispatchEvent(
        new (name.startsWith("pointer") ? PointerEvent : MouseEvent)(name, at))))
      let shown = null
      const watcher = new MutationObserver(changes => {
        for (const node of changes.flatMap(c => [...c.addedNodes])) {
          if (node.nodeType === 1 && node.innerText?.length > 10) shown = node
        }
      })
      watcher.observe(document.body, { childList: true, subtree: true })
      send(["pointerover", "pointerenter", "pointermove", "mouseover", "mouseenter", "mousemove"])
      for (let tries = 0; tries < 12 && !shown; tries++) await pause(100)
      if (shown) {
        const lines = text => text.split("\n").map(line => line.trim()).filter(Boolean)
        // Flavour text is set in italics and is no modifier.
        const flavour = new Set([...shown.querySelectorAll("*")]
          .filter(node => getComputedStyle(node).fontStyle === "italic").flatMap(node => lines(node.innerText)))
        tooltips.push(lines(shown.innerText).filter(line => !flavour.has(line)))
      }
      send(["pointerout", "pointerleave", "mouseout", "mouseleave"])
      watcher.disconnect()
      await pause(250)
    }
    return { title: doc.data.name, className: tags.class, ascendancy: tags.ascendancy,
      variants: variants.length, variant: variants.indexOf(chosen) + 1, build: chosen, tooltips,
      // Not every item on the page could be read, as when it hasn't finished loading.
      unread: images.length - tooltips.length + (!images.length && Object.keys(chosen.equipment ?? {}).length ? 1 : 0) }
  }

  // Each class's number, then its ascendancies in order with their ids.
  const CLASSES = {
    Ranger: [2, "Deadeye:Ranger1", "Pathfinder:Ranger3"],
    Huntress: [8, "Amazon:Huntress1", "Spirit Walker:Huntress2", "Ritualist:Huntress3"],
    Warrior: [6, "Titan:Warrior1", "Warbringer:Warrior2", "Smith of Kitava:Warrior3"],
    Duelist: [3, "Master at Arms:Duelist1", "Knight:Duelist2"],
    Mercenary: [9, "Tactician:Mercenary1", "Witchhunter:Mercenary2", "Gemling Legionnaire:Mercenary3"],
    Druid: [11, "Oracle:Druid1", "Shaman:Druid2"],
    Witch: [1, "Infernalist:Witch1", "Blood Mage:Witch2", "Lich:Witch3", "Abyssal Lich:Witch3b"],
    Sorceress: [7, "Stormweaver:Sorceress1", "Chronomancer:Sorceress2", "Disciple of Varashta:Sorceress3"],
    Shadow: [4, "Assassin:Shadow1", "Infiltrator:Shadow2"],
    Monk: [10, "Martial Artist:Monk1", "Invoker:Monk2", "Acolyte of Chayula:Monk3"],
  }

  const slugOf = text => String(text).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
  const titled = slug => String(slug ?? "").split("-").map(word => /^[ivx]+$/.test(word)
    ? word.toUpperCase() : word.replace(/^./, c => c.toUpperCase())).join(" ")
  const escape = text => String(text).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])
  // A modifier's wording with its numbers and ranges taken out.
  const shape = text => String(text).replace(/\((-?[\d.]+)-(-?[\d.]+)\)|-?\d+(\.\d+)?/g, "#").toLowerCase()
    .replace(/(P|S)\d+$/i, "").trim()
  const nodeId = slug => Number(String(slug).replace(/^node-/, ""))

  // `names` are item and gem names with, for uniques, their base types.
  const toXml = (guide, names = []) => {
    const known = new Map()
    for (const { label, base } of names) {
      const key = slugOf(label)
      if (!known.has(key) || base) known.set(key, { label: label.trim(), base })
    }
    const nameOf = slug => known.get(slug)?.label ?? titled(slug)
    const notes = new Set()
    const equipment = guide.build.equipment ?? {}, skillGems = guide.build.skillGems ?? {}, passiveTree = guide.build.passiveTree ?? {}

    // Authors leave "Custom …" where they haven't named a modifier.
    const written = (line, name) => {
      if (!/^Custom /.test(line)) return true
      notes.add(`the guide leaves some of ${name}'s modifiers unnamed`)
      return false
    }

    const items = []
    const slots = []
    const sockets = []
    const tooltips = [...guide.tooltips]
    // Each tooltip is used once, so two items sharing a name keep their own.
    const tooltipFor = name => {
      const at = tooltips.findIndex(lines => slugOf(lines[0]) === slugOf(name))
      return at < 0 ? null : tooltips.splice(at, 1)[0]
    }
    const addItem = (entry) => {
      const item = entry.commonItem
      const name = item.name ?? nameOf(item.slug)
      const tip = tooltipFor(name)
      const explicit = (item.explicitDescriptions ?? []).map(mod => ({
        text: mod.description, tags: (mod.modifiers ?? []).map(tag => `{${tag}}`).join("") }))
      const stat = label => item.stats?.find(s => s.name === label)?.value.replace(/[^\d]/g, "")
      const runes = (entry.runes ?? []).filter(rune => rune?.slug).map(rune => nameOf(rune.slug))

      // The tooltip lists the anoint, implicits and rune effects ahead of the
      // modifiers the page data has.
      const start = tip ? tip.findIndex(line => /^Requires/.test(line)) : -1
      const body = (tip ?? []).slice(start >= 0 ? start + 1 : 2)
        .filter(line => !/:$|^\+?\d+%?$|^Requires|^Can roll |^(Belts|Boots|Gloves|Helmets|Rings|Amulets|Body Armours)$/.test(line))
        .map(line => line.replace(/(P|S)\d+$/, ""))
        // A charm's trigger is listed twice.
        .filter((line, at, all) => !/^Used when /.test(line) || all.indexOf(line) === at)
      const mine = new Map(explicit.map(mod => [shape(mod.text), mod]))
      // The tooltip ends each modifier with its kind and tier, such as P1 or S2.
      const affixes = new Map((tip ?? []).map(line => [shape(line.replace(/(P|S)\d+$/, "")), line.match(/(P|S)\d+$/)?.[1]]))
      const typed = mod => {
        const affix = affixes.get(shape(mod.text))
        return affix ? { ...mod, tags: `${mod.tags}{${affix === "P" ? "prefix" : "suffix"}}` } : mod
      }
      let first = body.findIndex(line => mine.has(shape(line)))
      // A unique the page data says nothing about: its own modifiers start at
      // the first rolled or skill line, or straight after an anoint.
      if (first < 0 && item.isUnique) {
        first = body.findIndex(line => /\(-?[\d.]+--?[\d.]+\)|^Grants Skill:/.test(line))
      }
      const leading = body.slice(0, first < 0 ? 0 : first).map(line => {
        if (/^Allocates /.test(line)) return { text: line, tags: "{enchant}" }
        const fixed = !/^Grants Skill:|\(-?[\d.]+--?[\d.]+\)/.test(line)
        return { text: line, tags: fixed && runes.length ? "{enchant}{rune}" : "" }
      })
      // A unique's tooltip is complete where the page data may not be.
      let mods = item.isUnique && body.length
        ? body.slice(leading.length).map(line => mine.get(shape(line)) ?? { text: line, tags: "" })
        : explicit
      if (!mods.length && (item.prefixes?.length || item.suffixes?.length)) {
        notes.add(`${name} has no modifier values in this guide`)
      }

      mods = mods.filter(mod => written(mod.text, name)).map(typed)
      const base = item.isUnique ? (tip?.[1] ?? known.get(item.slug)?.base ?? name) : name
      if (item.isUnique && base === name) notes.add(`the base of ${name} wasn't found`)
      const rarity = item.isUnique ? "UNIQUE"
        : /flask|charm/i.test(item.itemClassSlug ?? "") ? (mods.length ? "MAGIC" : "NORMAL")
        : mods.length ? "RARE" : "NORMAL"
      const lines = [`Rarity: ${rarity}`]
      if (rarity === "UNIQUE") lines.push(name, base)
      else if (rarity === "RARE") lines.push("Guide Item", base)
      else lines.push(base)
      if (stat("Item Level")) lines.push(`Item Level: ${stat("Item Level")}`)
      if (stat("Quality")) lines.push(`Quality: ${stat("Quality")}`)
      if (runes.length) lines.push(`Sockets: ${runes.map(() => "S").join(" ")}`, ...runes.map(rune => `Rune: ${rune}`))
      const implicits = leading
      lines.push(`Implicits: ${implicits.length}`, ...implicits.concat(mods).map(mod => mod.tags + mod.text))
      items.push(lines.join("\n"))
      return items.length
    }
    const slot = (label, entry) => {
      if (entry?.commonItem) slots.push([label, addItem(entry)])
    }
    for (const [key, label] of [["helmet", "Helmet"], ["body", "Body Armour"], ["gloves", "Gloves"], ["boots", "Boots"],
      ["amulet", "Amulet"], ["belt", "Belt"], ["leftRing", "Ring 1"], ["rightRing", "Ring 2"], ["extraRing", "Ring 3"],
      ["flask1", "Flask 1"], ["flask2", "Flask 2"], ["charm1", "Charm 1"], ["charm2", "Charm 2"], ["charm3", "Charm 3"]]) {
      slot(label, equipment[key])
    }
    for (const [key, weapon] of [["mainHand", "Weapon 1"], ["offHand", "Weapon 2"]]) {
      for (const [set, suffix] of [["set1", ""], ["set2", " Swap"], ["set3", " Set 3"]]) {
        slot(weapon + suffix, equipment[key]?.[set])
      }
    }
    for (const jewel of passiveTree.jewels ?? []) {
      const name = nameOf(jewel.jewelSlug)
      if (!jewel.isUnique) { notes.add("rare jewels aren't in the guide's data"); continue }
      const tip = tooltipFor(name)
      if (!tip) { notes.add(`${name}'s modifiers weren't found`) }
      // A jewel's tooltip often goes from its name straight to its modifiers.
      const found = (tip ?? []).slice(1).find(line => /^(Time-Lost )?(Ruby|Emerald|Sapphire|Diamond)$/.test(line))
        ?? known.get(jewel.jewelSlug)?.base
      const mods = (tip ?? []).slice(1)
        .filter(line => line !== found && !/^(Requires|Jewels?$|Radius:|Limited to)/i.test(line))
        .filter(line => written(line, name))
      items.push(["Rarity: UNIQUE", name, found ?? "Diamond", "Implicits: 0", ...mods].join("\n"))
      sockets.push([nodeId(jewel.nodeSlug), items.length])
    }

    const tree = key => (passiveTree[key]?.selectedSlugs ?? []).map(nodeId)
    const nodes = [...new Set([...tree("mainTree"), ...tree("ascendancyTree"), ...tree("set1Tree"), ...tree("set2Tree"),
      ...tree("set3Tree")])]
    const attribute = name => (passiveTree.attributeNodes ?? [])
      .filter(node => node.attribute === name).map(node => nodeId(node.nodeSlug)).join(",")
    // Guides carry no character level; the points spent give it, less those from quests.
    const level = Math.min(100, Math.max(1, tree("mainTree").length - 23))

    const groups = (skillGems.gems ?? []).filter(group => group?.activeSkill).map(({ activeSkill, subSkills, weaponSet }) => {
      const gem = (name, gemLevel) => `<Gem nameSpec="${escape(name)}" level="${gemLevel}" quality="0" enabled="true" count="1" enableGlobal1="true" enableGlobal2="true"/>`
      const sets = [1, 2, 3].map(n => `set${n}="${!weaponSet || String(weaponSet).includes(String(n))}"`).join(" ")
      const supports = (subSkills ?? []).map(sub => gem(nameOf(sub.gemSlug).replace(/^(.*) Support$/, "$1"), 1))
      return `<Skill enabled="true" mainActiveSkill="1" ${sets}>${gem(activeSkill.name ?? nameOf(activeSkill.gemSlug), activeSkill.level || 1)}${supports.join("")}</Skill>`
    })

    const cls = Object.keys(CLASSES).find(name => slugOf(name) === slugOf(guide.className))
    if (!cls) throw new Error("the guide's class isn't one this knows")
    const [classId, ...ascendancies] = CLASSES[cls]
    const at = ascendancies.findIndex(entry => slugOf(entry.split(":")[0]) === slugOf(guide.ascendancy))
    const [ascendancy, ascendancyId] = at < 0 ? ["None", ""] : ascendancies[at].split(":")
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <PathOfBuilding2>
  <Build className="${escape(cls)}" ascendClassName="${escape(ascendancy)}" level="${level}" targetVersion="0_1" mainSocketGroup="1" viewMode="TREE" characterLevelAutoMode="false"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="${classId}" classInternalId="${classId}" ascendClassId="${at + 1}" ascendancyInternalId="${ascendancyId}" secondaryAscendClassId="nil" nodes="${nodes.join(",")}" masteryEffects="">
  <WeaponSet1 nodes="${tree("set1Tree").join(",")}"/><WeaponSet2 nodes="${tree("set2Tree").join(",")}"/>
  <Sockets>${sockets.map(([node, item]) => `<Socket nodeId="${node}" itemId="${item}"/>`).join("")}</Sockets>
  <Overrides><AttributeOverride strNodes="${attribute("str")}" dexNodes="${attribute("dex")}" intNodes="${attribute("int")}"/></Overrides>
  </Spec></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1">${groups.join("")}</SkillSet></Skills>
  <Items activeItemSet="1">
  ${items.map((text, at) => `<Item id="${at + 1}">\n${escape(text)}\n</Item>`).join("\n")}
  <ItemSet id="1">${slots.map(([label, id]) => `<Slot name="${escape(label)}" itemId="${id}"/>`).join("")}</ItemSet>
  </Items>
  </PathOfBuilding2>`
    return { xml, notes: [...notes], level }
  }

  return { listVariants, showVariant, readGuide, toXml };
})();
