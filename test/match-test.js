/* Loads icons.js with a stand-in root and checks each side is unchanged by the other's matching. */
const fs=require("fs"), vm=require("vm");
const props={}, classes=new Set();
const root={ style:{ setProperty:(n,v)=>props[n]=v, removeProperty:(n)=>delete props[n] }, classList:{ toggle:(c,on)=>on?classes.add(c):classes.delete(c) } };
const ctx={ document:{ documentElement:root }, window:{}, console }; ctx.PH={}; ctx.window.PH=ctx.PH; ctx.globalThis=ctx;
vm.createContext(ctx); vm.runInContext(fs.readFileSync("src/content/icons.js","utf8"),ctx);
const I=ctx.PH.icons;
const side=(keys)=>JSON.stringify(keys.map(k=>props[k]??null));
const TITLE=["--ph-accent","--ph-accent-from","--ph-accent-to"], FOLDER=["--ph-theme","--ph-theme-from","--ph-theme-to"];
const tintOf=()=>JSON.stringify(I.folderTint(null,false));
const bases=[{}, {accent:"#112233"}, {accent:"#112233",accentRows:"gradient"}, {folder:{color:"#4a3c24",rows:"gradient"}}, {folder:{rows:"gradient"},accent:"#112233"}, {accentRows:"gradient",folder:{color:"#1f4a2a"}}];
let bad=0, n=0;
const led=(rows)=>({ plate:{color:"#8b0f1e",rows:rows??"solid",second:null}, folders:{color:"#2f4a78",rows,second:null} });
for(const base of bases) for(const rows of [null,"gradient"]) {
  const look=()=>({ t:side(TITLE), f:side(FOLDER)+tintOf() });
  I.follow(null); I.setTheme(base); const plain=look();
  I.follow(led(rows));
  I.setTheme({...base,followTitle:true,followFolders:true}); const both=look();
  I.setTheme({...base,followTitle:true,followFolders:false}); const t=look();
  I.setTheme({...base,followTitle:false,followFolders:true}); const f=look();
  I.setTheme({...base,follow:true}); const old=look();
  n++; const ok = props["--ph-accent"]!==undefined && JSON.parse(t.t)[0]==="#8b0f1e" && f.f.startsWith('["#2f4a78"') && t.t===both.t && t.f===plain.f && f.f===both.f && f.t===plain.t && old.t===both.t && old.f===both.f;
  if(!ok){ bad++; console.log("FAIL", JSON.stringify(base), rows, {plain,both,t,f}); }
}
console.log(n-bad+" of "+n+" combinations keep the sides apart");

/* A linked section wears what the other does, a build's look included, and a
   fade on either looks the same on both. */
let loose=0, links=0;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const leader=[{accent:"#112233"}, {accent:"#112233",accentRows:"gradient",accentSecond:"#445566"}, {accent:"#112233",accentRows:"gradient"},
  {accentRows:"flip"}, {folder:{color:"#4a3c24",rows:"gradient",second:"#1f4a2a"}}, {folder:{color:"#4a3c24",rows:"solid"}}, {folder:{rows:"gradient"}}, {folder:{color:"#4a3c24",rows:"gradient"}}];
for(const base of leader) {
  const link=base.folder?"title":"folders";
  I.follow(null); I.setTheme({...base,link});
  links++;
  const t=TITLE.map(k=>props[k]), f=FOLDER.map(k=>props[k]);
  const stored=I.theme();
  I.setTheme(stored);
  if(!same(t.slice(1),f.slice(1)) || !same(stored, I.theme())){ loose++; console.log("FAIL link", JSON.stringify(base), {t,f}); }
}
for(const [link,follow] of [["folders",{followTitle:true}],["title",{followFolders:true}]]) for(const rows of [null,"gradient"]) {
  links++;
  I.follow({ plate:{color:"#8b0f1e",rows:rows??"solid",second:rows?"#101010":null}, folders:{color:"#2f4a78",rows,second:rows?"#202020":null} });
  I.setTheme({accent:"#112233",folder:{color:"#4a3c24"},link,...follow});
  const t=TITLE.map(k=>props[k]), f=FOLDER.map(k=>props[k]);
  if(!same(t.slice(1),f.slice(1))){ loose++; console.log("FAIL linked to a build", link, rows, {t,f}); }
}
/* A build with no look of its own wears the extension's, fill included; one
   with a color of its own keeps to it. */
const wears=(theme,color,rows=null)=>{ I.follow(null); I.setTheme(theme); return I.folderTint(color,true,rows).cls; };
const told=[
  [wears({folder:{color:"#33605d",rows:"flip"}},null), / ph-rows-flip/, true], [wears({folder:{color:"#33605d",rows:"flip"}},"#59406a"), / ph-rows-/, false],
  [wears({folder:{color:"#33605d",rows:"flip"}},null,"solid"), / ph-rows-solid/, true], [wears({folder:{color:"#33605d"}},null), / ph-colored/, true],
  [JSON.stringify((I.setTheme({accent:"#59406a"}), I.usualLook())), /"color":"#59406a","rows":null/, true],
  [JSON.stringify((I.setTheme({accent:"#59406a",accentRows:"gradient"}), I.usualLook())), /"rows":"gradient"/, true],
  [JSON.stringify((I.setTheme({accent:"#59406a",folder:{color:"#33605d"}}), I.usualLook())), /33605d/, true],
  [JSON.stringify((I.setTheme({}), I.usualLook())), /^\{\}$/, true],
  [JSON.stringify((I.setTheme({folder:{rows:"solid"}}), I.usualLook())), /"rows":"solid"/, true],
  [JSON.stringify((I.setTheme({accent:"#59406a",folder:{rows:"default"}}), I.usualLook())), /59406a/, true],
];
/* The look of a build being followed is not given to another build. */
I.follow(led("gradient")); I.setTheme({folder:{color:"#33605d"},followTitle:true,followFolders:true});
told.push([JSON.stringify(I.usualLook()), /33605d/, true], [I.folderTint(null,true).style, /33605d/, true], [I.folderTint(null,true).cls, / ph-rows-/, false],
  [I.folderTint(null,false).style, /2f4a78/, true]);
/* Nor with nothing picked at all, when it is slate, or for what a fade runs into. */
I.setTheme({followTitle:true,followFolders:true});
told.push([I.folderTint(null,{name:"B"}).style, /313949/, true], [I.folderTint(null,true).style, /313949/, true], [I.folderTint(null,true).style, /2f4a78/, false]);
I.setTheme({folder:{color:"#33605d",rows:"gradient"},followTitle:true,followFolders:true});
told.push([I.folderTint(null,true).style, /2f4a78/, false], [I.fadeDefault("#33605d",I.theme()), /^#000000$/, true]);
/* A gradient picked for the title alone reaches a build's folder, and its fade can be changed. */
told.push([wears({accent:"#59406a",accentRows:"gradient"},null), / ph-rows-gradient/, true],
  [I.folderTint(null,true,null,null,"#112233").style, /112233/, true], [wears({accent:"#59406a"},null), / ph-colored$/, true]);
for(const [got,want,yes] of told) { links++; if(want.test(got)!==yes){ loose++; console.log("FAIL build", got, String(want)); } }
console.log(links-loose+" of "+links+" linked palettes match");
process.exitCode = bad || loose ? 1 : 0;
