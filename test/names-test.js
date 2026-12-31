/* Every name a content script reads is declared in an enclosing scope.
   node --expose-internals test/names-test.js
   Parses with the copy of acorn inside Node. */
const fs = require("fs"), path = require("path");
const acorn = require("internal/deps/acorn/acorn/dist/acorn");
const root = path.join(__dirname, "..");
let missing = 0;
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const known = new Set([...Object.getOwnPropertyNames(globalThis), ..."window document location navigator localStorage sessionStorage history MutationObserver ResizeObserver IntersectionObserver requestAnimationFrame cancelAnimationFrame matchMedia chrome browser getComputedStyle addEventListener removeEventListener DOMParser Node Element HTMLElement KeyboardEvent MouseEvent PointerEvent WheelEvent Event CustomEvent Image FileReader DragEvent ClipboardEvent getSelection DOMRect HTMLInputElement XMLSerializer innerWidth innerHeight CSS scrollBy scrollY scrollX confirm DataTransfer createImageBitmap NodeFilter PH".split(" ")]);
/* The background's files are loaded into one scope, so each sees the others' names. */
const read = (file) => acorn.parse(fs.readFileSync(path.join(root, file), "utf8"), { ecmaVersion: "latest", locations: true });
const background = manifest.background.scripts;
const shared = new Set(background.flatMap((file) => read(file).body.flatMap((s) =>
  s.type === "VariableDeclaration" ? s.declarations.map((d) => d.id.name) : s.id ? [s.id.name] : [])));
shared.add("importScripts");
for (const file of [...manifest.content_scripts.flatMap((e) => e.js ?? []), ...background, "src/popup/import.js", "src/popup/popup.js"]) {
  const ast = read(file);
  const refs = [];
  const names = (p, out) => {
    if (!p) return;
    if (p.type === "Identifier") out.push(p);
    else if (p.type === "ObjectPattern") p.properties.forEach((q) => names(q.type === "RestElement" ? q.argument : q.value, out));
    else if (p.type === "ArrayPattern") p.elements.forEach((q) => names(q, out));
    else if (p.type === "RestElement") names(p.argument, out);
    else if (p.type === "AssignmentPattern") names(p.left, out);
  };
  const declare = (scope, pat) => { const o = []; names(pat, o); o.forEach((id) => { scope.map.set(id.name, true); }); };
  const isFn = (n) => /Function/.test(n.type);
  const hoist = (body, scope) => {
    for (const s of body) {
      if (s.type === "VariableDeclaration") s.declarations.forEach((d) => declare(scope, d.id));
      else if (s.type === "FunctionDeclaration" || s.type === "ClassDeclaration") declare(scope, s.id);
    }
  };
  const vars = (n, scope) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach((c) => vars(c, scope));
    if (isFn(n)) return;
    if (n.type === "VariableDeclaration" && n.kind === "var") n.declarations.forEach((d) => declare(scope, d.id));
    for (const k in n) if (k !== "loc") vars(n[k], scope);
  };
  const walk = (n, scope, parent, key) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach((c) => walk(c, scope, parent, key));
    if (!n.type) return;
    let s = scope;
    if (n.type === "Program") { s = { map: new Map(), up: scope }; hoist(n.body, s); }
    if (isFn(n)) {
      s = { map: new Map(), up: scope };
      if (n.type === "FunctionExpression" && n.id) declare(s, n.id);
      n.params.forEach((p) => declare(s, p));
      vars(n.body, s);
    }
    if (n.type === "BlockStatement" || n.type === "StaticBlock") { s = { map: new Map(), up: scope }; hoist(n.body.filter((x) => x.kind !== "var"), s); }
    if (n.type === "SwitchStatement") { s = { map: new Map(), up: scope }; n.cases.forEach((c) => hoist(c.consequent, s)); }
    if (n.type === "CatchClause") { s = { map: new Map(), up: scope }; declare(s, n.param); }
    if (/^For/.test(n.type)) { const v = n.init || n.left; if (v?.type === "VariableDeclaration") { s = { map: new Map(), up: scope }; v.declarations.forEach((d) => declare(s, d.id)); } }
    if (n.type === "Identifier") {
      const skip = (parent.type === "MemberExpression" && key === "property" && !parent.computed)
        || (parent.type === "Property" && key === "key" && !parent.computed && !parent.shorthand)
        || (parent.type === "VariableDeclarator" && key === "id") || (isFn(parent) && key !== "body")
        || /Pattern|RestElement|CatchClause|ClassDeclaration|LabeledStatement|BreakStatement|ContinueStatement|MethodDefinition/.test(parent.type) && !(parent.type === "AssignmentPattern" && key === "right");
      if (!skip) refs.push({ id: n, scope: s });
      return;
    }
    for (const k in n) if (k !== "loc") {
      if (n.type === "Property" && n.shorthand && k === "key") continue;
      if (n.type === "Property" && n.shorthand && parent.type === "ObjectPattern") continue;
      walk(n[k], s, n, k);
    }
  };
  walk(ast, null, {}, "");
  for (const { id, scope } of refs) {
    let s = scope; while (s && !s.map.has(id.name)) s = s.up;
    if (!s && !known.has(id.name) && !(background.includes(file) && shared.has(id.name))) { missing++; console.log(`UNDEF ${file}:${id.loc.start.line} ${id.name}`); }
  }
}
console.log(`${missing} undeclared`);
process.exit(missing ? 1 : 0);
