// PaperPin, a local screenshot layer for Zotero 11. MIT License.
"use strict";
var sessions = new Map(), books = new Map(), active = false, retryTimer;
const LIMIT = 16*1024*1024;
const clamp = (v,lo,hi) => Math.max(lo, Math.min(v,hi));
const err = e => Zotero.logError(e);
const ID = /^[0-9a-f]{24}$/;
function newID() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), n=>n.toString(16).padStart(2,"0")).join("");
}
function encode(bytes) {
  let s="";
  for(let i=0;i<bytes.length;i+=16384) s+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(s);
}
function decode(base) {
  const raw=atob(base), out=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++) out[i]=raw.charCodeAt(i);
  return out;
}
function pngURL(bytes) { return "data:image/png;base64,"+encode(bytes); }
function check(data) {
  const seen=new Set();
  if(data?.schema!==1 || !Array.isArray(data.pins) || typeof data.margin!=="boolean") throw Error("Unknown PaperPin format");
  for(const n of data.pins) {
    if(typeof n.id!=="string" || !ID.test(n.id) || seen.has(n.id) ||
      !Number.isSafeInteger(n.page) || n.page<1 ||
      ![n.x,n.y,n.w].every(f=>Number.isFinite(f)&&f>=0&&f<=1) || n.w===0 ||
      !Number.isFinite(n.aspect) || n.aspect<=0 || typeof n.side!=="boolean" ||
      typeof n.fold!=="boolean" || (n.mathml!=null&&(typeof n.mathml!=="string"||n.mathml.length>180000||!n.latex)) || (n.latex!=null&&(typeof n.latex!=="string"||n.latex.length>4096))) throw Error("Invalid PaperPin note");
    seen.add(n.id);
  }
  return data;
}
// Positions are fractions of the PDF page or its corresponding margin.
// Vertical fractions always refer to the associated PDF page.
function bounds(n,b) {
  let w=Math.min(b.w*n.w,b.h*n.aspect,b.w), h=w/n.aspect;
  if(n.fold){ w=Math.min(b.w,78); h=Math.min(b.h,28); }
  return {left:b.x+clamp(b.w*n.x,0,b.w-w),top:b.y+clamp(b.h*n.y,0,b.h-h),width:w,height:h};
}
function place(n,b,left,top,width) {
  n.w=clamp(width,Math.min(58,b.w,b.h*n.aspect),Math.min(b.w,b.h*n.aspect))/b.w;
  const r=bounds(n,b);
  n.x=clamp(left-b.x,0,b.w-r.width)/b.w;
  n.y=clamp(top-b.y,0,b.h-r.height)/b.h;
}
function openBook(item) {
  const key=item.libraryID+"-"+item.key;
  if(!/^\d+-[a-zA-Z0-9]+$/.test(key)) throw Error("Invalid item key");
  if(books.has(key))return books.get(key);
  const dir=PathUtils.join(Zotero.DataDirectory.dir,"paperpin-v1",key);
  const index=PathUtils.join(dir,"index.json");
  const book={dir,index,key,adding:0,views:new Set(),data:{schema:1,margin:false,pins:[]},queue:Promise.resolve(),ready:false,dirty:false};
  books.set(key,book);
  book.load=(async()=>{
    if(await IOUtils.exists(index))book.data=check(await IOUtils.readJSON(index));
    book.ready=true;
  })();
  return book;
}
function imagePath(b,id) {
  if(!ID.test(id))throw Error("Invalid image ID");
  return PathUtils.join(b.dir,id+".png");
}
async function mkdir(b) { await IOUtils.makeDirectory(b.dir,{createAncestors:true,ignoreExisting:true}); }
function save(b,removeID) {
  if(!b.ready)return;
  const snapshot=JSON.stringify(check(b.data));
  b.dirty=true;
  const writing=b.queue.then(async()=>{
    await mkdir(b);
    await IOUtils.writeUTF8(b.index,snapshot,{tmpPath:b.index+".tmp"});
    if(b.queue===writing)b.dirty=false;
    if(removeID) {
      try{await IOUtils.remove(imagePath(b,removeID),{ignoreAbsent:true});}
      catch(e){err(e);for(const s of b.views)s.say("批注已移除，但本地图片未能清理",true);}
    }
  }).catch(e=>{
    err(e); for(const s of b.views)s.say("保存失败，请检查磁盘空间和数据目录权限",true);
  });
  b.queue=writing;
  for(const s of b.views)s.sync();
  return writing;
}
function clipboardPNG(){
  const C=Components.classes,I=Components.interfaces;
  const tr=C["@mozilla.org/widget/transferable;1"].createInstance(I.nsITransferable);
  tr.init(null);
  tr.addDataFlavor("image/png");
  const clip=Services.clipboard;
  clip.getData(tr,clip.kGlobalClipboard);
  const result={};
  tr.getTransferData("image/png",result,{});
  const stream=result.value.QueryInterface(I.nsIInputStream);
  const bin=C["@mozilla.org/binaryinputstream;1"].createInstance(I.nsIBinaryInputStream);
  bin.setInputStream(stream);
  try {
    const size=bin.available();
    if(!size || size>LIMIT) throw Error("Clipboard size");
    const bytes=new Uint8Array(bin.readByteArray(size));
    if(bytes[0]!==137 || bytes[1]!==80 || bytes[2]!==78 || bytes[3]!==71)throw Error("Expected PNG");
    return pngURL(bytes);
  } finally { bin.close(); }
}
async function raster(doc,url){
  const im=doc.createElement("img");
  im.src=url;
  await im.decode();
  const w=im.naturalWidth,h=im.naturalHeight;
  if(!w||!h||w*h>32000000)throw Error("Image dimensions");
  const scale=Math.min(1,4096/Math.max(w,h));
  const canvas=doc.createElement("canvas");
  canvas.width=Math.max(1,Math.round(w*scale));
  canvas.height=Math.max(1,Math.round(h*scale));
  canvas.getContext("2d").drawImage(im,0,0,canvas.width,canvas.height);
  const png=canvas.toDataURL("image/png");
  if(!png.startsWith("data:image/png;base64,") || png.length>LIMIT*4/3)throw Error("PNG too large");
  return {aspect:canvas.width/canvas.height, png};
}
function element(d,tag,cls,txt) {
  const e=d.createElementNS("http://www.w3.org/1999/xhtml",tag);
  if(cls)e.className=cls;
  if(txt)e.textContent=txt;
  return e;
}
function listen(target,type,fn,opts,list){
  target.addEventListener(type,fn,opts);
  list.push(()=>target.removeEventListener(type,fn,opts));
}
function button(d,label,title,fn,cls="pp-btn"){
  const b=element(d,"button",cls,label);
  b.type="button"; b.title=title; b.setAttribute("aria-label",title);
  b.addEventListener("click",e=>{e.stopPropagation();fn(e);});
  return b;
}
function stop(e){ e.preventDefault();e.stopImmediatePropagation(); }
function editable(t){return t?.isContentEditable||t?.closest?.("input,textarea,select,[contenteditable=true],[role=textbox]");}
function styleBox(el,r) {
  for(const k of ["left","top","width","height"])el.style[k]=r[k]+"px";
}

const CSS_TEXT=`#pp-main,.pp-surface,.pp-ui{font:13px/1.5 system-ui,"Microsoft YaHei",sans-serif;letter-spacing:0;direction:ltr;--pp-accent:#096d68;--pp-paper:#fff;--pp-ink:#173431;--pp-soft:#e7f4f1;--pp-rule:#c9dcd9;color:var(--pp-ink)}
#pp-main,.pp-ui button,.pp-surface button{appearance:none;border:0;box-shadow:none;cursor:pointer;font:inherit;margin:0;min-width:0;min-height:0;box-sizing:border-box;color:inherit;text-align:center}
#pp-main{display:flex;align-items:center;justify-content:center;white-space:nowrap;font:600 12px system-ui;width:auto;height:26px;border-radius:6px;background:var(--pp-soft);color:var(--pp-accent);padding:0 7px;-moz-window-dragging:no-drag}
#pp-main:hover,#pp-main[data-on]{background:#0b736d;color:white}
.pp-ui,.pp-surface,.pp-ui *,.pp-surface *{box-sizing:border-box}
.pp-surface{pointer-events:none;overflow:hidden;position:absolute;inset:0;z-index:4;user-select:none}
.pp-strip{position:absolute;top:0;right:0;bottom:0;background-color:#f3f7f6;background-image:radial-gradient(#485f651f .9px,transparent .9px);background-size:14px 14px;border-left:1px solid var(--pp-rule);pointer-events:auto}
.pp-number{position:absolute;right:0;font-size:11px;color:#507a76;padding:3px 10px;border-top:1px solid var(--pp-rule);text-align:right;pointer-events:none}
.pp-ui{position:fixed;z-index:5000;user-select:none}
.pp-menu{padding:9px;width:min(246px,96vw);border:1px solid var(--pp-rule);background:var(--pp-paper);box-shadow:0 6px 24px #001f3226;border-radius:12px;overflow:auto;max-height:calc(100vh - 56px)}
.pp-title{display:flex;justify-content:space-between;font-weight:bold;padding:4px 7px 9px}
.pp-small{font-size:11px;color:var(--pp-accent);font-weight:500}
.pp-menu .pp-btn{display:block;background:transparent;width:100%;text-align:left;padding:7px 9px;border-radius:6px;white-space:pre;font-size:13px;line-height:1.5;height:auto}
.pp-menu .pp-btn:hover,.pp-surface button:hover{background:var(--pp-soft);color:var(--pp-accent)}
.pp-menu .pp-primary,.pp-menu .pp-primary:hover{background:#0b736d;color:white;font-weight:bold;margin-bottom:3px}
.pp-hint{padding:9px 7px 4px;border-top:1px solid var(--pp-rule);margin-top:6px;font-size:12px;opacity:.8;white-space:normal}
.pp-pin{position:absolute;pointer-events:auto;cursor:grab;background:#fff;border-radius:4px;outline:1px solid #549c9699;box-shadow:0 2px 7px #112d3b25;touch-action:none}
.pp-pin>img{display:block;width:100%;height:100%;border-radius:4px;pointer-events:none;object-fit:contain}
.pp-pin:hover,.pp-pin:focus-within,.pp-moving{outline:2px solid #0b877b;z-index:10!important}
.pp-actions{position:absolute;right:0;top:0;display:none;padding:2px;background:var(--pp-paper);border:1px solid var(--pp-rule);border-radius:5px;box-shadow:0 1px 4px #112d3b1f}
.pp-actions button{background:transparent;width:23px;height:21px;padding:0;border-radius:4px;font-size:14px;line-height:20px}
.pp-pin:hover .pp-actions,.pp-pin:focus-within .pp-actions{display:flex}
.pp-grip{display:none;position:absolute;bottom:-1px;right:-1px;height:16px;width:16px;background:linear-gradient(135deg,transparent 40%,#0b736d 41%);cursor:nwse-resize;border-radius:0 0 4px 0}
.pp-pin:hover .pp-grip,.pp-pin:focus-within .pp-grip{display:block}
.pp-moving{cursor:grabbing;z-index:20!important}
.pp-moving .pp-actions{display:none!important}
.pp-fold{display:flex;align-items:center;justify-content:center;background:var(--pp-soft);border-radius:7px;color:var(--pp-accent);font-size:12px;font-weight:bold}
.pp-fold .pp-actions,.pp-fold .pp-grip,.pp-fold:hover .pp-actions,.pp-fold:hover .pp-grip,.pp-fold:focus-within .pp-actions,.pp-fold:focus-within .pp-grip,.pp-fold img,.pp-pin:not(.pp-fold) .pp-tag{display:none!important}
.pp-veil{position:absolute;inset:0;z-index:25;cursor:crosshair;pointer-events:auto;background:#0b736d08;touch-action:none}
.pp-ghost{position:absolute;object-fit:contain;pointer-events:none;opacity:.73;outline:2px dashed #0b736d;background:white}
.pp-toast{bottom:23px;left:50%;transform:translateX(-50%);border-radius:9px;background:#12433f;color:white;padding:9px 15px;box-shadow:0 3px 12px #0002;max-width:90%;text-align:center;pointer-events:none;white-space:normal}
.pp-modal{inset:0;background:#0b192dde;overflow:auto;display:flex;align-items:safe center;justify-content:safe center;cursor:zoom-out;padding:25px}
.pp-modal img{display:block;max-width:96%;max-height:98%;cursor:zoom-in;background:white;object-fit:contain}
.pp-modal img.pp-full{max-width:none;max-height:none;cursor:zoom-out;flex-shrink:0}
.pp-modal .pp-btn{position:fixed;top:12px;right:14px;padding:5px 12px;border-radius:7px;background:white;color:#174545}
.pp-ui[hidden],.pp-surface[hidden],.pp-surface [hidden]{display:none!important}
@media(prefers-color-scheme:dark){#pp-main,.pp-ui,.pp-surface{--pp-paper:#202a2b;--pp-ink:#ebf6f4;--pp-soft:#20433f;--pp-rule:#394e50;--pp-accent:#8ce2d5}.pp-strip{background-color:#20292b;background-image:radial-gradient(#aaa3 .9px,transparent .9px)}.pp-number{color:#90b4ae}}

.pp-tools{display:flex;align-items:center;gap:3px}
#pp-main,#pp-formula{white-space:nowrap;font:600 12px system-ui;width:auto;height:26px;padding:0 7px}
#pp-formula{border:0;cursor:pointer;background:#195951;color:white;border-radius:6px}
#pp-formula:hover,#pp-formula[data-on]{background:#108376}
.pp-region{position:absolute;pointer-events:none;border:2px solid #00b7aa;background:#00c9b015;box-shadow:0 0 0 200vw #06191846}
.pp-select{background:transparent}
.pp-backdrop{inset:0;display:flex;align-items:center;justify-content:center;pointer-events:auto;background:#0b1c2d80;padding:14px}
.pp-sheet{display:flex;flex-direction:column;gap:12px;background:var(--pp-paper);color:var(--pp-ink);border:1px solid var(--pp-rule);border-radius:14px;box-shadow:0 14px 55px #001b2f33;padding:18px;width:min(580px,100%);max-height:96%;overflow:auto;white-space:normal}
.pp-sheet>*{flex-shrink:0}
.pp-sheet .pp-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.pp-row strong{font-size:16px}
.pp-row .pp-chip{margin-right:auto;color:var(--pp-accent);font-size:11px;background:var(--pp-soft);padding:3px 7px;border-radius:16px}
.pp-sheet .pp-btn{background:var(--pp-soft);color:var(--pp-accent);font:500 12px/1.4 system-ui;padding:7px 10px;height:auto;width:auto;border-radius:6px}
.pp-sheet .pp-hot,.pp-sheet .pp-btn:hover{background:#08786d;color:white}
.pp-sheet input.pp-path,.pp-sheet textarea.pp-latex{box-sizing:border-box;user-select:text;width:100%;min-height:36px;resize:vertical;background:var(--pp-paper);color:var(--pp-ink);border:1px solid var(--pp-rule);border-radius:7px;font:14px/1.55 Consolas,monospace;outline-offset:1px;padding:8px;direction:ltr}
.pp-sheet textarea.pp-latex{height:84px;min-height:55px}
.pp-sheet :focus-visible{outline:2px solid #10a995}
.pp-snippet{display:block;background:white;width:100%;height:clamp(56px,15vh,125px);object-fit:contain;border-radius:8px;border:1px solid var(--pp-rule);padding:8px}
.pp-render{min-height:60px;max-height:160px;border-radius:8px;background:var(--pp-soft);padding:14px 10px;overflow:auto;user-select:text;text-align:center;font-size:22px}
.pp-render:empty:before{content:"排版预览";font:12px system-ui;color:var(--pp-accent)}
.pp-render math{font-family:"Cambria Math","STIX Two Math",math;font-size:22px;display:block math;max-width:none;margin:auto}
.pp-status{font-size:12px;color:var(--pp-accent);user-select:text;line-height:1.6}
.pp-sheet p{margin:0;line-height:1.8;user-select:text}
.pp-fold .pp-tag{font-weight:600}
.pp-actions{z-index:2}
.pp-actions button{font-size:13px;width:22px}
.pp-pin:hover .pp-actions{max-width:100%;flex-wrap:wrap}


.pp-sheet .pp-palette{display:flex;flex-wrap:wrap;gap:4px}
.pp-palette .pp-btn{padding:5px 8px;color:var(--pp-ink);font-size:13px;background:transparent;border:1px solid var(--pp-rule)}
.pp-palette .pp-btn:hover{background:var(--pp-soft);color:var(--pp-accent)}
.pp-render math,.pp-typeset math{display:block math;width:max-content;max-width:none;math-style:normal;font-family:"Cambria Math","STIX Two Math",math;font-size:22px;margin:0 auto;color:inherit}
.pp-typeset{position:absolute;left:50%;top:50%;width:max-content;height:max-content;transform-origin:center;line-height:normal;pointer-events:none;user-select:none;color:#17242e}
.pp-eq{background:#fff;color:#17242e;outline:1px solid #62978c55;box-shadow:none}
.pp-eq .pp-actions{top:-24px;right:0;max-width:none!important}
.pp-eq .pp-actions::after{content:"";position:absolute;top:100%;height:4px;left:0;right:0}
.pp-eq.pp-low .pp-actions{top:100%;bottom:auto}
.pp-fold .pp-typeset{display:none}
.pp-sheet .pp-btn.pp-hot{font-weight:600}
.pp-snippet{max-height:95px}

@media print{.pp-ui,.pp-surface,.pp-tools,#pp-main{display:none!important}}`;


const ENGINE_PREF="extensions.paperpin.formulaDirectory";
const OCR_LIMIT=12000000;
const FX_RELEASE="https://github.com/Luoxr520/zotero-paperpin/releases/tag/v1.1.0";
function enginePath(){
  return Services.prefs.getStringPref(ENGINE_PREF,"");
}
async function engineAt(path) {
  // Only absolute local Windows paths explicitly selected by the reader.
  if(!/^[A-Za-z]:\\/.test(path)||path.split("\\").includes(".."))return null;
  const command=PathUtils.join(path,"runtime","Scripts","python.exe");
  const worker=PathUtils.join(path,"worker.py");
  try {
    const info=await IOUtils.readJSON(PathUtils.join(path,"paperpin-engine.json"));
    if(info.engine!=="paperpin-ocr"||info.protocol!==1)return null;
    for(const f of [command,worker,PathUtils.join(path,"models","encoder.onnx")]){
      if(!(await IOUtils.exists(f)))return null;
    }
    return {command,worker};
  }catch(_){return null;}
}
async function runFormula(path,input,job) {
  const env=await engineAt(path);
  if(job.done)return;
  if(!env)throw Error("setup");
  const {Subprocess}=ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs");
  const body=JSON.stringify(input);
  if(body.length>OCR_LIMIT)throw Error("size");
  const proc=await Subprocess.call({command:env.command,arguments:["-I","-B",env.worker],workdir:path,stderr:"ignore"});
  if(job.done){await proc.kill();return;}
  job.child=proc;
  const timer=setTimeout(()=>{job.timeout=true;proc.kill().catch(()=>{});},input.png?90000:15000);
  try{
    await proc.stdin.write(body);await proc.stdin.close();
    let data="",chunk;
    while((chunk=await proc.stdout.readString())){
      data+=chunk;
      if(data.length>1000000)throw Error("size");
    }
    if((await proc.wait()).exitCode!==0)throw Error("runtime");
    const result=JSON.parse(data);
    if(result.error)throw Error(result.error);
    if(typeof result.latex!=="string"||!result.latex.trim()||result.latex.length>4096)throw Error("empty");
    return result;
  }catch(e){
    proc.kill().catch(()=>{});
    throw e;
  }finally{clearTimeout(timer);job.child=null;}
}
function clipText(text){
  Components.classes["@mozilla.org/widget/clipboardhelper;1"].getService(Components.interfaces.nsIClipboardHelper).copyString(text);
}
function asMath(d,xml){
  if(!xml||xml.length>150000||/<!|<\?/.test(xml))return null;
  const ns="http://www.w3.org/1998/Math/MathML";
  const root=new DOMParser().parseFromString(xml,"application/xml").documentElement;
  if(root.localName!=="math")return null;
  const permitted=new Set(("math mrow mi mo mn mtext mspace mfrac msqrt mroot mstyle merror mpadded mphantom menclose msub msup msubsup munder mover munderover mmultiscripts mprescripts none mtable mtr mtd mlabeledtr mfenced").split(" "));
  let budget=3200;
  function clean(node,depth){
    if(--budget<0||depth>70)throw Error("limit");
    if(node.nodeType===3)return d.createTextNode(node.nodeValue);
    if(!permitted.has(node.localName)||node.namespaceURI!==ns)throw Error("unsupported");
    const el=d.createElementNS(ns,node.localName);
    for(const name of ["accent","accentunder","display","displaystyle","stretchy","fence","mathvariant","linethickness","columnalign","rowalign","separator","movablelimits","largeop"]){
      const v=node.getAttribute(name);if(v&&/^[a-zA-Z0-9 .-]{1,48}$/.test(v))el.setAttribute(name,v);
    }
    for(const child of node.childNodes)el.append(clean(child,depth+1));
    return el;
  }
  try{return clean(root,0);}catch(_){return null;}
}
function pageCrop(d,page,box){
  const canvases=Array.from(page.querySelectorAll(".canvasWrapper canvas,canvas")).filter(c=>c.width&&c.height);
  const src=canvases.find(c=>c.closest(".canvasWrapper")&&c.getBoundingClientRect().width>0)||canvases[0];
  if(!src)throw Error("canvas");
  const r=src.getBoundingClientRect();
  const x=Math.max(r.left,box.left), y=Math.max(r.top,box.top);
  const w=Math.min(r.right,box.right)-x, h=Math.min(r.bottom,box.bottom)-y;
  if(w<10||h<7||r.width<=0||r.height<=0)throw Error("selection");
  const kx=src.width/r.width, ky=src.height/r.height;
  const scale=Math.min(1,2800/(w*kx),1300/(h*ky));
  const c=element(d,"canvas");
  c.width=Math.max(1,Math.round(w*kx*scale));c.height=Math.max(1,Math.round(h*ky*scale));
  const ctx=c.getContext("2d");
  ctx.fillStyle="white";ctx.fillRect(0,0,c.width,c.height);
  ctx.drawImage(src,(x-r.left)*kx,(y-r.top)*ky,w*kx,h*ky,0,0,c.width,c.height);
  return c.toDataURL("image/png");
}


// Small offline LaTeX subset for the built-in templates. Unsupported commands
// are delegated to the optional local renderer, never executed as markup.
const NS_MATH="http://www.w3.org/1998/Math/MathML";
const SYMBOLS=Object.freeze(Object.fromEntries(
  ("alpha:α beta:β gamma:γ delta:δ epsilon:ϵ varepsilon:ε zeta:ζ eta:η theta:θ vartheta:ϑ iota:ι kappa:κ lambda:λ mu:μ nu:ν xi:ξ pi:π rho:ρ sigma:σ tau:τ upsilon:υ phi:ϕ varphi:φ chi:χ psi:ψ omega:ω "+
  "Gamma:Γ Delta:Δ Theta:Θ Lambda:Λ Xi:Ξ Pi:Π Sigma:Σ Phi:Φ Psi:Ψ Omega:Ω partial:∂ nabla:∇ infty:∞ sum:∑ prod:∏ int:∫ iint:∬ iiint:∭ oint:∮ pm:± mp:∓ cdot:⋅ times:× div:÷ "+
  "le:≤ leq:≤ ge:≥ geq:≥ ne:≠ neq:≠ approx:≈ equiv:≡ sim:∼ propto:∝ in:∈ notin:∉ subset:⊂ subseteq:⊆ cap:∩ cup:∪ emptyset:∅ forall:∀ exists:∃ to:→ rightarrow:→ leftarrow:← Rightarrow:⇒ Leftrightarrow:⇔ mapsto:↦ "+
  "cdots:⋯ ldots:… dots:… vdots:⋮ ddots:⋱ angle:∠ perpendicular:⊥ perp:⊥ parallel:∥ vert:| Vert:‖ langle:⟨ rangle:⟩ lbrace:{ rbrace:} ast:∗ star:⋆ circ:∘ otimes:⊗ oplus:⊕").split(" ").map(s=>s.split(":"))
));
function nativeMath(d,src){
  if(!src||src.length>4096)return null;
  let s=src.replace(/\\(?:left|right|displaystyle|limits|nolimits)\b/g,"").trim();
  const tok=s.match(/\\(?:begin|end)\{[a-zA-Z]+\}|\\[a-zA-Z]+|\\.|[0-9]+(?:\.[0-9]+)?|[^\s]/gu)||[];
  if(tok.length>1200)return null;
  let i=0;
  const node=(name,...children)=>{const el=d.createElementNS(NS_MATH,name);el.append(...children);return el;};
  const need=t=>{if(tok[i++]!==t)throw Error("group");};
  const word=(t)=>node("mi",t);
  function seq(stop,level){
    const row=node("mrow");
    while(i<tok.length&&!stop.includes(tok[i])){
      let base=atom(level+1),lo,hi;
      while(["_","^"].includes(tok[i])){
        const t=tok[i++];
        if(t==="_"){if(lo)throw Error("duplicate");lo=atom(level+1);}
        else{if(hi)throw Error("duplicate");hi=atom(level+1);}
      }
      const big=/^(∑|∏|lim|max|min)$/.test(base.textContent);
      if(lo&&hi)base=node(big?"munderover":"msubsup",base,lo,hi);
      else if(lo)base=node(big?"munder":"msub",base,lo);
      else if(hi)base=node(big?"mover":"msup",base,hi);
      row.append(base);
    }
    return row;
  }
  function atom(level){
    if(level>48||i>=tok.length)throw Error("depth");
    const t=tok[i++];
    const next=()=>atom(level+1);
    if(t==="{"){const group=seq(["}"],level);need("}");return group;}
    if(["}","^","_","&","$","\\\\"].includes(t))throw Error("syntax");
    if(t[0]!=="\\")return node(/^\d/.test(t)?"mn":/^\p{L}/u.test(t)?"mi":"mo",t==="-"?"−":t);
    const cmd=t.slice(1);
    if(Object.prototype.hasOwnProperty.call(SYMBOLS,cmd)){
      const v=SYMBOLS[cmd];return node(/\p{L}/u.test(v)?"mi":"mo",v);
    }
    if(/^([dt]?frac)$/.test(cmd))return node("mfrac",next(),next());
    if(cmd==="sqrt"){
      if(tok[i]!=="[")return node("msqrt",next());
      i++;const root=seq(["]"],level);need("]");return node("mroot",next(),root);
    }
    if(/^(sum|lim|sin|cos|tan|arcsin|arccos|arctan|log|ln|exp|min|max|det|arg|sup|inf|limsup|liminf|gcd|cot|sec|csc|sinh|cosh|tanh)$/.test(cmd))return node("mo",cmd);
    if(/^(quad|qquad|,|;|:|!| )$/.test(cmd))return node("mtext",cmd==="quad"?"\u2003":cmd==="qquad"?"\u2003\u2003":cmd==="!"?"":"\u2009");
    if(/^(hat|bar|vec|dot|ddot|overline|tilde)$/.test(cmd)){
      const mark={hat:"^",bar:"¯",vec:"→",dot:"˙",ddot:"¨",overline:"¯",tilde:"~"}[cmd];
      return node("mover",next(),node("mo",mark));
    }
    if(/^(mathbf|mathrm|mathbb|mathit|mathcal)$/.test(cmd)){
      const variant={mathbf:"bold",mathrm:"normal",mathbb:"double-struck",mathit:"italic",mathcal:"script"}[cmd];
      const inner=next();
      for(const a of [inner,...inner.querySelectorAll("mi")])a.setAttribute("mathvariant",variant);
      return inner;
    }
    if(/^begin\{(matrix|bmatrix|pmatrix|vmatrix)\}$/.test(cmd)){
      const end=t.replace("begin","end"),table=node("mtable");
      while(i<tok.length&&tok[i]!==end){
        const row=node("mtr");
        for(;;){
          row.append(node("mtd",seq(["&","\\\\",end],level)));
          if(tok[i]!=="&")break;i++;
        }
        table.append(row);
        if(tok[i]===end)break;need("\\\\");
      }
      need(end);
      const pair={b:"[]",p:"()",v:"||"}[cmd[6]];
      return pair?node("mrow",node("mo",pair[0]),table,node("mo",pair[1])):table;
    }
    if(/^[{}%$#&_|\s]$/.test(cmd))return node("mo",cmd);
    throw Error("unsupported");
  }
  try{
    const math=node("math",seq([],0));
    math.setAttribute("display","block");
    return math.textContent.trim()?math:null;
  }catch(_){return null;}
}
const templates=[
  ["分式","\\frac{a}{b}","a"],["根号","\\sqrt{x}","x"],["上标","{x}^{2}","x"],["下标","{x}_{i}","x"],
  ["积分","\\int_{a}^{b} f(x)\\,dx","a"],["求和","\\sum_{i=1}^{n} x_i","n"],
  ["极限","\\lim_{x\\to 0}\\frac{\\sin x}{x}","0"],["矩阵","\\begin{bmatrix}a & b \\\\ c & d\\end{bmatrix}","a & b"],
  ["向量","\\vec{v}","v"],["偏导","\\frac{\\partial f}{\\partial x}","f}"],
  ["α","\\alpha "],["β","\\beta "],["π","\\pi "],["θ","\\theta "],["λ","\\lambda "],["∞","\\infty "],
  ["±","\\pm "],["×","\\times "],["≤","\\leq "],["≥","\\geq "],["→","\\to "]
];
function fitMath(target,math){
  let inner=target.querySelector(".pp-typeset");
  if(!inner){
    inner=element(target.ownerDocument,"div","pp-typeset");
    inner.append(math);target.append(inner);
  }
  const k=Math.min((target.clientWidth-8)/Math.max(1,inner.scrollWidth),(target.clientHeight-6)/Math.max(1,inner.scrollHeight));
  inner.style.transform="translate(-50%,-50%) scale("+Math.max(.01,k)+")";
}

class Session {
  constructor(reader,d,book) {
    this.reader=reader;this.d=d;this.win=d.defaultView;this.b=book;
    this.cards=new Map();this.off=[];this.frameOff=[];
    book.views.add(this);
    this.style=element(d,"style","",CSS_TEXT); d.head.append(this.style);
    this.btn=button(d,"贴图","PaperPin 论文贴图",()=>this.toggleMenu(),"toolbar-button");
    this.btn.id="pp-main";
    this.fx=button(d,"公式","插入公式或框选识别",()=>this.formulaMenu(),"toolbar-button");
    this.fx.id="pp-formula";
    this.tools=element(d,"div","pp-tools");this.tools.append(this.btn,this.fx);
    this.menu=element(d,"div","pp-ui pp-menu");this.menu.hidden=true;
    this.toast=element(d,"div","pp-ui pp-toast");this.toast.hidden=true;this.toast.setAttribute("role","status");
    this.root=element(d,"div","pp-surface");
    this.strip=element(d,"div","pp-strip");this.root.append(this.strip);
    d.body.append(this.menu,this.toast);
    this.insert=()=>this.schedule();
    this.key=e=>this.onKey(e);
    this.outside=e=>{if(!this.menu.contains(e.target)&&!this.tools.contains(e.target))this.menu.hidden=true;};
    listen(this.win,"pointerdown",this.outside,true,this.off);
    listen(this.win,"keydown",this.key,true,this.off);
    listen(this.win,"resize",this.insert,false,this.off);
    listen(this.win,"pagehide",()=>this.close(),false,this.off);
    this.strip.addEventListener("wheel",e=>this.wheel(e),{passive:false});
    this.bind();
    this.poll=setInterval(()=>{try{if(!this.win||this.win.closed)this.close();else this.bind();}catch(e){err(e);this.close();}},1500);
    book.load.then(()=>{if(!this.dead)this.sync();}).catch(e=>{
      err(e);if(!this.dead)this.say("贴图索引读取失败，已暂停写入。请检查备份。",true);
    });
  }
  bind(){
    if(this.dead)return;
    const host=this.d.getElementById("primary-view"), f=host?.querySelector("iframe");
    if(!host||!f)return;
    const fd=f.contentDocument, sc=fd?.getElementById("viewerContainer");
    if(!sc)return;
    if(!this.btn.isConnected){
      const end=this.d.querySelector(".toolbar .end");
      if(end)end.prepend(this.tools);
    }
    if(this.sc===sc&&this.root.parentNode===host)return;
    this.unbind();
    this.host=host;this.f=f;this.fd=fd;this.sc=sc;
    this.oldWidth=[f.style.getPropertyValue("width"),f.style.getPropertyPriority("width")];
    host.append(this.root);
    const w=fd.defaultView;
    listen(sc,"scroll",this.insert,{passive:true},this.frameOff);
    listen(w,"resize",this.insert,false,this.frameOff);
    listen(w,"pointerdown",this.outside,true,this.frameOff);
    listen(w,"keydown",this.key,true,this.frameOff);
    listen(w,"paste",e=>{
      if(!e.isTrusted||editable(e.target)||!this.b.ready||this.modal)return;
      const file=Array.from(e.clipboardData?.files||[]).find(f=>/^image\/(png|jpeg|webp)$/.test(f.type));
      if(file){stop(e);this.importFile(file);}
    },true,this.frameOff);
    const obs=new this.win.ResizeObserver(this.insert);
    obs.observe(host);obs.observe(sc);obs.observe(fd.getElementById("viewer")||sc);
    this.frameOff.push(()=>obs.disconnect());
    const mo=new this.win.MutationObserver(this.insert);
    mo.observe(fd.getElementById("viewer")||sc,{childList:true});
    this.frameOff.push(()=>mo.disconnect());
    this.sync();
  }

  stopOCR(){
    const job=this.formulaJob;
    if(job){job.done=true;job.child?.kill().catch(()=>{});this.formulaJob=null;}
    clearTimeout(this.mathTimer);
    this.fx?.removeAttribute("data-on");
  }
  dialogue(title){
    this.cancel();
    const d=this.d;
    const m=element(d,"div","pp-ui pp-backdrop"),panel=element(d,"section","pp-sheet");
    m.setAttribute("role","dialog");m.setAttribute("aria-label",title);
    const head=element(d,"div","pp-row");
    head.append(element(d,"strong","",title),element(d,"span","pp-chip","本机离线"),
      button(d,"关闭  Esc","关闭公式窗口",()=>this.cancel()));
    panel.append(head);m.append(panel);this.d.body.append(m);this.modal=m;
    m.tabIndex=-1;m.focus({preventScroll:true});
    m.addEventListener("keydown",e=>{if(e.key==="Escape"){stop(e);this.cancel();}else e.stopPropagation();});
    return panel;
  }
  setupFormula(next){
    const d=this.d, box=this.dialogue("公式识别设置");
    const folder=element(d,"input","pp-path");
    folder.value=enginePath();folder.placeholder="粘贴已安装的 PaperPin-OCR 文件夹完整路径";
    folder.setAttribute("aria-label","本地识别组件目录");folder.spellcheck=false;
    const status=element(d,"div","pp-status","仅选择你信任的本地组件。识别时将运行所选目录内的 Python 和 worker.py。");
    const actions=element(d,"div","pp-row");
    const savePath=button(d,"连接并继续","检查并保存目录",async()=>{
      const path=folder.value.trim().replace(/^"|"$/g,"").replace(/[\\/]+$/,"").replace(/\//g,"\\");
      if(!await engineAt(path)){
        status.textContent="未找到完整组件。请先运行 Install.cmd，再粘贴含 worker.py 和 models 的文件夹路径。";return;
      }
      if(!box.isConnected)return;
      if(!Services.prompt.confirm(Zotero.getMainWindow(),"PaperPin","允许识别时运行下列本机目录中的 Python 和识别脚本？\n\n"+path+"\n\n请确认该目录来自可信的 PaperPin 发布包。"))return;
      Services.prefs.setStringPref(ENGINE_PREF,path);
      this.cancel();if(next)next();else this.say("已连接本地识别组件");
    },"pp-btn pp-hot");
    actions.append(button(d,"下载组件","打开 GitHub 发布页",()=>Zotero.launchURL(FX_RELEASE)),
      button(d,"断开","清除本机目录设置",()=>{
        if(Services.prefs.prefHasUserValue(ENGINE_PREF))Services.prefs.clearUserPref(ENGINE_PREF);
        this.cancel();this.say("已清除连接，磁盘文件保持不变");
      }),savePath);
    box.append(element(d,"p","","首次使用需要 Windows 64 位。下载并解压 OCR 组件到固定位置，双击 Install.cmd。出现 Ready 后复制窗口中显示的路径。"),folder,status,actions);
    folder.focus();
  }
  startFormula(){
    if(!this.sc||!this.b.ready){this.say("请等待 PDF 加载完成");return;}
    if(!enginePath()){this.setupFormula(()=>this.startFormula());return;}
    this.cancel();this.hidden=false;this.sync();
    const v=element(this.d,"div","pp-veil pp-select");
    const rect=element(this.d,"div","pp-region");
    rect.hidden=true;v.append(rect);
    this.veil=v;this.pending={select:true};this.fx.setAttribute("data-on","");
    this.root.append(v);v.tabIndex=-1;v.focus({preventScroll:true});
    this.say("拖框选中一条公式，避开编号和正文   ·   Esc 取消",true);
    let start=null;
    v.addEventListener("contextmenu",e=>{stop(e);this.cancel();});
    v.addEventListener("wheel",e=>{if(start)stop(e);else this.wheel(e);},{passive:false});
    v.addEventListener("pointerdown",e=>{
      if(e.button!==0||start)return;
      stop(e);
      const t=this.target(e);
      if(!t||t.side){this.say("请在 PDF 正文中框选，识别已有贴图可点图片上的 ƒx");return;}
      start={...t,id:e.pointerId,scroll:this.sc.scrollTop,left:this.sc.scrollLeft};
      v.setPointerCapture(e.pointerId);this.toast.hidden=true;
    });
    const update=e=>{
      if(!start||e.pointerId!==start.id)return;
      const {x,y,b}=start,r=this.root.getBoundingClientRect();
      const tx=clamp(e.clientX-r.left,b.x,b.x+b.w),ty=clamp(e.clientY-r.top,b.y,b.y+b.h);
      const area={left:Math.min(x,tx),top:Math.min(y,ty),width:Math.abs(tx-x),height:Math.abs(ty-y)};
      styleBox(rect,area);rect.hidden=false;
      return area;
    };
    v.addEventListener("pointermove",update);
    v.addEventListener("pointercancel",()=>this.cancel());
    v.addEventListener("pointerup",e=>{
      const box=update(e);if(!box)return;
      const hit=start;start=null;
      if(box.width<10||box.height<7||hit.scroll!==this.sc.scrollTop||hit.left!==this.sc.scrollLeft){
        rect.hidden=true;this.say("选区太小或页面移动了，请重新框选");return;
      }
      try{
        const g=this.layout(),left=box.left-g.dx,top=box.top-g.dy;
        const png=pageCrop(this.d,this.page(hit.page),{left,top,right:left+box.width,bottom:top+box.height});
        this.formulaResult(png,null,{page:hit.page,box,b:hit.b});
      }catch(_){
        this.cancel();this.say("页面图像暂不可用。请等待加载，或用系统截图后选择「贴图 → 识别剪贴板公式」");
      }
    });
  }
  async clipboardFormula(){
    if(!enginePath()){this.setupFormula(()=>this.clipboardFormula());return;}
    try{
      let url;
      try{url=clipboardPNG();}
      catch(_){
        const items=await this.win.navigator.clipboard.read();
        const item=items.find(x=>x.types.includes("image/png"));
        const blob=await item.getType("image/png");
        if(blob.size>LIMIT)throw Error("size");
        url=pngURL(new Uint8Array(await blob.arrayBuffer()));
      }
      const {png}=await raster(this.d,url);
      if(!this.dead)this.formulaResult(png);
    }catch(_){this.say("没有读到截图。可以先将图片贴到页面，再点图片上的 ƒx");}
  }

  equationEditor(pin=null,source="",png=null,origin=null){
    if(!this.b.ready||!this.sc){this.say("请等待论文加载完成");return;}
    const d=this.d,manual=!png;
    const box=this.dialogue(manual?(pin?"编辑公式":"插入公式"):"公式识别"+(origin?"  ·  第 "+origin.page+" 页":""));
    const picture=element(d,"img","pp-snippet");
    if(png){picture.src=png;picture.alt="原始公式截图";}
    const rendered=element(d,"div","pp-render");
    const status=element(d,"div","pp-status");status.setAttribute("role","status");
    const edit=element(d,"textarea","pp-latex");
    edit.placeholder=manual?"点击上方模板，或输入 LaTeX，如 E=mc^2":"识别后可直接修改 LaTeX";
    edit.setAttribute("aria-label","LaTeX 源码");edit.spellcheck=false;edit.maxLength=4096;
    const tools=element(d,"div","pp-row"),copies=element(d,"div","pp-row"),palette=element(d,"div","pp-palette");
    const info=t=>{status.textContent=t;};
    let latest="",mathml="",measured=2;
    const raw=()=>edit.value.trim();
    const copy=(name,get,hot=false)=>button(d,name,name,()=>{
      const value=get();
      if(!raw()||!value){info("请等待识别或预览完成，再复制。");return;}
      try{clipText(value);info("已复制 · "+name.replace(/^复制\s*/,""));}
      catch(_){edit.focus();edit.select();info("剪贴板不可用，已选中 LaTeX，请按 Ctrl + C");}
    },hot?"pp-btn pp-hot":"pp-btn");
    const paint=math=>{
      if(!math){info("暂时无法排版，请检查括号和命令。仍可复制 LaTeX。");return;}
      rendered.replaceChildren(math);
      latest=raw();mathml=new XMLSerializer().serializeToString(math);
      const r=math.getBoundingClientRect();
      measured=clamp((r.width+8)/Math.max(1,r.height+6),.18,35);
      info(manual?"可选中文字再点分式或根号。插入后，双击公式继续编辑。":"请对照原图检查上下标和符号。可在下方直接修改。");
    };
    const run=async(ocr)=>{
      this.stopOCR();
      const job={done:false};this.formulaJob=job;
      latest="";mathml="";rendered.replaceChildren();
      if(!ocr){
        if(!raw()){info("选择模板开始编辑。无需安装 OCR 模型。");return;}
        const quick=nativeMath(d,raw());
        if(quick){paint(quick);return;}
        if(!enginePath()){info("请检查语法。安装本地识别组件后，还可以排版更多 LaTeX 命令。");return;}
      }
      info(ocr?"正在本机识别…":"正在更新预览…");
      try{
        const result=await runFormula(enginePath(),ocr?{png:png.split(",")[1]}:{latex:raw()},job);
        if(job.done||!box.isConnected)return;
        if(ocr)edit.value=result.latex;
        paint(asMath(d,result.mathml)||nativeMath(d,raw()));
      }catch(e){
        if(job.done||!box.isConnected)return;
        const reasons={setup:"未找到本地识别组件，请检查组件目录。",size:"图片过大，请缩小选区。",install:"组件缺失，请重新运行 Install.cmd。",empty:"没有识别到公式，请放大 PDF 后重新框选。",recognize:"请只框选一行清晰的印刷公式。"};
        info(job.timeout?"识别超时，请缩小选区后重试。":reasons[e.message]||"本机进程运行失败，请检查组件设置或重新运行 Install.cmd。");
      }
    };
    const changed=()=>{
      this.stopOCR();mathml="";rendered.replaceChildren();
      const quick=nativeMath(d,raw());
      if(quick){paint(quick);return;}
      info("等待编辑完成…");this.mathTimer=setTimeout(()=>run(false),420);
    };
    edit.addEventListener("input",changed);
    for(const [label,template,key] of templates){
      const b=button(d,label,template,()=>{
        const a=edit.selectionStart,z=edit.selectionEnd,chosen=edit.value.slice(a,z);
        let val=template;
        const replace=chosen&&["分式","根号","上标","下标","向量"].includes(label);
        const pos=key?template.indexOf(key,template.indexOf("{")+1):0;
        if(replace)val=template.slice(0,pos)+chosen+template.slice(pos+key.length);
        if(edit.value.length+val.length-(z-a)>4096)return;
        edit.setRangeText(val,a,z,"end");edit.focus();
        if(key&&!replace&&pos>=0)edit.setSelectionRange(a+pos,a+pos+1);
        changed();
      });
      b.addEventListener("mousedown",e=>e.preventDefault());palette.append(b);
    }
    copies.append(copy("复制 LaTeX",raw),copy("行内 $…$",()=>"$"+raw()+"$"),
      copy("独立 $$…$$",()=>"$$\n"+raw()+"\n$$"),copy("复制 MathML",()=>latest===raw()?mathml:""));
    const put=button(d,manual&&pin?"保存修改":"插入到页面","插入可编辑公式",async()=>{
      if(!raw()||latest!==raw()||!mathml){info("请先完成有效的公式预览");return;}
      const data={latex:raw(),mathml,aspect:measured};
      if(manual&&pin){
        if(!this.b.data.pins.includes(pin))return;
        const h=pin.w/pin.aspect;
        Object.assign(pin,data,{w:Math.min(.95,Math.max(.04,h*measured))});
        for(const view of this.b.views){
          view.cards.get(pin.id)?.remove();view.cards.delete(pin.id);
        }
        this.cancel();await save(this.b);
        if(!this.b.dirty)this.say("已保存公式");return;
      }
      this.prepare(data);
    },"pp-btn pp-hot");
    tools.append(put);
    if(!manual){
      tools.append(button(d,"重新框选","重新框选",()=>this.startFormula()),
        button(d,"重新识别","重新识别原始截图",()=>run(true)),
        button(d,"组件设置","组件设置",()=>this.setupFormula(()=>this.formulaResult(png,pin,origin))));
      if(pin||origin)tools.append(button(d,pin?"保存到贴图":"保留截图与源码","保存截图和 LaTeX 到本机",async()=>{
        if(!raw()){info("请先识别或输入 LaTeX");return;}
        const latex=raw();
        if(pin){
          if(!this.b.data.pins.includes(pin))return;
          pin.latex=latex;await save(this.b);
          if(!this.b.dirty&&box.isConnected){this.cancel();this.say("已保存公式");}
        }else{
          const {page,b,box:area}=origin;
          const n={page,x:0,y:0,w:1,aspect:picture.naturalWidth/picture.naturalHeight||area.width/area.height,side:false,fold:true,latex};
          place(n,b,area.left+area.width+6,area.top,Math.min(b.w*.62,Math.max(185,area.width)));
          this.cancel();this.add(n,{png});
        }
      }));
    }
    if(png)box.append(picture);
    box.append(palette,edit,rendered,status,copies,tools);
    edit.value=source;
    if(manual){edit.focus();if(!pin?.mathml||!asMath(d,pin.mathml))run(false);else paint(asMath(d,pin.mathml));}
    else run(!source);
  }
  formulaResult(png,pin=null,origin=null){
    if(!png?.startsWith("data:image/png;base64,")){this.say("请等图片加载后再识别");return;}
    if(!enginePath()&&!pin?.latex){this.setupFormula(()=>this.formulaResult(png,pin,origin));return;}
    this.equationEditor(pin,pin?.latex||"",png,origin);
  }
  formulaMenu(){
    if(!this.menu.hidden&&this.menu.dataset.mode==="math"){this.menu.hidden=true;return;}
    const m=this.menu,d=this.d;
    m.replaceChildren(element(d,"div","pp-title","公式"));m.dataset.mode="math";
    const add=(s,f)=>m.append(button(d,s,s,()=>{m.hidden=true;f();}));
    add("插入公式",()=>this.equationEditor());
    add("框选识别 PDF 公式",()=>this.startFormula());
    add("识别剪贴板公式",()=>this.clipboardFormula());
    add("本地组件设置",()=>this.setupFormula());
    m.append(element(d,"div","pp-hint","手动插入可直接使用。截图识别需首次安装 Windows 本地组件。"));
    m.hidden=false;
    const r=this.fx.getBoundingClientRect();m.style.top=Math.min(48,r.bottom+6)+"px";
    m.style.left=clamp(r.right-m.offsetWidth,4,this.win.innerWidth-m.offsetWidth-5)+"px";
  }
  unbind(){
    for(const fn of this.frameOff.splice(0)){try{fn();}catch(_){}}
    if(this.f&&this.marginWidth)this.f.style.setProperty("width",...this.oldWidth);
    this.marginWidth=0;this.f=this.fd=this.sc=this.host=null;
  }
  close(){
    if(this.dead)return;
    this.dead=true;this.stopOCR();
    clearInterval(this.poll);clearTimeout(this.timer);
    try{if(this.frame)this.win.cancelAnimationFrame(this.frame);this.unbind();}catch(_){}
    for(const fn of this.off.splice(0)){try{fn();}catch(_){}}
    for(const el of [this.root,this.style,this.tools,this.menu,this.toast,this.modal,this.input]){try{el?.remove();}catch(_){}}
    this.cards.clear();this.b.views.delete(this);sessions.delete(this.d);
    const b=this.b;
    b.queue.then(()=>{if(!b.views.size&&!b.dirty&&!b.adding&&books.get(b.key)===b)books.delete(b.key);});
  }
  say(text,persistent=false){
    if(this.dead)return;
    clearTimeout(this.timer);
    this.toast.textContent=text;this.toast.hidden=false;
    if(!persistent)this.timer=setTimeout(()=>{this.toast.hidden=true;},3000);
  }
  toggleMenu(){
    if(!this.menu.hidden&&this.menu.dataset.mode!=="math"){this.menu.hidden=true;return;}this.menu.dataset.mode="pins";
    if(!this.b.ready||!this.sc){this.say("PDF 或贴图索引尚未就绪");return;}
    const m=this.menu,d=this.d,b=this.b;
    m.replaceChildren();
    const title=element(d,"div","pp-title","PaperPin");
    title.append(element(d,"span","pp-small",b.data.pins.length+" 张 · 本机保存"));
    m.append(title);
    const add=(text,fn,primary=false)=>m.append(button(d,text,text,()=>{
      m.hidden=true;fn();
    },primary?"pp-btn pp-primary":"pp-btn"));
    add("粘贴截图        Ctrl + V",()=>this.fromClipboard(),true);
    add("从文件添加图片…",()=>this.chooseFile());
    add(b.data.margin?"收起右侧留白":"打开右侧留白",()=>{
      this.cancel();b.data.margin=!b.data.margin;this.hidden=false;save(b);
      if(!b.data.margin&&b.data.pins.some(n=>n.side))this.say("留白区贴图已隐藏，重新打开即可查看");
    });
    add(this.hidden?"显示所有贴图":"暂时隐藏贴图",()=>{this.cancel();this.hidden=!this.hidden;this.sync();});
    if(b.dirty)add("重新保存位置",()=>save(b));
    add("框选 PDF 公式",()=>this.startFormula());
    add("识别剪贴板公式",()=>this.clipboardFormula());
    add("公式识别设置",()=>this.setupFormula());
    const pages=[...new Set(b.data.pins.map(n=>n.page))].sort((a,b)=>a-b);
    if(pages.length){
      m.append(element(d,"div","pp-hint","跳转到有贴图的页面"));
      for(const page of pages){
        const notes=b.data.pins.filter(n=>n.page===page);
        add("第 "+page+" 页    ·    "+notes.length+" 张"+(notes.some(n=>n.side)?"  含留白":""),()=>{
          this.cancel(); this.hidden=false;
          if(notes.some(n=>n.side)&&!b.data.margin){b.data.margin=true;save(b);}
          this.sync();
          Promise.resolve(this.reader.navigate({pageIndex:page-1})).catch(err);
        });
      }
    }
    m.append(element(d,"div","pp-hint","粘贴后单击页面放置。拖动图片移动，拖右下角缩放，双击放大。按 Esc 取消。"));
    m.hidden=false;
    const r=this.btn.getBoundingClientRect();
    m.style.top=Math.min(48,r.bottom+6)+"px";
    m.style.left=clamp(r.right-m.offsetWidth,4,this.win.innerWidth-m.offsetWidth-5)+"px";
  }
  onKey(e) {
    if(!e.isTrusted||editable(e.target))return;
    if(e.key==="Escape"&&(this.modal||this.pending||!this.menu.hidden||this.drag)){
      stop(e);
      if(this.drag){this.drag=null;this.schedule();}
      this.cancel();return;
    }
    if(!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey||e.key.toLowerCase()!=="v"||this.modal||!this.b.ready||!this.sc)return;
    if(e.currentTarget===this.win&&e.target!==this.d.body&&!this.root.contains(e.target)&&e.target!==this.btn&&!this.menu.contains(e.target))return;
    let png;
    try{png=clipboardPNG();}catch(_){return;} // Native paste may still supply a File.
    stop(e);this.prepare(png);
  }
  async fromClipboard(){
    try{return await this.prepare(clipboardPNG());}
    catch(_){
      try {
        const items=await this.win.navigator.clipboard.read();
        for(const item of items)if(item.types.includes("image/png")){
          return await this.importFile(await item.getType("image/png"));
        }
      }catch(_){}
      this.say("未读到截图。请在正文按 Ctrl + V，或选择「从文件添加图片」");
    }
  }
  chooseFile(){
    this.input?.remove();
    const input=element(this.d,"input");this.input=input;
    input.type="file";input.accept="image/png,image/jpeg,image/webp";input.hidden=true;
    input.addEventListener("change",()=>{const f=input.files[0];if(f)this.importFile(f);input.remove();},{once:true});
    this.d.body.append(input);input.click();
  }
  async importFile(file){
    if(file.size>LIMIT||!/^image\/(png|jpeg|webp)$/.test(file.type)){this.say("请选择 16 MB 以内的 PNG、JPEG 或 WebP");return;}
    try{await this.prepare("data:"+file.type+";base64,"+encode(new Uint8Array(await file.arrayBuffer())));}
    catch(e){err(e);this.say("无法读取图片");}
  }
  cancel(){
    this.stopOCR();
    this.modal?.remove();this.modal=null;
    this.veil?.remove();this.veil=null;this.pending=null;
    this.menu.hidden=this.toast.hidden=true;
    this.btn.removeAttribute("data-on");
  }
  async prepare(url){
    if(this.busy||!this.b.ready||!this.sc||this.dead)return;
    this.busy=true;this.cancel();
    try{
      const payload=url?.mathml?url:await raster(this.d,url);
      if(this.dead)return;
      this.pending=payload;
      this.hidden=false;this.sync();
      this.btn.setAttribute("data-on","");
      this.veil=element(this.d,"div","pp-veil");
      const ghost=element(this.d,payload.mathml?"div":"img","pp-ghost");
      if(payload.mathml)fitMath(ghost,asMath(this.d,payload.mathml));else ghost.src=payload.png;
      ghost.hidden=true;
      this.veil.append(ghost);this.root.append(this.veil);
      this.veil.addEventListener("pointermove",e=>{
        const dest=this.destination(e,payload);
        ghost.hidden=!dest;if(dest){styleBox(ghost,bounds(dest.n,dest.b));if(payload.mathml)fitMath(ghost);}
      });
      this.veil.addEventListener("wheel",e=>this.wheel(e),{passive:false});
      this.veil.addEventListener("contextmenu",e=>{stop(e);this.cancel();});
      this.veil.addEventListener("pointerdown",e=>{
        if(e.button!==0)return;stop(e);
        const dest=this.destination(e,payload);
        if(!dest){this.say("请点在 PDF 页面内或右侧留白区，Esc 取消");return;}
        this.cancel();this.add(dest.n,payload);
      });
      this.veil.tabIndex=-1;this.veil.focus({preventScroll:true});
      this.say(payload.mathml?"单击页面或右侧留白插入公式   ·   Esc 取消":"单击放置截图   ·   Esc 取消",true);
    }catch(e){err(e);this.say("图片过大或格式不支持，请尝试截取较小区域");}
    finally{this.busy=false;}
  }
  async add(n,payload){
    const b=this.b;
    b.adding++;
    try{
      n.id=newID();
      await mkdir(b);
      if(payload.mathml)Object.assign(n,{mathml:payload.mathml,latex:payload.latex});
      else await IOUtils.write(imagePath(b,n.id),decode(payload.png.split(",")[1]),{noOverwrite:true});
      b.data.pins.push(n);
      await save(b);
      if(!b.dirty)this.say("已保存到本机");
    }catch(e){err(e);this.say("图片未保存，请检查本地目录权限",true);}
    finally{b.adding--;if(!b.views.size&&!b.adding&&!b.dirty&&books.get(b.key)===b)books.delete(b.key);}
  }
  wheel(e){
    if(!this.sc||e.ctrlKey)return;
    e.preventDefault();const factor=e.deltaMode===1?26:e.deltaMode===2?this.sc.clientHeight:1;
    this.sc.scrollBy(e.deltaX*factor,e.deltaY*factor);
  }

  sync(){
    if(this.dead||!this.host)return;
    this.root.hidden=!!this.hidden;
    this.btn.textContent=this.hidden?"贴图 · 隐":"贴图";
    this.schedule();
  }
  schedule(){
    if(this.dead||this.frame)return;
    this.frame=this.win.requestAnimationFrame(()=>{
      this.frame=0;
      if(!this.dead&&this.host)try{this.paint();}catch(e){err(e);}
    });
  }
  layout(){
    const width=this.host.clientWidth;
    const margin=(!this.hidden&&this.b.data.margin)?Math.min(420,Math.round(width*.32)):0;
    if(this.marginWidth!==margin){
      if(margin)this.f.style.setProperty("width","calc(100% - "+margin+"px)","important");
      else this.f.style.setProperty("width",...this.oldWidth);
      this.marginWidth=margin;
    }
    this.strip.hidden=!margin;this.strip.style.width=margin+"px";
    const root=this.root.getBoundingClientRect(), r=this.f.getBoundingClientRect();
    return {root,dx:r.left-root.left+this.f.clientLeft,dy:r.top-root.top+this.f.clientTop,
      right:r.right-root.left,margin};
  }
  region(el,side,g){
    if(!el||side&&!g.margin)return null;
    const r=el.getBoundingClientRect();
    const w=side?g.margin-14:el.clientWidth,h=el.clientHeight;
    if(w<1||h<1)return null;
    return {x:side?g.root.width-g.margin+7:g.dx+r.left+el.clientLeft,y:g.dy+r.top+el.clientTop,w,h};
  }
  page(page){
    return this.fd.querySelector('.page[data-page-number="'+page+'"]');
  }
  target(e){
    const g=this.layout(), x=e.clientX-g.root.left,y=e.clientY-g.root.top;
    const side=!!g.margin&&x>=g.root.width-g.margin;
    const sx=side?Math.round(this.sc.clientWidth/2):x-g.dx;
    const sy=y-g.dy;
    let el=this.fd.elementFromPoint(sx,sy)?.closest(".page[data-page-number]");
    if(!el&&side){
      // Two-page spreads can have an empty space in their centre.
      for(const candidate of this.fd.querySelectorAll(".page[data-page-number]")){
        const r=candidate.getBoundingClientRect();
        if(sy>=r.top&&sy<r.bottom&&r.right>0&&r.left<this.sc.clientWidth)el=candidate;
      }
    }
    const b=this.region(el,side,g);
    if(!b||!side&&(x<b.x||x>b.x+b.w)||y<b.y||y>b.y+b.h)return null;
    return {x,y,side,page:Number(el.getAttribute("data-page-number")),b};
  }
  destination(e,payload){
    const hit=this.target(e);if(!hit)return null;
    const {x,y,side,page,b}=hit;
    const n={page,side,fold:false,x:0,y:0,w:1,aspect:payload.aspect};
    const w=payload.mathml?Math.min(b.w*.95,Math.max(62,Math.min(440,46*n.aspect))):Math.min(side?b.w*.97:Math.min(345,b.w*.45),b.h*.65*n.aspect);
    place(n,b,x-w*.5,y-w/n.aspect*.5,w);
    return {n,b};
  }
  paint(){
    const g=this.layout(), seen=new Set();
    if(!this.hidden&&g.root.width>0&&g.root.height>0){
      for(const pin of this.b.data.pins){
        const n=this.drag?.n.id===pin.id?this.drag.n:pin;
        const b=this.region(this.page(n.page),n.side,g);
        if(!b)continue;
        const r=bounds(n,b);
        if((r.top+r.height < -90||r.top>g.root.height+90||r.left+r.width<0||r.left>g.root.width)&&this.drag?.n.id!==pin.id)continue;
        seen.add(n.id);
        const card=this.cards.get(n.id)||this.card(pin);
        card.classList.toggle("pp-fold",n.fold);
        card.classList.toggle("pp-moving",this.drag?.n.id===n.id);
        const tag=card.querySelector(".pp-tag");
        const label=pin.latex?"▸ 公式":"▸ 贴图";
        if(tag.textContent!==label)tag.textContent=label;
        card.title=n.fold?"单击展开，拖动移动":"拖动移动 · 双击放大";
        styleBox(card,r);
        if(n.mathml&&!n.fold){card.classList.toggle("pp-low",r.top<28);fitMath(card);card.title="双击编辑公式 · 拖动移动";}
        card.style.clipPath=n.side||r.left+r.width<=g.right?"none":"inset(0 "+(r.left+r.width-g.right)+"px 0 0)";
      }
    }
    for(const [id,card] of this.cards)if(!seen.has(id)){
      card.remove();this.cards.delete(id);
    }
  }
  card(pin){
    const d=this.d, el=element(d,"div","pp-pin"), img=element(d,"img");
    this.cards.set(pin.id,el);
    img.alt="正在载入…";img.draggable=false;
    const editFormula=()=>this.equationEditor(pin,pin.latex);
    if(pin.mathml){
      el.classList.add("pp-eq");img.hidden=true;
      const math=asMath(d,pin.mathml)||nativeMath(d,pin.latex)||element(d,"span","",pin.latex);
      fitMath(el,math);
    }
    else IOUtils.read(imagePath(this.b,pin.id)).then(bytes=>{
      if(el.isConnected&&bytes.length<=LIMIT)img.src=pngURL(bytes);
    }).catch(e=>{err(e);img.alt="图片丢失";});
    const actions=element(d,"div","pp-actions");
    actions.append(
      button(d,"ƒx","识别或编辑公式",pin.mathml?editFormula:()=>this.formulaResult(img.getAttribute("src"),pin)),
      ...(pin.mathml?[]:[button(d,"⤢","放大查看",()=>this.preview(img))]),
      button(d,"−","折叠贴图",()=>{pin.fold=true;save(this.b);}),
      button(d,"×","删除贴图",()=>this.remove(pin))
    );
    const grip=element(d,"span","pp-grip");grip.title="拖动以等比例缩放";
    el.tabIndex=0;
    el.append(img,element(d,"span","pp-tag",pin.latex?"▸ 公式":"▸ 贴图"),grip,actions);
    const openCard=pin.mathml?editFormula:()=>this.preview(img);
    el.addEventListener("dblclick",e=>{if(!pin.fold&&!e.target.closest(".pp-actions"))openCard();});
    el.addEventListener("keydown",e=>{
      if(e.target!==el||e.key!=="Enter")return;
      stop(e);if(pin.fold){pin.fold=false;save(this.b);}else openCard();
    });
    el.addEventListener("wheel",e=>this.wheel(e),{passive:false});
    el.addEventListener("pointerdown",e=>{
      if(e.button!==0||this.drag||e.target.closest(".pp-actions"))return;
      const b=this.region(this.page(pin.page),pin.side,this.layout());
      if(!b)return;
      stop(e);
      const r=bounds(pin,b);
      this.drag={n:{...pin},x:e.clientX,y:e.clientY,ptr:e.pointerId,resize:e.target===grip,b,r,moved:false};
      el.setPointerCapture(e.pointerId);
      el.focus({preventScroll:true});
    });
    el.addEventListener("pointermove",e=>{
      const drag=this.drag;
      if(!drag||drag.ptr!==e.pointerId||drag.n.id!==pin.id)return;
      const {n,r,b}=drag,dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if(!drag.moved&&Math.hypot(dx,dy)<3)return;
      drag.moved=true;
      if(drag.resize){
        const max=Math.min(b.w+b.x-r.left,(b.h+b.y-r.top)*n.aspect);
        const amount=(dx+dy/n.aspect)/(1+1/(n.aspect*n.aspect));
        place(n,b,r.left,r.top,Math.min(max,r.width+amount));
      }else{
        const hit=this.target(e);
        const dest=hit?.b||b;
        n.page=hit?.page??pin.page;n.side=hit?.side??pin.side;
        const w=pin.fold?pin.w*dest.w:r.width;
        place(n,dest,r.left+dx,r.top+dy,w);
      }
      this.schedule();
    });
    const end=e=>{
      const drag=this.drag;
      if(!drag||drag.ptr!==e.pointerId||drag.n.id!==pin.id)return;
      this.drag=null;
      if(e.type==="pointerup"){
        if(drag.moved){Object.assign(pin,drag.n);save(this.b);}
        else if(pin.fold){pin.fold=false;save(this.b);}
      }
      this.schedule();
    };
    for(const t of ["pointerup","pointercancel","lostpointercapture"])el.addEventListener(t,end);
    this.root.append(el);
    return el;
  }
  preview(img){
    if(!img.getAttribute("src"))return;
    this.cancel();
    const m=element(this.d,"div","pp-ui pp-modal"),big=element(this.d,"img");
    big.src=img.src;big.title="单击切换原始尺寸";m.tabIndex=-1;
    m.addEventListener("click",e=>{if(e.target===big)big.classList.toggle("pp-full");else this.cancel();});
    m.append(big,button(this.d,"关闭  Esc","关闭预览",()=>this.cancel()));
    this.d.body.append(m);this.modal=m;m.focus();
  }
  remove(pin){
    if(!Services.prompt.confirm(Zotero.getMainWindow(),"PaperPin","删除第 "+pin.page+" 页的这个对象？此操作无法撤销。"))return;
    const data=this.b.data;
    data.pins=data.pins.filter(n=>n.id!==pin.id);
    save(this.b,pin.mathml?undefined:pin.id);
  }
}
function mount(reader,doc,append){
  if(!active||!doc?.body||reader.type!=="pdf"||!reader.itemID)return;
  try{
    let s=sessions.get(doc);
    if(!s){
      const item=Zotero.Items.get(reader.itemID);
      if(!item)return;
      s=new Session(reader,doc,openBook(item));
      sessions.set(doc,s);
    }
    if(append)append(s.tools);
    else if(!s.btn.isConnected)doc.querySelector(".toolbar .end")?.prepend(s.tools);
  }catch(e){err(e);}
}
function renderToolbar({reader,doc,append}){mount(reader,doc,append);}
function attachOpenReaders(){
  for(const r of Zotero.Reader._readers||[]){
    try{
      const d=r._iframeWindow?.document;
      if(d?.getElementById("primary-view")&&d.querySelector(".toolbar .end"))mount(r,d);
    }catch(e){err(e);}
  }
}
function install(){}
async function startup({id}){
  await Zotero.initializationPromise;
  active=true;
  Zotero.Reader.registerEventListener("renderToolbar",renderToolbar,id);
  attachOpenReaders();
  retryTimer=setTimeout(attachOpenReaders,1800);
}
async function shutdown(){
  active=false;
  clearTimeout(retryTimer);
  Zotero.Reader.unregisterEventListener("renderToolbar",renderToolbar);
  for(const s of [...sessions.values()]){try{s.close();}catch(e){err(e);}}
  await Promise.all([...books.values()].map(b=>b.queue));
  books.clear();
}
function uninstall(){}
