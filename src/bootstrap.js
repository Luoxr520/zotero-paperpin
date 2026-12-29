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
    if(n.crop!=null&&!checkCrop(n.crop))throw Error("Invalid crop");
    if((n.note!=null&&(typeof n.note!=="string"||!n.note.trim()||n.note.length>3000))||
       (n.strokes!=null&&!validInk(n.strokes))||[n.note,n.mathml,n.strokes].filter(Boolean).length>1)
      throw Error("Invalid editable note");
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


.pp-ui .pp-sheet.pr-editor{
 --pr-bg:#f6f8fb;--pr-sel:#e3efff;--pr-blue:#165ba9;--pr-muted:#566778;--pr-stroke:#d6dfe9;--pr-text:#17273a;
 --pp-accent:var(--pr-blue);--pp-rule:var(--pr-stroke);--pp-ink:var(--pr-text);--pp-soft:var(--pr-sel);
 width:min(1140px,100%);max-height:96%;padding:0;gap:0;overflow:auto;border-radius:12px;color:var(--pr-text);
 box-shadow:0 14px 55px #06152d38;font:14px/1.45 "Segoe UI","Microsoft YaHei UI",system-ui,sans-serif
}
.pr-editor [hidden]{display:none!important}
.pr-editor>.pp-row:first-child{padding:10px 18px;border-bottom:1px solid var(--pr-stroke)}
.pr-editor>.pp-row:first-child strong{font-size:16px;padding-right:6px}
.pr-editor .pp-row .pp-chip{color:var(--pr-blue);background:var(--pr-sel);font-size:11px}
.pr-editor .pp-row .pp-btn{font:13px/1.4 system-ui,sans-serif;padding:7px 13px;background:var(--pp-paper);color:var(--pr-text);border:1px solid var(--pr-stroke)}
.pr-editor .pp-row .pp-btn:hover{background:var(--pr-sel);color:var(--pr-blue)}
.pr-editor .pp-row .pp-hot{background:#155fad;color:#fff;border-color:#155fad;font-weight:600}
.pr-editor .pp-row .pp-hot:hover{background:#124f93;color:white}
.pr-editor .pp-row .pp-hot:disabled{opacity:.48;cursor:default}
.pr-editor button:focus-visible,.pr-editor .pp-latex:focus-visible{outline:2px solid var(--pr-blue);outline-offset:-2px}
.pr-bar,.pr-controls,.pr-groups,.pr-symbols,.pr-arrows,.pr-line,.pr-switch,.pr-history,.pr-editor .pr-group,.pr-thumb,.pr-editor .pr-tile,.pr-stage{display:flex;align-items:center}
.pr-editor .pr-bar{border-bottom:1px solid var(--pr-stroke);padding:8px 10px;background:var(--pp-paper);gap:7px}
.pr-bar .pr-controls{border-right:1px solid var(--pr-stroke);padding-right:7px}
.pr-editor button.pr-group{position:relative;flex-direction:column;flex:1 0 53px;white-space:nowrap;justify-content:center;border-radius:6px;height:86px;padding:2px 5px 12px;background:transparent;color:var(--pr-text)}
.pr-editor .pr-group::after{content:"";position:absolute;bottom:7px;width:5px;height:5px;transform:rotate(45deg);border-right:1.4px solid currentColor;border-bottom:1.4px solid currentColor}
.pr-editor .pr-group:hover,.pr-editor .pr-group[aria-expanded=true],.pr-editor button.pr-nav:hover,.pr-editor button.pr-button:not(:disabled):hover,.pr-editor button.pr-symbol:hover{background:var(--pr-sel);color:var(--pr-blue)}
.pr-editor .pr-group[aria-expanded=true]{box-shadow:inset 0 0 0 1px #90b7e2}
.pr-editor .pr-pi,.pr-editor .pr-thumb{height:48px;justify-content:center;line-height:1;font:italic 33px "Cambria Math",serif;display:flex;align-items:center}
.pr-thumb math,.pr-tile math,.pr-grid math{display:block math;font-family:"Cambria Math","STIX Two Math",math;math-style:normal;line-height:normal;font-size:23px;width:max-content;margin:0;pointer-events:none;color:inherit;max-width:none}
.pr-thumb math:has(mfrac),.pr-thumb math:has(mtable){font-size:16px}
.pr-thumb math:has(munderover),.pr-thumb math:has(msubsup),.pr-thumb math:has(mover){font-size:17px}
.pr-editor .pr-label{font:12px/20px "Microsoft YaHei UI",system-ui}
.pr-groups{flex:1 1 auto;gap:1px;min-width:0;overflow-x:auto;scrollbar-width:thin;align-items:stretch}
.pr-symbols{gap:3px;padding-right:9px;border-right:1px solid var(--pr-stroke);height:80px;flex-shrink:0}
.pr-table{display:grid;grid-template-columns:repeat(8,29px);grid-auto-rows:30px;gap:3px;align-content:center;min-height:66px}
.pr-editor button.pr-symbol,.pr-editor button.pr-nav{width:100%;height:100%;border:1px solid var(--pr-stroke);border-radius:3px;background:var(--pp-paper);font:18px/1 "Cambria Math",serif;color:var(--pr-text);padding:0}
.pr-arrows{flex-direction:column;height:64px;width:20px;gap:1px}
.pr-editor button.pr-nav{font:14px/1 system-ui}
.pr-line{gap:12px;padding:9px 18px;background:var(--pr-bg);border-bottom:1px solid var(--pr-stroke)}
.pr-history{margin-left:auto;gap:3px}
.pr-switch{border:1px solid var(--pr-stroke);border-radius:6px;padding:2px;background:var(--pp-paper)}
.pr-editor button.pr-button{background:transparent;border-radius:4px;padding:5px 10px;min-height:26px;font:12px/1.3 system-ui;color:var(--pr-muted)}
.pr-editor .pr-switch button[aria-pressed=true]{background:var(--pr-sel);color:var(--pr-blue);font-weight:600}
.pr-help,.pr-editor .pp-status{font-size:12px;color:var(--pr-muted)}
.pr-editor .pr-history button:nth-child(-n+2){font:21px/1 system-ui;padding:2px 7px}
.pr-editor .pr-history button:disabled{opacity:.32;cursor:default}
.pr-editor .pr-menu{position:fixed;z-index:6000;padding:8px 12px 13px;width:min(365px,95vw);border-radius:8px;border:1px solid var(--pr-stroke);background:var(--pp-paper);overflow:auto;box-shadow:0 8px 24px #172d492b}
.pr-menu .pr-heading{font-weight:600;font-size:13px;padding:3px 1px 8px}
.pr-cards{display:grid;gap:5px;grid-template-columns:repeat(4,minmax(0,1fr))}
.pr-cards+.pr-heading{margin-top:10px;padding-top:9px;border-top:1px solid var(--pr-stroke)}
.pr-editor button.pr-tile{width:100%;height:75px;border:1px solid var(--pr-stroke);border-radius:4px;background:var(--pp-paper);padding:2px;color:var(--pr-text);justify-content:center;overflow:hidden}
.pr-tile math{font-size:20px}
.pr-tile .pr-dotted{border:1px dashed var(--pr-muted);background:var(--pr-bg);border-radius:1px}
.pr-tile:hover .pr-dotted{border-color:var(--pr-blue);background:var(--pp-paper)}
.pr-editor button.pr-tile:hover{background:var(--pr-sel);border-color:var(--pr-blue);color:var(--pr-blue)}
.pr-editor .pr-all .pr-cards{grid-template-columns:repeat(8,minmax(0,1fr))}
.pr-editor .pr-all .pr-tile{height:33px}
.pr-all .pr-tile math{font-size:17px}
.pr-recipes .pr-cards{grid-template-columns:1fr}
.pr-recipes button.pr-tile{height:89px;flex-direction:column;gap:4px}
.pr-recipes .pr-tile span{font-size:11px;color:var(--pr-muted)}
.pr-recipes .pr-tile math{font-size:19px}
.pr-stage{min-height:122px;max-height:255px;padding:20px 24px;overflow:auto;position:relative;align-items:safe center;justify-content:safe center;background:var(--pp-paper);direction:ltr}
.pr-surface{position:relative;flex:none;width:max-content;height:max-content;line-height:normal}
.pr-grid math{font-size:30px;min-height:22px}
.pr-editor input.pr-cell{appearance:none;display:block;position:absolute;z-index:3;box-sizing:border-box;min-height:0;min-width:0;margin:0;padding:0 2px;outline:none;border:1px solid transparent;background:var(--pr-bg);color:var(--pr-text);font:italic 26px/1.2 "Cambria Math","Times New Roman",serif;text-align:center;user-select:text;border-radius:4px;box-shadow:none;caret-color:var(--pr-blue)}
.pr-editor input.pr-cell:placeholder-shown,.pr-editor input.pr-cell.pr-blank{border:1.5px dashed #758da9}
.pr-editor input.pr-cell.pr-quiet{background:transparent;border-color:transparent}
.pr-editor input.pr-cell:hover{border-color:#659ace}
.pr-editor input.pr-cell:focus{background:var(--pr-sel);border:1.5px solid var(--pr-blue);outline:none}
.pr-editor input.pr-cell::placeholder{font:14px/1.2 system-ui;color:var(--pr-muted)}
.pr-ruler{position:fixed;top:-300px;left:0;visibility:hidden;white-space:pre;font:italic 28px "Cambria Math","Times New Roman",serif;pointer-events:none}
.pr-editor .pp-render{margin:0 18px;padding:18px 55px;min-height:72px;max-height:145px;position:relative;border-radius:7px;background:var(--pr-bg);color:var(--pr-text)}
.pr-editor .pp-render::before{content:"预览";position:absolute;left:13px;top:10px;font:12px system-ui;color:var(--pr-muted)}
.pr-editor .pp-render:empty:before{content:"预览";color:var(--pr-muted)}
.pr-editor .pp-render:empty:after{content:"填写公式后显示排版效果";color:var(--pr-muted);font:13px system-ui}
.pr-editor textarea.pp-latex{margin:16px 18px;width:calc(100% - 36px);padding:10px 14px;font-size:16px}
.pr-editor .pp-status{padding:9px 18px 14px}
.pr-editor .pp-snippet{width:calc(100% - 36px);margin:10px 18px 0;flex-shrink:0}
.pr-editor .pp-methods{padding:7px 18px 0}
.pr-editor .pp-methods .pp-status{padding:0 10px 0 0}
.pr-editor .pp-methods button.pp-btn{padding:4px 10px;font-size:12px}
.pr-editor .pp-methods button[aria-pressed=true]{color:var(--pr-blue);border-color:var(--pr-blue);background:var(--pr-sel)}
.pr-editor .pr-bottom{display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:12px 18px;border-top:1px solid var(--pr-stroke);background:var(--pr-bg)}
.pr-bottom .pp-row:last-child{margin-left:auto;flex-direction:row-reverse}
@media (max-width:1060px){.pr-editor .pr-bar{flex-wrap:wrap;gap:5px}.pr-bar .pr-controls{order:2}.pr-controls .pr-group{height:38px!important;flex-direction:row!important;padding:4px 9px 4px 3px!important;gap:4px}.pr-controls .pr-group::after{display:none}.pr-controls .pr-pi{font-size:21px}.pr-bar .pr-symbols{order:3;height:auto;flex:1;min-width:0;border:0;overflow-x:auto;padding:0}.pr-bar .pr-groups{flex-basis:100%}.pr-table{display:flex;min-height:0;height:30px}.pr-table button.pr-symbol{flex:0 0 29px}.pr-arrows{flex-direction:row;height:30px;width:80px;flex-shrink:0}}
@media (max-width:680px){.pr-editor .pr-help{display:none}.pr-editor .pr-groups{display:grid;grid-template-columns:repeat(6,minmax(0,1fr))}.pr-editor button.pr-group{height:63px;padding-bottom:6px;min-width:0}.pr-editor .pr-group::after{display:none}.pr-editor .pr-thumb{height:38px}.pr-editor .pr-label{font-size:11px}.pr-line,.pr-editor .pr-bottom{padding:8px}.pr-editor .pp-row .pp-btn{padding:6px 7px;font-size:12px}.pr-editor .pr-table{display:grid;grid-template-columns:repeat(8,24px);gap:1px;height:55px;grid-auto-rows:26px}.pr-editor .pr-arrows{flex-direction:column;height:56px;width:18px}.pr-editor .pr-stage{padding:15px 8px;min-height:104px}}
@media(prefers-color-scheme:dark){.pp-ui .pp-sheet.pr-editor{--pr-bg:#222c39;--pr-sel:#1a426b;--pr-blue:#98ccff;--pr-muted:#afc4d6;--pr-stroke:#455664;--pr-text:#e5efff;--pp-paper:#17212a}}

.pp-penbar{font-size:12px;gap:5px;min-height:35px}
.pr-editor .pp-penbar{padding:7px 18px 2px}
.pp-penbar span.pp-inklabel{opacity:.78;margin:0 4px 0 6px}
.pp-penbar span.pp-inklabel:first-child{margin-left:0}
.pp-ui .pp-penbar button.pp-btn,.pp-ui .pp-drawtools button.pp-btn{font:13px/1.4 system-ui;padding:5px 12px;border:1px solid var(--pp-rule);border-radius:6px;background:var(--pp-paper);color:var(--pp-ink)}
.pp-ui .pp-penbar button.pp-btn[aria-pressed=true],.pp-ui .pp-drawtools button[aria-pressed=true]{background:#e1eeff;color:#104e99;border-color:#6697d3;font-weight:600}
.pp-ui .pp-penbar button.pp-swatch{display:inline-block;min-width:0;width:19px;height:19px;background:var(--swatch);border:2px solid var(--pp-paper);border-radius:50%;padding:0;margin:0 2px;outline:1px solid #74809855}
.pp-ui .pp-penbar button.pp-swatch[aria-pressed=true]{outline:2px solid #4381bd}
.pp-sheet.pp-writing{width:min(750px,100%);gap:14px}
.pp-writing .pp-input{padding:12px 14px;width:100%;height:96px;min-height:56px;border-radius:8px;border:1px solid var(--pp-rule);background:var(--pp-paper);color:var(--pp-ink);font:16px/1.5 system-ui;resize:vertical;user-select:text}
.pp-writing .pp-writeview,.pp-writing svg.pp-pad{background-color:white;background-image:linear-gradient(#6484b21c 1px,transparent 1px);background-size:100% 38px;border-radius:9px;border:1px solid #c5d4df;color:#223047}
.pp-writeview{min-height:110px;max-height:260px;overflow:auto;padding:12px}
.pp-writing svg.pp-pad{width:100%;height:auto;aspect-ratio:5/2;flex:none;cursor:crosshair;touch-action:none;display:block;background-image:radial-gradient(#a3b7cb 0.8px,transparent 1px);background-size:20px 20px}
.pp-ui .pp-writefoot{justify-content:space-between;flex-wrap:wrap}
.pp-ui .pp-writefoot span{font-size:12px;opacity:.8}
.pp-script{white-space:pre;width:max-content;line-height:1.5;font-family:var(--pp-face);font-size:26px;padding:1px 6px;color:var(--pp-color);letter-spacing:.4px}
.pp-hand:not(.pp-fold){background:transparent;box-shadow:none}
.pp-hand:not(:hover):not(:focus-within):not(.pp-moving):not(.pp-ghost){outline:none}
.pp-typeset svg{display:block;max-width:none;max-height:none}
.pp-ui .pp-render[data-pen]{background:#f5f8fc;color:var(--pp-color)}
.pp-ui .pp-render[data-pen] math,.pp-surface .pp-eq[data-pen] .pp-typeset{color:var(--pp-color)}
:is(.pp-render,.pp-eq):is([data-pen=hand],[data-pen=brush]) math :is(mi,mn,mtext){font-family:var(--pp-face)!important;font-style:normal!important;text-transform:none!important;font-weight:500}
.pp-ui .pp-drawtools .pp-penbar{margin-right:auto}
.pp-ui .pp-sheet.pp-cropper{width:min(890px,98vw);gap:14px;overflow:auto}
.pp-cropper .pp-cropstage{display:flex;flex:none;align-items:center;justify-content:center;min-height:155px;overflow:hidden;background-color:#273444;background-image:radial-gradient(#647080 0.9px,transparent 1px);background-size:15px 15px;border:1px solid #26374b;border-radius:10px;padding:18px}
.pp-cropper .pp-trim{position:relative;overflow:hidden;touch-action:none;cursor:crosshair;width:max-content;height:max-content;max-width:100%;outline-offset:4px;outline-color:#77c9ff}
.pp-trim>img{pointer-events:none;display:block;margin:0;object-fit:fill;width:100%;height:100%;background:white;user-select:none}
.pp-trim .pp-box{position:absolute;box-shadow:0 0 0 20000px #091523a8,inset 0 0 0 2px #1b99e3;outline:1px solid white;cursor:move;touch-action:none}
.pp-trim .pp-box::before{content:"";position:absolute;inset:0;background:linear-gradient(to right,transparent 33.1%,#47aefb90 33.1% 33.45%,transparent 33.45% 66.5%,#47aefb90 66.5% 66.85%,transparent 66.85%),linear-gradient(to bottom,transparent 33.1%,#47aefb90 33.1% 33.45%,transparent 33.45% 66.5%,#47aefb90 66.5% 66.85%,transparent 66.85%);pointer-events:none}
.pp-trim .pp-anchor{position:absolute;width:14px;height:14px;transform:translate(-50%,-50%);background:#fff;border:2px solid #1376ca;box-shadow:0 0 2px #134e90;border-radius:3px}
.pp-cropper .pp-stats{font-size:13px;font-variant-numeric:tabular-nums;line-height:1.5}
.pp-cropper .pp-hint{padding:0;border:0;margin:0}
.pp-pin .pp-actions .pp-trim-btn{font-size:12px;white-space:nowrap;width:39px}
.pp-pin .pp-actions{width:max-content;max-width:none;white-space:nowrap}
.pp-pin.pp-out .pp-actions{top:-24px}
.pp-pin.pp-out.pp-low .pp-actions{top:100%}
.pp-pin.pp-out .pp-actions:after{content:"";position:absolute;inset:-4px 0;z-index:-1}
.pp-modal .pp-btn.pp-preview-crop{right:124px;background:#08786d;color:white}
@media print{.pp-ui,.pp-surface,.pp-tools,#pp-main{display:none!important}}`;


const ENGINE_PREF="extensions.paperpin.formulaDirectory";
const OCR_LIMIT=12000000;
const FX_RELEASE="https://github.com/Luoxr520/zotero-paperpin/releases/tag/v1.3.0";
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
    for(const f of [command,worker,...["encoder.onnx","decoder.onnx","image_resizer.onnx","tokenizer.json"].map(n=>PathUtils.join(path,"models",n))]){
      if(!(await IOUtils.exists(f)))return null;
    }
    return {command,worker};
  }catch(_){return null;}
}
const COMPAT_PREF="extensions.paperpin.formulaFileMode";
const compatMode=()=>!!Services.prefs.getBoolPref?.(COMPAT_PREF,false);
const issues={
  setup:"组件目录不完整。请选择含 worker.py、runtime 和 models 的目录。",
  blank:"图片里没有检测到清晰笔迹。请重新框选公式，或用系统截图后选择「识别剪贴板公式」。",
  decode:"无法读取图片，请用系统截图重试。",
  size:"选区太大，请只保留一条公式。",
  module:"未能加载 Zotero 的进程接口。可尝试兼容模式。",
  launch:"无法启动识别程序。请检查组件路径，或尝试兼容模式。",
  pipe:"识别程序与 Zotero 通信失败。可尝试兼容模式。",
  runtime:"识别程序异常退出。请运行「公式 → 识别自检」。",
  reply:"未收到有效结果。请运行「公式 → 识别自检」。",
  files:"无法读写组件的 cache 文件夹，请检查目录权限。",
  cleanup:"临时文件未能删除。请在组件 cache 目录检查 paperpin-job 文件夹。",
  timeout:"识别超时。请缩小选区或运行「识别自检」。",
  install:"Python 依赖或模型加载失败，请检查组件安装。",
  empty:"未识别出公式。请避开编号和正文，或尝试原图。",
  recognize:"模型未能处理此图。请只框一条清晰的印刷公式，可用原图重试。"
};
function issueText(error,job){
  const id=job.timeout?"timeout":Object.hasOwn(issues,error?.message)?error.message:job.stage||"runtime";
  const exit=Number.isInteger(job.exit)&&job.exit!==0?" / "+job.exit:"";
  const detail=job.kind?" / "+job.kind:"";
  return (issues[id]||issues.runtime)+"  ["+id+exit+detail+"]";
}
function killChild(child){
  try{child?.kill()?.catch?.(()=>{});}catch(_){}
}
function parseReply(data,job){
  let result;
  try{result=JSON.parse(data.trim().replace(/^\uFEFF/,""));}catch(_){throw Error("reply");}
  if(result?.error){
    if(result.kind==="UnidentifiedImageError")throw Error("decode");
    if(/^[A-Za-z]{2,30}Error$/.test(result.kind||""))job.kind=result.kind;
    throw Error(["install","recognize","size","empty"].includes(result.error)?result.error:"reply");
  }
  if(!result||typeof result.latex!=="string"||!result.latex.trim()||result.latex.length>4096)throw Error("empty");
  return result;
}
async function pipeRequest(env,path,body,job){
  job.stage="module";
  const {Subprocess}=ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs");
  job.stage="launch";
  const proc=await Subprocess.call({command:env.command,arguments:["-I","-B",env.worker],workdir:path,stderr:"pipe"});
  if(job.done||job.timeout){killChild(proc);throw Error("timeout");}
  job.child=proc;job.stage="pipe";
  // A GUI host need not have a valid stderr handle. Drain both streams
  // concurrently. Neither the screenshot nor raw process output goes to logs.
  async function drain(stream,isError){
    let data="";
    for(;;){
      const chunk=await stream.readString();
      if(!chunk)break;
      if(isError){
        if(/DLL load failed|No module named|ModuleNotFoundError|ImportError/.test(chunk))job.kind="ImportError";
        continue;
      }
      if(data.length+chunk.length>1000000)throw Error("size");
      data+=chunk;
    }
    return data;
  }
  const send=async()=>{await proc.stdin.write(body);await proc.stdin.close();};
  const [data,,status]=await Promise.all([drain(proc.stdout,false),proc.stderr?drain(proc.stderr,true):null,proc.wait(),send()]);
  job.exit=status.exitCode;
  if(job.exit!==0)throw Error(job.kind==="ImportError"?"install":"runtime");
  return data;
}
// Explicit opt-in for systems where Mozilla's subprocess pipes fail. Arguments
// are separate strings, never a shell command. Keep user data off the command line.
const LOCAL_BRIDGE=[
  "import io, runpy, sys",
  "sys.stderr=io.StringIO()",
  "with open(sys.argv[2],'r',encoding='utf-8') as inp, open(sys.argv[3],'x',encoding='utf-8') as out:",
  "    sys.stdin,sys.stdout=inp,out",
  "    runpy.run_path(sys.argv[1],run_name='__main__')",
  "    out.flush()",
  "    sys.stdin,sys.stdout=sys.__stdin__,sys.__stdout__"
].join("\n");
async function fileRequest(env,path,body,job){
  const dir=PathUtils.join(path,"cache","paperpin-job-"+newID());
  const input=PathUtils.join(dir,"input.json"),out=PathUtils.join(dir,"output.json");
  job.stage="files";
  await IOUtils.makeDirectory(dir,{ignoreExisting:false,createAncestors:true,permissions:0o700});
  try{
    await IOUtils.writeUTF8(input,body,{mode:"create"});
    if(job.done||job.timeout)throw Error("timeout");
    job.stage="launch";
    const C=Components.classes,I=Components.interfaces;
    const exe=C["@mozilla.org/file/local;1"].createInstance(I.nsIFile);
    exe.initWithPath(env.command);
    const proc=C["@mozilla.org/process/util;1"].createInstance(I.nsIProcess);
    proc.init(exe);proc.startHidden=true;
    const args=["-I","-B","-c",LOCAL_BRIDGE,env.worker,input,out];
    await new Promise((resolve,reject)=>{
      proc.runwAsync(args,args.length,{observe(_subject,topic){
        try{
          if(topic!=="process-finished")throw Error("launch");
          job.exit=proc.exitValue;
          if(job.exit!==0)throw Error("runtime");
          resolve();
        }catch(e){reject(e);}
      }});
      job.child=proc;
    });
    job.stage="files";
    if((await IOUtils.stat(out)).size>1000000)throw Error("size");
    return await IOUtils.readUTF8(out);
  }finally{
    // Never recursively remove a cache directory.
    let failed=false;
    for(const f of [input,out,dir]){
      try{await IOUtils.remove(f,{ignoreAbsent:true,recursive:false});}catch(_){failed=true;}
    }
    if(failed)throw Error("cleanup");
  }
}
async function runFormula(path,input,job,compat=compatMode()){
  job.stage="setup";
  const env=await engineAt(path);
  if(job.done)return;
  if(!env)throw Error("setup");
  const body=JSON.stringify(input);
  if(body.length>OCR_LIMIT)throw Error("size");
  let timer;
  try{
    const timeout=new Promise((_,reject)=>{
      timer=setTimeout(()=>{job.timeout=true;killChild(job.child);reject(Error("timeout"));},input.png?90000:15000);
    });
    const request=compat?fileRequest:pipeRequest;
    const data=await Promise.race([request(env,path,body,job),timeout]);
    if(job.done)return;
    job.stage="reply";
    return parseReply(data,job);
  }catch(e){
    killChild(job.child);throw e;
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
// Render only the selection. Zotero 11's native region renderer uses the
// original PDF, avoiding overlay canvases and low-resolution page thumbnails.
async function pdfRegion(session,number,fractions){
  const view=session.reader?._internalReader?._primaryView||session.win.wrappedJSObject?._reader?._primaryView;
  const renderer=view?._pdfRenderer;
  const app=view?._iframeWindow?.PDFViewerApplication;
  const pv=app?.pdfViewer?.getPageView(number-1);
  const vp=pv?.viewport;
  if(!renderer?.renderRegionCrops||!vp||!vp.width||!vp.height)throw Error("canvas");
  if((vp.rotation||0)!==(pv.pdfPage?.rotate||0))throw Error("rotation");
  const [l,t,r,b]=fractions;
  const a=vp.convertToPdfPoint(l*vp.width,t*vp.height);
  const z=vp.convertToPdfPoint(r*vp.width,b*vp.height);
  const rect=[Math.min(a[0],z[0]),Math.min(a[1],z[1]),Math.max(a[0],z[0]),Math.max(a[1],z[1])];
  const pixels=16*(rect[2]-rect[0])*(rect[3]-rect[1])*Math.pow(pv.pdfPage?.userUnit||1,2);
  if(!rect.every(Number.isFinite)||pixels<48||pixels>10000000)throw Error("size");
  const copy=typeof Components!=="undefined"&&Components.utils?.cloneInto;
  const args=copy?Components.utils.cloneInto([rect],session.win):[rect];
  const images=await renderer.renderRegionCrops(number-1,args);
  const png=images?.[0];
  if(typeof png!=="string"||!png.startsWith("data:image/png;base64,")||png.length>16*1024*1024)throw Error("canvas");
  return png;
}
// Estimate local paper colour with a robust, overlapping grid, then measure
// stroke contrast relative to the interpolated paper, not one global colour.
function quantile(hist,total,p){
  const target=Math.max(1,Math.ceil(total*p));
  let sum=0;
  for(let k=0;k<hist.length;k++){sum+=hist[k];if(sum>=target)return k;}
  return hist.length-1;
}
function localPaper(im,force){
  const {width:w,height:h,data:a}=im,N=w*h;
  if(w<9||h<8)return;
  const step=clamp(Math.round(Math.min(w,h)/(force?11:8)),8,32);
  const cols=Math.ceil((w-1)/step)+1,rows=Math.ceil((h-1)/step)+1;
  const grid=new Uint8Array(cols*rows*3),levels=new Uint32Array(256);
  const red=new Uint8Array(49),green=new Uint8Array(49),blue=new Uint8Array(49);
  for(let gy=0;gy<rows;gy++)for(let gx=0;gx<cols;gx++){
    const cx=Math.min(w-1,gx*step),cy=Math.min(h-1,gy*step);
    let i=0;
    for(let y=-3;y<=3;y++){
      const row=w*clamp(cy+Math.round(y*step/3),0,h-1);
      for(let x=-3;x<=3;x++){
        const k=4*(row+clamp(cx+Math.round(x*step/3),0,w-1));
        red[i]=a[k];green[i]=a[k+1];blue[i++]=a[k+2];
      }
    }
    red.sort();green.sort();blue.sort();
    const mid=(red[24]+green[24]*2+blue[24])>>2;
    const q=mid>=122?31:17,idx=(gy*cols+gx)*3;
    grid[idx]=red[q];grid[idx+1]=green[q];grid[idx+2]=blue[q];
    levels[(red[q]+green[q]*2+blue[q])>>2]++;
  }
  const total=cols*rows;
  if(!force&&quantile(levels,total,.94)-quantile(levels,total,.06)<10){
    // A flat page keeps the original antialiasing and low contrast punctuation.
    const common=quantile(levels,total,.5);
    let paper=0,n=0;
    for(let k=0;k<a.length;k+=4*Math.max(1,Math.floor(N/3000))){
      if(Math.abs((a[k]+2*a[k+1]+a[k+2])/4-common)<4)paper++;n++;
    }
    if(paper>n*.80){
      // A regular white background can still contain coloured ruling or bands.
      let faint=0;
      for(let k=0;k<a.length;k+=4*Math.max(1,Math.floor(N/3000))){
        const delta=Math.abs((a[k]+2*a[k+1]+a[k+2])/4-common);
        if(delta>14&&delta<105)faint++;
      }
      if(faint<n*.048)return;
    }
  }
  const scores=new Uint8Array(N),hist=new Uint32Array(256);
  const band=new Float32Array(cols*3);
  for(let y=0;y<h;y++){
    const gy=Math.floor(y/step),base=gy*cols*3;
    const ty=(y-gy*step)/Math.min(step,h-1-gy*step||1);
    for(let i=0;i<band.length;i++)band[i]=grid[base+i]*(1-ty)+(grid[Math.min(base+cols*3,(rows-1)*cols*3)+i])*ty;
    for(let x=0;x<w;x++){
      const gx=Math.min(cols-2,Math.floor(x/step)),j=gx*3;
      const tx=(x-gx*step)/Math.min(step,w-1-gx*step||1),p=y*w+x,k=p*4;
      const r=band[j]*(1-tx)+band[j+3]*tx,g=band[j+1]*(1-tx)+band[j+4]*tx,b=band[j+2]*(1-tx)+band[j+5]*tx;
      const dr=r-a[k],dg=g-a[k+1],db=b-a[k+2];
      const high=Math.max(dr,dg,db),low=Math.min(dr,dg,db);
      const middle=dr+dg+db-high-low;
      // A narrow single-channel colour change often comes from highlighter ink.
      const lum=(dr+2*dg+db)*.25,light=(r+2*g+b)*.25;
      let contrast=Math.abs(.52*lum+.48*middle);
      if(high>0&&low<0)contrast=Math.max(contrast,(high-low)*.38);
      if((light>155&&lum<0)||(light<100&&lum>0))contrast*=.30;
      // Highlighter boundaries have large chroma but little dark ink. Keep
      // saturated pen strokes whose two darker channels are well separated.
      if(light>148&&high-low>58&&Math.max(a[k],a[k+1],a[k+2])>202&&middle<75){
        contrast*=.20;
      }
      const range=lum>0?light:255-light;
      if(range>95)contrast*=Math.min(1.70,232/range);
      const value=Math.min(255,Math.round(contrast));
      scores[p]=value;hist[value]++;
    }
  }
  const peak=quantile(hist,N,1-Math.min(.004,Math.max(6/N,.0007)));
  const noise=quantile(hist,N,.63);
  const floor=Math.max(5,noise*2.1,peak*(force ? .15 : .095));
  if(peak<=floor+6){if(force)throw Error("blank");return;}
  // Suppress long, faint horizontal/vertical ruling. Retain strong ink crossing it.
  const detrend=(count,length,s,t)=>{
    const line=new Uint32Array(256);
    for(let i=0;i<count;i++){
      line.fill(0);
      for(let j=i*s,k=0;k<length;k++,j+=t)line[scores[j]]++;
      const q=quantile(line,length,.23);
      if(q<Math.max(6,floor*.62)||q>peak*.74)continue;
      for(let j=i*s,k=0;k<length;k++,j+=t){
        const val=scores[j];
        scores[j]=val<q+floor?0:Math.min(255,Math.round(peak*(val-q)/(peak-q)));
      }
    }
  };
  detrend(h,w,w,1);detrend(w,h,1,w);
  const boost=255/Math.max(1,peak-floor);
  for(let p=0;p<N;p++){
    const v=255-clamp(Math.round((scores[p]-floor)*boost),0,255),k=4*p;
    a[k]=a[k+1]=a[k+2]=v;a[k+3]=255;
  }
}
function readInk(c,force){
  const w=c.width,h=c.height;
  const ctx=c.getContext("2d",{willReadFrequently:true}),im=ctx.getImageData(0,0,w,h);
  localPaper(im,force);
  const a=im.data,hist=new Uint32Array(256);
  let n=0;
  for(let i=0;i<a.length;i+=4){
    const y=(a[i]*77+a[i+1]*150+a[i+2]*29)>>8;
    hist[y]++;a[i]=y;
  }
  let bg=255;
  for(let k=0;k<256;k++)if(hist[k]>hist[bg])bg=k;
  const dark=bg<128,dir=dark?1:-1;
  let contrast=0;
  for(let k=dark?255:0;k!==bg;k+=dark?-1:1){
    n+=hist[k];
    if(n>=Math.max(5,Math.floor(w*h*.00003))){contrast=Math.abs(bg-k);break;}
  }
  if(contrast<15)return null;
  const cutoff=Math.max(10,contrast*.19);
  let l=w,t=h,r=-1,b=-1,count=0;
  for(let i=0,j=0;i<a.length;i+=4,j++){
    const diff=(a[i]-bg)*dir;
    if(diff>cutoff){
      const x=j%w,y=Math.floor(j/w);
      l=Math.min(x,l);r=Math.max(x,r);t=Math.min(y,t);b=Math.max(y,b);count++;
    }
    const val=255-clamp(Math.round((diff-contrast*.055)*270/contrast),0,255);
    a[i]=a[i+1]=a[i+2]=val;a[i+3]=255;
  }
  if(count<8||r-l<2||b-t<2)return null;
  return {im,l,t,w:r-l+1,h:b-t+1};
}
function cleanInk(d,c,goal=72,force=false){
  const ink=readInk(c,force);
  if(!ink)throw Error("blank");
  c.getContext("2d").putImageData(ink.im,0,0);
  const {l,t,w,h}=ink;
  const scale=Math.min(goal>72?5:3,force?clamp(1,42/h,160/h):goal/h,1900/w,630/h);
  const out=element(d,"canvas"),margin=10;
  out.width=Math.round(w*scale)+margin*2;out.height=Math.round(h*scale)+margin*2;
  const ctx=out.getContext("2d");
  ctx.fillStyle="#fff";ctx.fillRect(0,0,out.width,out.height);
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";
  ctx.drawImage(c,l,t,w,h,margin,margin,out.width-margin*2,out.height-margin*2);
  return out.toDataURL("image/png");
}
async function analyzePNG(d,png,goal=72,force=false){
  const img=element(d,"img");img.src=png;
  try{await img.decode();}catch(_){throw Error("decode");}
  const w=img.naturalWidth,h=img.naturalHeight;
  if(!w||!h||w*h>32000000)throw Error("size");
  const k=Math.min(1,3000/w,1400/h);
  const c=element(d,"canvas");
  c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));
  const ctx=c.getContext("2d",{willReadFrequently:true});
  ctx.drawImage(img,0,0,c.width,c.height);
  const pixels=ctx.getImageData(0,0,c.width,c.height).data;
  let translucent=0,solid=0,sum=0;
  for(let k=0;k<pixels.length;k+=4){
    if(pixels[k+3]<64)translucent++;
    else if(pixels[k+3]>175){solid++;sum+=pixels[k]+pixels[k+1]+pixels[k+2];}
  }
  ctx.globalCompositeOperation="destination-over";
  ctx.fillStyle=translucent>solid&&solid&&sum>solid*3*155?"#101010":"#fff";
  ctx.fillRect(0,0,c.width,c.height);ctx.globalCompositeOperation="source-over";
  return cleanInk(d,c,goal,force);
}
async function captureFormula(session,hit,box){
  const d=session.d,b=hit.b,page=session.page(hit.page);
  const fractions=[(box.left-b.x)/b.w,(box.top-b.y)/b.h,(box.left+box.width-b.x)/b.w,(box.top+box.height-b.y)/b.h].map(v=>clamp(v,0,1));
  let timer,blank=false;
  try{
    const png=await Promise.race([pdfRegion(session,hit.page,fractions),new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error("canvas")),6500);
    })]);
    return {png,clean:await analyzePNG(d,png),kind:"PDF 高清选区"};
  }catch(e){blank=e.message==="blank";}finally{clearTimeout(timer);}
  if(!page)throw Error("canvas");
  const bounds=page.getBoundingClientRect();
  const x=bounds.left+page.clientLeft+fractions[0]*page.clientWidth;
  const y=bounds.top+page.clientTop+fractions[1]*page.clientHeight;
  const w=(fractions[2]-fractions[0])*page.clientWidth;
  const h=(fractions[3]-fractions[1])*page.clientHeight;
  const list=[];
  for(const src of page.querySelectorAll("canvas")){
    const r=src.getBoundingClientRect();
    if(!src.width||!src.height||!r.width||!r.height||r.left>x+1||r.top>y+1||r.right<x+w-1||r.bottom<y+h-1)continue;
    if(src.closest(".annotationLayer,.textLayer,.annotationEditorLayer"))continue;
    const kx=src.width/r.width,ky=src.height/r.height;
    list.push({src,r,kx,ky,rank:(src.closest(".canvasWrapper")?1000:0)+kx*ky});
  }
  for(const {src,r,kx,ky} of list.sort((a,b)=>b.rank-a.rank).slice(0,8)){
    try{
      const k=Math.min(1,2800/(w*kx),1300/(h*ky));
      const c=element(d,"canvas");
      c.width=Math.max(1,Math.round(w*kx*k));c.height=Math.max(1,Math.round(h*ky*k));
      const ctx=c.getContext("2d",{willReadFrequently:true});
      ctx.fillStyle="white";ctx.fillRect(0,0,c.width,c.height);
      ctx.drawImage(src,(x-r.left)*kx,(y-r.top)*ky,w*kx,h*ky,0,0,c.width,c.height);
      const png=c.toDataURL("image/png");
      return {png,clean:cleanInk(d,c),kind:"页面图像"};
    }catch(e){if(e.message==="blank")blank=true;}
  }
  throw Error(blank?"blank":"canvas");
}
// Fixed raster of the x+y=2 fixture in tests/ocr.py. Avoid OS font/rasterizer differences.
function testPNG(){
  return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAUoAAABgCAAAAABeAmQ9AAAFH0lEQVR42u2cf0yVVRjHP1d+pyaKIASCNZwuctqmhYq2EfljLSFmisHKMTfmpq3QBS0b1bJFNpPpHLVswpyGjkWh6aZk4pQo3TSFplwEUkpUJiYTLlw5/XG5VwMh4p573+vd8/3rfc7enXOfz32e55x73vNek0KkRyMEgaAUlIJSJCgFpaAUlCJBKSgFpUhQCkpBKShFglJQCkqRoBSUglJQigQlAH9vXRjuHzZ3Y6sRg5u86Dm4+iL3lu3q0c8zBaUTsry2957xfp6gHH5Mppbdb5Ysk1o5XG0sC8w6cf1O7WcRAGR3SFQOU3XTovZPBaBtaQXAnrSHMyrXm9IMRvnRhCobSYLLpgAckQQfnqw1JaH261EbAf5w90fw9RKUvqfuM1565A7clajUIP9YYIKg1KFRwBOCUodagcWG10pLg7nebDaPrA7obSj9oG7GV3HOe9fY0NjQ2NBaG2Jvqcm4uLQwyBVOdTVB5Gz3/0joo/Te9ndspnU1wAz1H1rH8sFv6Ars7TfP0TQHyFWu0EmgQLlb/VBarC1HFwGBV5VS6u4KG4BOZ1Gq5judvyQAsY6W0cBYlzi1BiZ3Go9SKaVUmj0s19pIjnM6KpVSSrUEApfuj0pu9r/r9cGSaM8QhrkZjOmI8hCUfwVARI9S+4g/15ATOul7PSjVC0C53TgbCdx2gU/rIFt5CkqVCpxUN8Nmtw/10w8JZc6/iljHNqJc4NJpP561GIBygMVQEnCADabSkVrnuKnAFYcVmMEC/fNoR0b3xDJ/Q7b5HqjzwKzTPoMlduRgvQ6Qt4eBjHtmEcf0B0cGY84q5TkJ3jMORkxf/j/K05DurQGSHFb3lFn6HSogqNIQkmqA7QzT3HJ6zPt1p0AY0OKwvrxQoT3JDmb77puHRz1xTABeidI92jgfuGY3bryXnKh7gDPLKH4Rz0I5D6jRP1oI3OjpNXK6tj7wppWmQfTNoP2bF3cUrTDu6dKDZQkE33bdtVLFAddsl5WmLbqr1ZVJPruUYRooKs3dYD2p/YsLxZ7hlqyEtZo7b0m6XJSOx53OeAPgOK6Yd2woP2z6WvMG37XES3vTPe+gy87jHwOVLonKFoDq/M2xukk2lqficSib38rNBKq7XJXg7emLsvT2/OdzzYcX4HEoVWbEu+MnQ+evrkrwNbd36O24af6tn+bYjfJpHoNyy487/Zlrz3DVpD3BdxcX632KdWGeX9V0xyZ6XqanoKzK3fCMbWVZCbB9idIclfWr1y/U6sWphOgTMXbDuuJ8uoesKy+Fz7cqpeqAoHalqoJ/1reurAXiO5+O79K6oqsYndLRe2m9vGs6KcZvZxyKCV75e/XEqKtKKaWigUJ1YFShxuGuA4+vCr2s1YeSgD7h8Z3xKG3Lk7G/2axVgN+TfKJzuB4fMPlUaHVhs6lvFek2HmU8QPSZXusHgKBiveOFAflav5zsfjVrnTIe5cWFIye+3eYw8x8LSr2gebw4eFVrh+b+5f+cMSjdfb4y8ejMyiCQNyScVveN8G+9lKS7DwW+WX8sCkGpQQWFpTORV6A0qCT70xSvJenWY/0Hk1cXICg16NDLyXtMyDuOzqg2IWQH7FryfLE3k3RHVLY91Ux49aZti8oCvJmkO2bwI81wNYa0In/kJWbnNB4gYNNuLyfplmknd/uYlPUxIChF8ocPglJQCkpBICgFpaAUCUpBKSgFpUhQCkpBKRKUglJQCkqRoBSUglIkKAXlQ6N/AJxKBiNL5MdxAAAAAElFTkSuQmCC";
}


// Small offline LaTeX subset for the built-in templates. Unsupported commands
// are delegated to the optional local renderer, never executed as markup.
const NS_MATH="http://www.w3.org/1998/Math/MathML";
const SYMBOLS=Object.freeze(Object.fromEntries(
  ("alpha:α beta:β gamma:γ delta:δ epsilon:ϵ varepsilon:ε zeta:ζ eta:η theta:θ vartheta:ϑ iota:ι kappa:κ lambda:λ mu:μ nu:ν xi:ξ pi:π rho:ρ sigma:σ tau:τ upsilon:υ phi:ϕ varphi:φ chi:χ psi:ψ omega:ω "+
  "Gamma:Γ Delta:Δ Theta:Θ Lambda:Λ Xi:Ξ Pi:Π Sigma:Σ Phi:Φ Psi:Ψ Omega:Ω partial:∂ nabla:∇ infty:∞ sum:∑ prod:∏ int:∫ iint:∬ iiint:∭ oint:∮ pm:± mp:∓ cdot:⋅ times:× div:÷ "+
  "le:≤ leq:≤ ge:≥ geq:≥ ne:≠ neq:≠ approx:≈ equiv:≡ sim:∼ propto:∝ in:∈ notin:∉ subset:⊂ subseteq:⊆ cap:∩ cup:∪ emptyset:∅ forall:∀ exists:∃ to:→ rightarrow:→ leftarrow:← Rightarrow:⇒ Leftrightarrow:⇔ mapsto:↦ "+
  "cdots:⋯ ldots:… dots:… vdots:⋮ ddots:⋱ angle:∠ perp:⊥ perpendicular:⊥ parallel:∥ vert:| Vert:‖ langle:⟨ rangle:⟩ lbrace:{ rbrace:} bigcap:⋂ bigcup:⋃ diagup:╱ ll:≪ gg:≫ land:∧ lor:∨ ni:∋ Downarrow:⇓ Uparrow:⇑ updownarrow:↕ cong:≅ leftrightarrow:↔ uparrow:↑ downarrow:↓ odot:⊙ supset:⊃ supseteq:⊇ neg:¬ triangle:△ therefore:∴ because:∵ ast:∗ star:⋆ circ:∘ otimes:⊗ oplus:⊕").split(" ").map(s=>s.split(":"))
));
function nativeMath(d,src,fields=null){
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
      const big=/^(∑|∏|⋂|⋃|lim|max|min)$/.test(base.textContent);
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
    if(fields&&(t==="□"||t==="◇")){
      const slot=node("mspace");fields.push(slot);return slot;
    }
    const next=()=>atom(level+1);
    if(t==="{"){const group=seq(["}"],level);need("}");return group;}
    if(["}","^","_","&","$","\\\\"].includes(t))throw Error("syntax");
    if(t[0]!=="\\")return node(/^\d/.test(t)?"mn":/^\p{L}/u.test(t)?"mi":"mo",t==="-"?"−":t);
    const cmd=t.slice(1);
    if(Object.prototype.hasOwnProperty.call(SYMBOLS,cmd)){
      const v=SYMBOLS[cmd];return node(/\p{L}/u.test(v)?"mi":"mo",v);
    }
    if(/^([dt]?frac)$/.test(cmd)){
      const f=node("mfrac",next(),next());
      if(cmd==="tfrac"){const st=node("mstyle",f);st.setAttribute("displaystyle","false");return st;}
      return f;
    }
    if(cmd==="binom"){
      const f=node("mfrac",next(),next());f.setAttribute("linethickness","0");
      return node("mrow",node("mo","("),f,node("mo",")"));
    }
    if(cmd==="overset"||cmd==="underset"){
      const annotation=next();return node(cmd==="overset"?"mover":"munder",next(),annotation);
    }
    if(cmd==="underline")return node("munder",next(),node("mo","_"));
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
    if(/^begin\{(matrix|bmatrix|pmatrix|vmatrix|cases)\}$/.test(cmd)){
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
      if(cmd==="begin{cases}")return node("mrow",node("mo","{"),table);
      const pair={b:"[]",p:"()",v:"||"}[cmd[6]];
      return pair?node("mrow",node("mo",pair[0]),table,node("mo",pair[1])):table;
    }
    if(/^[{}%$#&_|\s]$/.test(cmd))return node("mo",cmd);
    throw Error("unsupported");
  }
  try{
    const math=node("math",seq([],0));
    math.setAttribute("display","block");
    return math.textContent.trim()||fields?.length?math:null;
  }catch(_){return null;}
}

// □ marks a required value. ◇ provides an insertion point beside a structure.
const STRUCTURES=[
  ["分式","\\frac{x}{y}",[
    ["分式",["上下分式","\\frac{□}{□}"],["斜式分数","{}^{□}\\!\\!\\diagup\\!\\!{}_{□}"],["线性分式","{□}/{□}"],["小型分式","\\tfrac{□}{□}"]],
    ["常用分式",["导数","\\frac{dy}{dx}"],["差商","\\frac{\\Delta y}{\\Delta x}"],["偏导数","\\frac{\\partial y}{\\partial x}"],["偏微分算子","\\frac{\\partial}{\\partial x}"],["圆周率的一半","\\frac{\\pi}{2}"],["二阶导数","\\frac{d^2 y}{dx^2}"]]
  ]],
  ["上下标","e^x",[
    ["上下标",["上标","{□}^{□}"],["下标","{□}_{□}"],["右侧上下标","{□}_{□}^{□}"],["左侧上下标","{}_{□}^{□}{□}"]],
    ["常用上下标",["平方","{□}^{2}"],["指数","e^{□}"],["带下标的平方","x_{□}^{2}"],["逆矩阵","{□}^{-1}"]]
  ]],
  ["根式","\\sqrt[n]{x}",[
    ["根式",["平方根","\\sqrt{□}"],["任意次根","\\sqrt[□]{□}"],["立方根","\\sqrt[3]{□}"],["四次根","\\sqrt[4]{□}"]],
    ["常用根式",["两点距离","\\sqrt{x^2+y^2}"],["均方根","\\sqrt{\\frac{□}{□}}"],["判别式的根","\\sqrt{b^2-4ac}"]]
  ]],
  ["积分","\\int_{a}^{b}",[
    ["积分",["不定积分","\\int {□}\\,d{□}"],["定积分","\\int_{□}^{□}{□}\\,d{□}"],["二重积分","\\iint {□}\\,dx\\,dy"],["三重积分","\\iiint {□}\\,dV"]],
    ["环路与区域",["闭合曲线","\\oint {□}\\,d{□}"],["带区域积分","\\iint_{□}{□}\\,dS"],["从零到无穷","\\int_0^{\\infty}{□}\\,dx"],["微元","\\frac{d}{dx}{□}"]]
  ]],
  ["大型运算符","\\sum_{i=1}^{n}",[
    ["求和与连乘",["求和","\\sum {□}"],["带上下限求和","\\sum_{□}^{□}{□}"],["连乘","\\prod {□}"],["带上下限连乘","\\prod_{□}^{□}{□}"]],
    ["常用运算",["数列求和","\\sum_{i=1}^{n} x_i"],["数列连乘","\\prod_{i=1}^{n} x_i"],["交集","\\bigcap_{i=1}^{n} A_i"],["并集","\\bigcup_{i=1}^{n} A_i"]]
  ]],
  ["括号","(x)",[
    ["成对括号",["圆括号","(□)"],["方括号","[□]"],["花括号","\\{□\\}"],["尖括号","\\langle □\\rangle"]],
    ["常用括号",["绝对值","|□|"],["范数","\\Vert □\\Vert"],["二项式系数","\\binom{□}{□}"],["分段函数","\\begin{cases}□ & □ \\\\ □ & □\\end{cases}"]]
  ]],
  ["函数","\\sin θ",[
    ["三角函数",["正弦","\\sin(□)"],["余弦","\\cos(□)"],["正切","\\tan(□)"],["余切","\\cot(□)"]],
    ["反三角函数",["反正弦","\\arcsin(□)"],["反余弦","\\arccos(□)"],["反正切","\\arctan(□)"]],
    ["双曲函数",["双曲正弦","\\sinh(□)"],["双曲余弦","\\cosh(□)"],["双曲正切","\\tanh(□)"]]
  ]],
  ["标注符号","\\ddot a",[
    ["重音与向量",["点","\\dot{□}"],["双点","\\ddot{□}"],["帽子","\\hat{□}"],["波浪号","\\tilde{□}"],["向量","\\vec{□}"],["上划线","\\overline{□}"],["下划线","\\underline{□}"],["平均值","\\bar{□}"]],
    ["上下方标注",["上方文字","\\overset{□}{□}"],["下方文字","\\underset{□}{□}"]]
  ]],
  ["极限和对数","\\lim_{n\\to\\infty}",[
    ["极限",["极限","\\lim_{□}{□}"],["趋于","\\lim_{x\\to □}{□}"],["趋于无穷","\\lim_{n\\to\\infty}{□}"],["趋于零","\\lim_{x\\to 0}{□}"]],
    ["对数与最值",["对数","\\log_{□}(□)"],["自然对数","\\ln(□)"],["最大值","\\max_{□}{□}"],["最小值","\\min_{□}{□}"]]
  ]],
  ["运算符","\\overset{\\Delta}{=}",[
    ["带标注的运算符",["定义为","\\overset{\\Delta}{=}"],["上方等号","\\overset{□}{=}"],["上方箭头","\\overset{□}{\\rightarrow}"],["下方箭头","\\underset{□}{\\rightarrow}"]],
    ["常用关系",["恒等","\\equiv "],["近似","\\approx "],["推出","\\Rightarrow "],["等价","\\Leftrightarrow "],["正负","\\pm "],["乘号","\\times "],["点积","\\cdot "],["张量积","\\otimes "]]
  ]],
  ["矩阵","\\begin{bmatrix}1&0\\\\0&1\\end{bmatrix}",[
    ["空白矩阵",["行向量","\\begin{bmatrix}□ & □\\end{bmatrix}"],["列向量","\\begin{bmatrix}□ \\\\ □\\end{bmatrix}"],["二阶矩阵","\\begin{bmatrix}□ & □ \\\\ □ & □\\end{bmatrix}"],["三阶矩阵","\\begin{bmatrix}□&□&□\\\\□&□&□\\\\□&□&□\\end{bmatrix}"]],
    ["括号与行列式",["无括号矩阵","\\begin{matrix}□&□\\\\□&□\\end{matrix}"],["圆括号矩阵","\\begin{pmatrix}□&□\\\\□&□\\end{pmatrix}"],["行列式","\\begin{vmatrix}□&□\\\\□&□\\end{vmatrix}"],["单位矩阵","\\begin{bmatrix}1&0\\\\0&1\\end{bmatrix}"]]
  ]]
];
const RECIPES=[
  ["代数",["二项式展开","(1+x)^n=1+\\frac{nx}{1!}+\\frac{n(n-1)x^2}{2!}+\\cdots"],["一元二次方程求根","x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}"],["勾股定理","a^2+b^2=c^2"]],
  ["微积分与概率",["牛顿-莱布尼茨公式","\\int_a^b f(x)\\,dx=F(b)-F(a)"],["重要极限","\\lim_{x\\to 0}\\frac{\\sin x}{x}=1"],["贝叶斯公式","P(A|B)=\\frac{P(B|A)P(A)}{P(B)}"]]
];
const SYMBOL_SETS=[
  ["常用","±∞=≠∼×÷!∝<≪>≫≤≥∓≈≡∀∂∇∈∉∅∩∪∑∏∫→←⇒⇔πθΔ°·%∃∧∨⊥∥"],
  ["希腊字母","αβγδεϵζηθϑικλμνξοπρστυφϕχψωΓΔΘΛΞΠΣΥΦΨΩ"],
  ["运算与关系","±∓×÷⋅∗∘⊗⊕⊙√∞∑∏∫∬∭∮∇∂≤≥≠≡∼≈≅∝≪≫⊂⊃⊆⊇∈∉∋∅∩∪∧∨¬∀∃"],
  ["箭头和几何","←→↔↑↓↕⇐⇒⇔↦↗↘↙↖⟶⟵∠∟⊥∥△∴∵°′″…⋯⋮⋱ℝℕℤℚℂ"]
];

const RIBBON_MARKS=/[□◇]/g;
const MAPPED=new Map();
for(const [k,v] of Object.entries(SYMBOLS))if(!MAPPED.has(v))MAPPED.set(v,k);
const safeDisplay=t=>t.replace(/\\([a-zA-Z]+) ?/g,(m,k)=>Object.hasOwn(SYMBOLS,k)?SYMBOLS[k]:m);
const typesetValue=t=>t.replace(/(?<!\\)%|[^\x00-\x7F]/gu,c=>{
  if(c.endsWith("%"))return c.slice(0,-1)+"\\%";
  if(MAPPED.has(c))return "\\"+MAPPED.get(c)+" ";
  return ({"ℕ":"\\mathbb{N}","ℝ":"\\mathbb{R}","ℂ":"\\mathbb{C}","ℚ":"\\mathbb{Q}","ℤ":"\\mathbb{Z}","·":"\\cdot "})[c]||c;
});
function planSource(model,empty=""){
  let i=0;
  return model.mask.replace(RIBBON_MARKS,(k,pos)=>{
    const v=typesetValue(model.values[i++]||"");
    if(!v)return k==="□"?empty:"";
    return model.mask[pos+1]==="}"?v.replace(/(\\[a-zA-Z]+) $/,"$1"):v;
  }).trim();
}
function completePlan(model){
  let i=0;
  return Array.from(model.mask.match(RIBBON_MARKS)||[]).every(k=>model.values[i++].trim()!==""||k==="◇");
}
function modelFromSource(src){
  // Reconstruct common groups for formulas from older versions or plain text.
  if(src&&!/[□◇]/.test(src)){
    const values=[];
    const mask=src.replace(/\\(?:begin|end)\{[a-z]+\}|\{([^{}&]{1,80})\}/g,(m,v)=>{
      if(!v)return m;
      const display=safeDisplay(v);
      if(display.includes("\\")||typesetValue(display).trimEnd()!==v.trimEnd())return m;
      values.push(display);return "{□}";
    });
    if(values.length&&values.length<48)return {mask:"◇"+mask+"◇",values:["",...values,""]};
  }
  return {mask:"◇",values:[src]};
}
function ribbonEditor(d,box,edit,notify,notifyRaw,info){
  const win=d.defaultView, el=(tag,cls,label)=>element(d,tag,cls,label);
  const btn=(label,title,fn,cls="pr-button")=>button(d,label,title,fn,cls);
  const bar=el("div","pr-bar"), control=el("div","pr-controls"),syms=el("div","pr-symbols");
  const groups=el("div","pr-groups"),menu=el("div","pr-menu");
  const stage=el("div","pr-stage"), surface=el("div","pr-surface"), grid=el("div","pr-grid");
  const strip=el("div","pr-line"), views=el("div","pr-switch"), actions=el("div","pr-history");
  const help=el("span","pr-help","Tab 切换空框，Shift + Tab 返回");
  const header=box.firstElementChild;
  
  let mode="visual",model={mask:"◇",values:[""]},index=0,inputs=[],previous="",symbolPage=0;
  let picker=null,frame=0,anchors=[];
  const undo=[],redo=[];
  box.classList.add("pr-editor");
  menu.hidden=true;
  bar.setAttribute("role","group");bar.setAttribute("aria-label","公式工具");
  stage.setAttribute("role","group");stage.setAttribute("aria-label","编辑公式");
  bar.append(control,syms,groups);stage.append(surface);surface.append(grid);
  box.append(menu);
  function snapshot(){
    return {mask:model.mask,values:model.values.slice(),index,mode,source:edit.value};
  }
  function push(){
    undo.push(snapshot());if(undo.length>70)undo.shift();redo.length=0;syncButtons();
  }
  function restore(from,to){
    if(!from.length)return;
    to.push(snapshot());const old=from.pop();
    model={mask:old.mask,values:old.values};index=old.index;edit.value=old.source;
    mode=old.mode;switchDisplay();syncButtons();
    if(mode==="visual"){render();commit();focus(index);}
    else{edit.focus();notifyRaw();}
  }
  const undoBtn=btn("↶","撤销",()=>restore(undo,redo)),redoBtn=btn("↷","恢复",()=>restore(redo,undo));
  const visual=btn("可视化","可视化编辑",()=>switchTo("visual")),latex=btn("LaTeX","编辑 LaTeX 源码",()=>switchTo("latex"));
  function syncButtons(){undoBtn.disabled=!undo.length;redoBtn.disabled=!redo.length;}
  function switchDisplay(){
    visual.setAttribute("aria-pressed",String(mode==="visual"));latex.setAttribute("aria-pressed",String(mode==="latex"));
    stage.hidden=mode!=="visual";edit.hidden=mode==="visual";
    help.textContent=mode==="visual"?"Tab 切换空框，Shift + Tab 返回":"可选中源码，再点结构模板包裹选区";
  }
  function switchTo(next){
    hideMenu();
    if(mode===next)return;
    if(next==="latex"){
      if(!completePlan(model)){info("请填完虚线框再切换，或用撤销移除模板。");focus(firstBlank());return;}
      previous=edit.value;mode=next;switchDisplay();edit.focus();edit.setSelectionRange(edit.value.length,edit.value.length);
    }else{
      if(edit.value!==previous||planSource(model)!==edit.value.trim())model=modelFromSource(edit.value);
      index=0;mode=next;switchDisplay();
      if(!render()){model={mask:"◇",values:[edit.value]};render();}
      focus(firstBlank());
    }
  }
  function firstBlank(){
    const k=(model.mask.match(RIBBON_MARKS)||[]).findIndex((mark,i)=>mark==="□"&&!model.values[i].trim());
    return k>=0?k:Math.max(0,model.values.length-1);
  }
  function commit(){
    edit.value=planSource(model);
    if(!completePlan(model)){
      notify(false);info("在虚线框内填写内容，按 Tab 到下一处。");return;
    }
    notify(true);
  }
  function focus(k,all=false){
    const field=inputs[k];if(!field)return;
    index=k;field.focus({preventScroll:true});
    if(all)field.select();else field.setSelectionRange(field.value.length,field.value.length);
    const outer=stage.getBoundingClientRect(),r=field.getBoundingClientRect();
    if(r.right>outer.right-9)stage.scrollLeft+=r.right-outer.right+15;
    if(r.left<outer.left+9)stage.scrollLeft-=outer.left-r.left+15;
    if(r.bottom>outer.bottom-9)stage.scrollTop+=r.bottom-outer.bottom+15;
    if(r.top<outer.top+9)stage.scrollTop-=outer.top-r.top+15;
  }
  function resize(){
    if(mode!=="visual"||!box.isConnected)return;
    const root=surface.getBoundingClientRect();
    for(let i=0;i<anchors.length;i++){
      const mark=anchors[i],field=inputs[i];if(!field||!mark)continue;
      const r=mark.getBoundingClientRect();
      const size=parseFloat(win.getComputedStyle(mark).fontSize)||27;
      field.style.fontSize=clamp(size*.90,15,29)+"px";
      styleBox(field,{left:r.left-root.left+1,top:r.top-root.top+1,width:Math.max(9,r.width-2),height:Math.max(18,r.height-2)});
    }
  }
  function layout(){
    if(frame)win.cancelAnimationFrame(frame);
    resize();frame=win.requestAnimationFrame(()=>{frame=0;resize();});
  }
  const ruler=el("span","pr-ruler");box.append(ruler);
  function fit(i){
    const field=inputs[i],mark=anchors[i];
    if(!field||!mark)return;
    const empty=!field.value;
    const optional=field.classList.contains("pr-extra")&&model.mask!=="◇";
    const quiet=empty&&optional&&d.activeElement!==field;
    const em=parseFloat(win.getComputedStyle(mark).fontSize)||26;
    ruler.textContent=field.value||"";
    field.classList.toggle("pr-blank",empty);
    const w=empty&&model.mask==="◇"?Math.min(350,Math.max(164,box.clientWidth-90)):quiet?14:Math.max(optional?30:36,ruler.offsetWidth*clamp(em*.90,15,29)/28+22);
    mark.setAttribute("width",Math.ceil(w)+"px");
    mark.setAttribute("height",Math.round(Math.max(20,em*.97))+"px");
    mark.setAttribute("depth",Math.round(Math.max(10,em*.43))+"px");
    field.classList.toggle("pr-quiet",quiet);
  }
  function tab(e,i){
    if(e.key!=="Tab"&&e.key!=="ArrowRight"&&e.key!=="ArrowLeft")return;
    const field=inputs[i],isTab=e.key==="Tab";
    if(!isTab&&(e.ctrlKey||e.metaKey||e.shiftKey||field.selectionStart!==field.selectionEnd||
      (e.key==="ArrowRight"?field.selectionEnd!==field.value.length:field.selectionStart!==0)))return;
    const step=isTab?(e.shiftKey?-1:1):e.key==="ArrowLeft"?-1:1;
    let target=i+step;
    if(isTab)while(target>0&&target<inputs.length-1&&inputs[target].classList.contains("pr-extra")&&!inputs[target].value)target+=step;
    if(target<0||target>=inputs.length)return;
    stop(e);focus(target,isTab);
    if(!isTab&&step===1)inputs[target].setSelectionRange(0,0);
  }
  function render(){
    const track=[],math=nativeMath(d,model.mask,track);
    if(!math||track.length!==model.values.length)return false;
    const kinds=model.mask.match(RIBBON_MARKS)||[];
    for(const input of inputs)input.remove();
    inputs=[];anchors=track;
    grid.replaceChildren(math);
    surface.classList.toggle("pr-single",model.mask==="◇");
    for(let i=0;i<model.values.length;i++){
      const field=el("input","pr-cell"+(kinds[i]==="◇"?" pr-extra":""));
      field.type="text";field.spellcheck=false;field.autocomplete="off";
      field.setAttribute("aria-label",model.mask==="◇"?"输入公式":"公式输入框 "+(i+1));
      field.value=model.values[i];field.maxLength=4096;
      field.addEventListener("keydown",e=>tab(e,i));
      field.addEventListener("focus",()=>{index=i;fit(i);layout();});
      field.addEventListener("blur",()=>{if(inputs[i]===field){fit(i);layout();}});
      field.addEventListener("input",e=>{
        if(e.isComposing)return;
        const old=model.values[i],v=field.value;
        if(v===old)return;
        if(edit.value.length+typesetValue(v).length-typesetValue(old).length>4096){field.value=old;info("公式太长，请分成多条。");return;}
        push();model.values[i]=v;fit(i);layout();commit();
      });
      field.addEventListener("compositionend",()=>field.dispatchEvent(new win.Event("input")));
      inputs.push(field);surface.append(field);fit(i);
    }
    if(model.mask==="◇"){
      inputs[0].placeholder="在这里键入公式，或选择上方结构";

    }
    layout();return true;
  }

  function insert(tex,structure=false){
    hideMenu();
    const target=mode==="visual"?inputs[index]:edit;
    if(!target)return;
    const a=target.selectionStart??target.value.length,b=target.selectionEnd??a;
    const left=target.value.slice(0,a),selected=target.value.slice(a,b),right=target.value.slice(b);
    if(edit.value.length+tex.length+8>4096){info("公式太长，请分成多条。");return;}
    if(tex==="√"&&!structure){tex="\\sqrt{□}";structure=true;}
    if(mode==="latex"){
      if(!structure)tex=typesetValue(tex);
      push();
      let n=0;
      const piece=tex.replace(/□/g,()=>{n++;return n===1&&selected?selected:String.fromCharCode(96+n);});
      target.setRangeText(piece,a,b,"end");edit.focus();
      const start=tex.indexOf("□");
      if(start>=0&&!selected)edit.setSelectionRange(a+start,a+start+1);
      notifyRaw();return;
    }
    if(!structure){
      push();
      const val=tex;
      target.setRangeText(val,a,b,"end");model.values[index]=target.value;target.focus();
      fit(index);layout();commit();return;
    }
    const all=Array.from(model.mask.matchAll(/[□◇]/g));
    const split=all[index].index;
    let part=tex,values=(part.match(/□/g)||[]).map(()=>"");
    if(!values.length){
      const derived=modelFromSource(tex);
      if(derived.mask!=="◇"){
        part=derived.mask.slice(1,-1);values=derived.values.slice(1,-1);
      }
    }
    if(model.values.length+values.length+1>88){info("这个结构过于复杂，请切换到 LaTeX 模式。");return;}
    if(selected&&values.length&&tex.includes("□"))values[0]=selected;
    const next={
      mask:model.mask.slice(0,split)+"◇"+part+"◇"+model.mask.slice(split+1),
      values:[...model.values.slice(0,index),left,...values,right,...model.values.slice(index+1)]
    };
    if(planSource(next).length>4096){info("公式太长，请分成多条。");return;}
    if(!nativeMath(d,next.mask,[])){info("无法嵌入此结构，请换一个位置。");return;}
    push();const k=index;
    model=next;render();commit();
    const open=values.findIndex(v=>!v);
    focus(k+1+(open<0?values.length:open));
  }
  function hideMenu(){
    if(picker)picker.setAttribute("aria-expanded","false");
    picker=null;menu.hidden=true;
  }
  function positionMenu(){
    if(!picker||menu.hidden)return;
    const r=picker.getBoundingClientRect(),edge=win.innerWidth-10;
    const below=win.innerHeight-r.bottom-16,above=r.top-14;
    const down=below>=220||below>=above;
    menu.style.maxHeight=Math.max(112,down?below:above)+"px";
    const width=menu.offsetWidth,h=menu.offsetHeight;
    const top=down?r.bottom+5:r.top-h-5;
    // Open away from the active expression when there is room beside it.
    const left=r.left+r.width/2<win.innerWidth/2?r.right-width:r.left;
    menu.style.left=clamp(left,8,edge-width)+"px";
    menu.style.top=clamp(top,8,win.innerHeight-h-8)+"px";
  }
  function show(anchor,sections,format){
    if(picker===anchor){hideMenu();return;}
    hideMenu();picker=anchor;anchor.setAttribute("aria-expanded","true");
    menu.className="pr-menu "+format;
    menu.replaceChildren();
    for(const [heading,...entries] of sections){
      const title=el("div","pr-heading",heading),set=el("div","pr-cards");
      menu.append(title,set);
      for(const [label,code] of entries){
        const cell=btn("",label,()=>insert(code,format!=="pr-all"),"pr-tile");
        cell.dataset.tex=code;
        const slots=[],visualMath=nativeMath(d,code,slots);
        if(visualMath){
          for(const slot of slots){
            slot.classList.add("pr-dotted");
            slot.setAttribute("width",".68em");
            slot.setAttribute("height",".61em");
            slot.setAttribute("depth",".14em");
          }
          cell.append(visualMath);
        }else cell.textContent=code;
        if(format==="pr-recipes")cell.append(el("span","",label));
        set.append(cell);
      }
    }
    menu.hidden=false;menu.scrollTop=0;
    for(const m of menu.querySelectorAll("math")){
      const r=m.getBoundingClientRect(),parent=m.parentElement;
      const ratio=Math.min(1,(parent.clientWidth-9)/Math.max(1,r.width),(parent.clientHeight-9)/Math.max(1,r.height));
      if(ratio<1)m.style.fontSize=(parseFloat(win.getComputedStyle(m).fontSize)*ratio)+"px";
    }
    positionMenu();
  }
  stage.addEventListener("click",e=>{
    if(e.target!==stage||!inputs.length)return;
    const b=surface.getBoundingClientRect();
    focus(e.clientX<b.left+b.width/2?0:inputs.length-1);
  });
  const recipe=btn("","常用公式",()=>show(recipe,RECIPES,"pr-recipes"),"pr-group");
  recipe.append(el("span","pr-pi","π"),el("span","pr-label","常用公式"));
  recipe.setAttribute("aria-expanded","false");control.append(recipe);
  const symtable=el("div","pr-table"), arrows=el("div","pr-arrows");
  const sets=SYMBOL_SETS.map(([name,glyphs])=>[name,...Array.from(glyphs,c=>[c,c])]);
  const deck=[];
  for(const [name,...pairs] of sets)for(let j=0;j<pairs.length;j+=16)deck.push([name,pairs.slice(j,j+16)]);
  function page(delta){
    symbolPage=(symbolPage+delta+deck.length)%deck.length;
    symtable.replaceChildren();const [title,pairs]=deck[symbolPage];
    for(const [glyph] of pairs)symtable.append(btn(glyph,glyph,()=>insert(glyph),"pr-symbol"));
    arrows.title=title+"  "+(symbolPage+1)+" / "+deck.length;
  }
  const all=btn("⌄","展开全部符号",()=>show(all,sets,"pr-all"),"pr-nav");
  arrows.append(btn("⌃","上一组符号",()=>page(-1),"pr-nav"),btn("⌄","下一组符号",()=>page(1),"pr-nav"),all);
  all.textContent="⋯";syms.append(symtable,arrows);page(0);
  for(const [title,formula,sections] of STRUCTURES){
    const group=btn("",title,()=>show(group,sections,"pr-structures"),"pr-group");
    const thumb=el("span","pr-thumb");
    thumb.append(nativeMath(d,formula)||el("span","",formula));
    group.append(thumb,el("span","pr-label",title));group.setAttribute("aria-expanded","false");
    group.dataset.group=title;groups.append(group);
  }
  const clear=btn("清空","清空当前公式，支持撤销",()=>{
    hideMenu();push();model={mask:"◇",values:[""]};index=0;edit.value="";
    if(mode==="visual"){render();commit();focus(0);}else{notifyRaw();edit.focus();}
  });
  views.append(visual,latex);actions.append(undoBtn,redoBtn,clear);
  strip.append(views,help,actions);
  bar.addEventListener("mousedown",e=>{if(e.target.closest("button"))e.preventDefault();});
  menu.addEventListener("mousedown",e=>e.preventDefault());
  box.parentElement.addEventListener("pointerdown",e=>{
    if(!menu.hidden&&!menu.contains(e.target)&&!bar.contains(e.target))hideMenu();
  },true);
  box.parentElement.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&!menu.hidden){stop(e);hideMenu();return;}
    if((e.ctrlKey||e.metaKey)&&!e.altKey){
      const k=e.key.toLowerCase();
      if(k==="z"||k==="y"){
        stop(e);hideMenu();
        if(k==="y"||e.shiftKey)restore(redo,undo);else restore(undo,redo);
      }
    }
    if(e.key==="ArrowDown"&&picker&&e.target===picker){stop(e);menu.querySelector("button")?.focus();}
  },true);
  groups.addEventListener("scroll",hideMenu);
  box.addEventListener("scroll",hideMenu);
  const observer=new win.ResizeObserver(()=>{resize();positionMenu();});
  observer.observe(surface);observer.observe(box);
  edit.addEventListener("beforeinput",()=>{if(mode==="latex")push();});
  edit.addEventListener("input",()=>{if(mode==="visual"){mode="latex";switchDisplay();}notifyRaw();});
  function open(src,stored,sourceView=false){
    model=modelFromSource(src);
    if(stored&&typeof stored.mask==="string"&&stored.mask.length<8192&&Array.isArray(stored.values)&&
      stored.values.length<=88&&stored.values.every(v=>typeof v==="string"&&v.length<=4096)&&
      (stored.mask.match(RIBBON_MARKS)||[]).length===stored.values.length&&planSource(stored)===src){
      model={mask:stored.mask,values:stored.values.slice()};
    }
    undo.length=redo.length=0;previous=src;index=0;edit.value=src;
    mode=(sourceView||(!stored&&model.mask==="◇"&&src.includes("\\")))?"latex":"visual";
    switchDisplay();syncButtons();
    if(mode==="visual"){
      if(!render()){model={mask:"◇",values:[src]};render();}
      focus(firstBlank());
    }else{edit.focus();edit.setSelectionRange(src.length,src.length);}
  }
  return {bar,strip,stage,open,
    snapshot:()=>mode==="visual"&&completePlan(model)&&planSource(model)===edit.value.trim()?{mask:model.mask,values:model.values.slice()}:null,
    ready:()=>mode==="latex"||completePlan(model),
    close:()=>{observer.disconnect();if(frame)win.cancelAnimationFrame(frame);}
  };
}

// Typography and freehand notes are editable overlay objects, not screenshots.
const FACES={
  normal:'"Segoe UI","Microsoft YaHei",sans-serif',
  hand:'"Ink Free","Segoe Print","Comic Sans MS","Kaiti SC","KaiTi","STKaiti","DFKai-SB",cursive',
  brush:'"Segoe Script","Bradley Hand ITC","STXingkai","KaiTi","STKaiti","Kaiti SC",cursive'
};
const INKS=["#192737","#154fa4","#a52a38","#087062","#7240a0"];
const isNote=n=>!!(n?.mathml||n?.note||n?.strokes);
const noteName=n=>n.strokes?"手写":n.note?"文字":n.latex?"公式":"贴图";
function validInk(strokes){
  if(!Array.isArray(strokes)||!strokes.length||strokes.length>600)return false;
  let points=0;
  return strokes.every(s=>s&&INKS.includes(s.color)&&[2,4,7].includes(s.width)&&
    Array.isArray(s.xy)&&s.xy.length>=2&&!(s.xy.length%2)&&(points+=s.xy.length)<=60000&&
    s.xy.every((v,i)=>Number.isFinite(v)&&v>=0&&v<=(i%2?320:800)));
}
function penStyle(node,s){
  const face=Object.hasOwn(FACES,s.face)?s.face:"normal";
  node.dataset.pen=face;
  node.style.setProperty("--pp-face",FACES[face]);
  node.style.setProperty("--pp-color",INKS.includes(s.color)?s.color:INKS[0]);
}
function penBar(d,value,change,onlyInk=false){
  const el=element(d,"div","pp-row pp-penbar");
  const sync=()=>{
    for(const b of el.querySelectorAll("button")){
      const selected=b.dataset.face?b.dataset.face===value.face:b.dataset.color===value.color;
      b.setAttribute("aria-pressed",String(selected));
    }
  };
  if(!onlyInk){
    el.append(element(d,"span","pp-inklabel","字体"));
    for(const [id,label] of [["normal","标准"],["hand","手写体"],["brush","行楷"]]){
      const b=button(d,label,label,()=>{value.face=id;sync();change();});
      b.dataset.face=id;el.append(b);
    }
  }
  el.append(element(d,"span","pp-inklabel","墨色"));
  INKS.forEach((color,i)=>{
    const b=button(d,"",["墨黑","蓝色","朱红","松绿","紫色"][i],()=>{value.color=color;sync();change();},"pp-swatch");
    b.dataset.color=color;b.style.setProperty("--swatch",color);el.append(b);
  });
  sync();return el;
}
function svgTag(d,tag,attrs){
  const el=d.createElementNS("http://www.w3.org/2000/svg",tag);
  for(const [key,v] of Object.entries(attrs))el.setAttribute(key,String(v));
  return el;
}
function inkPath(xy){
  let path="M"+xy[0]+" "+xy[1];
  for(let i=2;i<xy.length-2;i+=2)path+=" Q"+xy[i]+" "+xy[i+1]+" "+(xy[i]+xy[i+2])/2+" "+(xy[i+1]+xy[i+3])/2;
  return path+" L"+(xy.length===2?xy[0]+.1:xy[xy.length-2])+" "+xy[xy.length-1];
}
function inkTrace(d,s){
  return svgTag(d,"path",{d:inkPath(s.xy),stroke:s.color,"stroke-width":s.width,fill:"none","stroke-linecap":"round","stroke-linejoin":"round"});
}
function inkBounds(strokes){
  let l=800,r=0,t=320,b=0;
  for(const {xy} of strokes)for(let i=0;i<xy.length;i+=2){
    l=Math.min(l,xy[i]);r=Math.max(r,xy[i]);t=Math.min(t,xy[i+1]);b=Math.max(b,xy[i+1]);
  }
  return [l-8,t-8,r-l+16,b-t+16];
}
function noteContent(d,n){
  if(n.strokes){
    const rect=inkBounds(n.strokes);
    const svg=svgTag(d,"svg",{viewBox:rect.join(" "),width:rect[2],height:rect[3]});
    for(const s of n.strokes)svg.append(inkTrace(d,s));
    return svg;
  }
  if(n.note)return element(d,"div","pp-script",n.note);
  return asMath(d,n.mathml)||nativeMath(d,n.latex)||element(d,"span","",n.latex);
}
function renderNote(target,n){
  target.classList.add("pp-eq");
  if(n.note||n.strokes||n.face&&n.face!=="normal")target.classList.add("pp-hand");
  penStyle(target,n);fitMath(target,noteContent(target.ownerDocument,n));
}
function checkCrop(c,w=4096,h=4096){
  return Array.isArray(c)&&c.length===4&&c.every(Number.isSafeInteger)&&c[0]>=0&&c[1]>=0&&
    c[2]>0&&c[3]>0&&c[0]+c[2]<=w&&c[1]+c[3]<=h;
}
async function originalImage(d,b,pin){
  const bytes=await IOUtils.read(imagePath(b,pin.id));
  if(!bytes?.length||bytes.length>LIMIT)throw Error("size");
  const image=element(d,"img");image.src=pngURL(bytes);image.draggable=false;
  await image.decode();return image;
}
function croppedPNG(d,image,rect){
  if(!rect)return image.src;
  if(!checkCrop(rect,image.naturalWidth,image.naturalHeight))throw Error("crop");
  const [x,y,w,h]=rect,c=element(d,"canvas");c.width=w;c.height=h;
  c.getContext("2d").drawImage(image,x,y,w,h,0,0,w,h);
  return c.toDataURL("image/png");
}
function cropControl(d,box,image,initial,onSave,onExit){
  box.classList.add("pp-cropper");
  const W=image.naturalWidth,H=image.naturalHeight;
  const frame=element(d,"div","pp-cropstage"),surface=element(d,"div","pp-trim"),rect=element(d,"div","pp-box");
  const stats=element(d,"span","pp-stats");
  const controls=element(d,"div","pp-row pp-writefoot"),row=element(d,"div","pp-row");
  const original=[0,0,W,H];
  let area=checkCrop(initial,W,H)?initial.slice():original.slice(),drag=null;
  surface.tabIndex=0;surface.setAttribute("aria-label","裁剪选区，可用方向键微调");
  surface.style.width="min(100%,"+(W/H*56)+"vh)";
  surface.style.aspectRatio=W+" / "+H;
  surface.append(image,rect);frame.append(surface);
  for(const side of ["nw","n","ne","e","se","s","sw","w"]){
    const anchor=element(d,"span","pp-anchor");anchor.dataset.handle=side;
    anchor.style.left=side.includes("w")?"0":side.includes("e")?"100%":"50%";
    anchor.style.top=side.includes("n")?"0":side.includes("s")?"100%":"50%";
    anchor.style.cursor=side+"-resize";rect.append(anchor);
  }
  function draw(){
    const [x,y,w,h]=area;
    Object.assign(rect.style,{left:100*x/W+"%",top:100*y/H+"%",width:100*w/W+"%",height:100*h/H+"%"});
    stats.textContent=w+" × "+h+" px　/　原图 "+W+" × "+H;
  }
  function point(e){
    const r=surface.getBoundingClientRect();
    return [clamp(Math.round((e.clientX-r.left)*W/r.width),0,W),clamp(Math.round((e.clientY-r.top)*H/r.height),0,H)];
  }
  surface.addEventListener("pointerdown",e=>{
    if(drag||e.button!==0)return;stop(e);surface.focus({preventScroll:true});
    const [x,y]=point(e);
    drag={x,y,base:area.slice(),id:e.pointerId,dir:e.target.dataset.handle||(e.target===rect&&!e.shiftKey&&(area[2]<W||area[3]<H)?"move":"new")};
    surface.setPointerCapture(e.pointerId);
  });
  function update(e){
    if(!drag||drag.id!==e.pointerId)return;
    const {base:[x,y,w,h],dir}=drag,[px,py]=point(e),dx=px-drag.x,dy=py-drag.y;
    if(dir==="move")area=[clamp(x+dx,0,W-w),clamp(y+dy,0,H-h),w,h];
    else if(dir==="new"){
      if(dx&&dy)area=[Math.min(px,drag.x),Math.min(py,drag.y),Math.abs(dx),Math.abs(dy)];
    }else{
      const l=dir.includes("w")?clamp(x+dx,0,x+w-1):x;
      const r=dir.includes("e")?clamp(x+w+dx,x+1,W):x+w;
      const t=dir.includes("n")?clamp(y+dy,0,y+h-1):y;
      const b=dir.includes("s")?clamp(y+h+dy,y+1,H):y+h;
      area=[l,t,r-l,b-t];
    }
    draw();
  }
  surface.addEventListener("pointermove",update);
  for(const key of ["pointerup","pointercancel","lostpointercapture"])surface.addEventListener(key,e=>{
    if(!drag||drag.id!==e.pointerId)return;
    if(key==="pointerup")update(e);else area=drag.base;
    drag=null;draw();
  });
  surface.addEventListener("keydown",e=>{
    const delta={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];
    if(!Array.isArray(delta)||drag)return;
    stop(e);const step=e.shiftKey?10:1;
    area[0]=clamp(area[0]+step*delta[0],0,W-area[2]);area[1]=clamp(area[1]+step*delta[1],0,H-area[3]);draw();
  });
  const reset=button(d,"恢复原图","重置为完整图像，点击应用保存",()=>{area=original.slice();draw();});
  const saveCrop=button(d,"应用裁剪","保存可恢复的裁剪框",()=>{
    if(!drag&&checkCrop(area,W,H))onSave(area.slice());
  },"pp-btn pp-hot");
  row.append(reset,button(d,"取消","放弃更改",onExit),saveCrop);
  controls.append(stats,row);
  box.append(frame,element(d,"div","pp-hint","拖动边角调整范围，拖动框内移动。按住 Shift 拖动可重新框选。原图会保留在本机。"),controls);
  draw();surface.focus({preventScroll:true});
}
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
    if(job){job.done=true;killChild(job.child);this.formulaJob=null;}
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
  refreshNote(pin){
    for(const view of this.b.views){
      view.cards.get(pin.id)?.remove();view.cards.delete(pin.id);
    }
  }
  async putNote(data,pin){
    if(!pin){await this.prepare(data);return;}
    if(!this.b.data.pins.includes(pin))return;
    const width=pin.w/pin.aspect*data.aspect;
    Object.assign(pin,data,{w:Math.min(.95,Math.max(.04,width))});
    this.refreshNote(pin);this.cancel();await save(this.b);
    if(!this.b.dirty)this.say("已保存"+noteName(pin));
  }
  writeNote(pin=null){
    const d=this.d,box=this.dialogue(pin?"编辑文字":"插入手写文字");
    box.classList.add("pp-writing");
    const ink={face:pin?.face||"hand",color:pin?.color||INKS[1]};
    const input=element(d,"textarea","pp-input");
    input.value=pin?.note||"";input.maxLength=3000;input.placeholder="输入中文、英文或数字，按 Enter 换行…";
    input.setAttribute("aria-label","输入文字");
    const preview=element(d,"div","pp-writeview"),content=element(d,"div","pp-script");
    preview.append(content);
    const footer=element(d,"div","pp-row pp-writefoot"),hint=element(d,"span");
    const put=button(d,pin?"保存修改":"插入到页面","放置文字",()=>{
      if(!input.value.trim())return;
      const width=content.offsetWidth+8,height=content.offsetHeight+6;
      this.putNote({note:input.value,aspect:width/height,initialWidth:width,...ink},pin);
    },"pp-btn pp-hot");
    const draw=()=>{
      const blank=!input.value.trim();
      put.disabled=blank;content.textContent=blank?"手写笔记  ·  Notes  123":input.value;
      penStyle(content,ink);hint.textContent="字体取自本机  ·  双击可重编  ·  "+input.value.length+" / 3000";
    };
    footer.append(hint,put);
    box.append(penBar(d,ink,draw),input,preview,footer);draw();
    input.addEventListener("input",draw);input.focus();
  }
  penPad(pin=null){
    const d=this.d,box=this.dialogue(pin?"编辑笔迹":"手写板");
    box.classList.add("pp-writing");
    const tools=element(d,"div","pp-row pp-drawtools"),ink={color:pin?.strokes?.at(-1)?.color||INKS[1]};
    const pad=svgTag(d,"svg",{viewBox:"0 0 800 320",class:"pp-pad","aria-label":"手写公式或文字"});
    const foot=element(d,"div","pp-row pp-writefoot"),tip=element(d,"span");
    const history=[],future=[];
    let strokes=pin?.strokes?.slice()||[],width=4,active=null,erasing=false;
    const erase=button(d,"擦除","点触笔画整笔擦除",()=>{erasing=!erasing;draw();});
    const back=button(d,"撤销","撤销上一步",()=>restore(history,future));
    const redo=button(d,"恢复","恢复上一步",()=>restore(future,history));
    const clear=button(d,"清空","清空手写板",()=>{if(strokes.length){remember();strokes=[];draw();}});
    const done=button(d,pin?"保存修改":"插入到页面","插入原始笔迹",()=>{
      if(!validInk(strokes)||active)return;
      const rect=inkBounds(strokes);
      this.putNote({strokes:strokes.slice(),initialWidth:Math.max(60,rect[2]*.66),aspect:rect[2]/rect[3]},pin);
    },"pp-btn pp-hot");
    function draw(){
      pad.replaceChildren(...strokes.map(s=>inkTrace(d,s)));
      erase.setAttribute("aria-pressed",String(erasing));
      for(const b of tools.querySelectorAll("[data-width]"))b.setAttribute("aria-pressed",String(!erasing&&+b.dataset.width===width));
      done.disabled=!strokes.length;back.disabled=!history.length;redo.disabled=!future.length;
      tip.textContent=erasing?"点一笔即可擦除，点笔宽继续写":"用鼠标或触控笔书写，自动去除四周空白。保留笔迹，可双击修改。";
    }
    function remember(){history.push(strokes);if(history.length>70)history.shift();future.length=0;}
    function restore(src,dest){if(!src.length||active)return;dest.push(strokes);strokes=src.pop();draw();}
    tools.append(penBar(d,ink,()=>{erasing=false;draw();},true));
    for(const [v,name] of [[2,"细"],[4,"中"],[7,"粗"]]){
      const b=button(d,name,name+"笔",()=>{width=v;erasing=false;draw();});b.dataset.width=String(v);tools.append(b);
    }
    tools.append(erase,back,redo,clear);
    function point(e){
      const r=pad.getBoundingClientRect();
      return [Math.round(clamp(800*(e.clientX-r.left)/r.width,0,800)*2)/2,
        Math.round(clamp(320*(e.clientY-r.top)/r.height,0,320)*2)/2];
    }
    function touches(s,x,y){
      for(let i=0;i<s.xy.length;i+=2){
        const a=s.xy[i],b=s.xy[i+1],dx=(s.xy[i+2]??a)-a,dy=(s.xy[i+3]??b)-b;
        const p=clamp(((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy||1),0,1);
        if(Math.hypot(x-a-p*dx,y-b-p*dy)<9+s.width/2)return true;
      }
      return false;
    }
    pad.addEventListener("pointerdown",e=>{
      if(active||e.button!==0)return;
      stop(e);const [x,y]=point(e);
      if(erasing){
        const idx=strokes.findLastIndex(s=>touches(s,x,y));
        if(idx>=0){remember();strokes=strokes.filter((_,i)=>i!==idx);draw();}
        return;
      }
      const limit=60000-strokes.reduce((sum,s)=>sum+s.xy.length,0);
      if(strokes.length>=600||limit<4){tip.textContent="本页笔迹已满，请先插入后另写一条。";return;}
      const s={color:ink.color,width,xy:[x,y]},trace=inkTrace(d,s);pad.append(trace);
      active={s,trace,id:e.pointerId,limit};pad.setPointerCapture(e.pointerId);
    });
    const move=e=>{
      if(!active||active.id!==e.pointerId)return;
      const a=active.s.xy,[x,y]=point(e);
      if(a.length>=active.limit||Math.hypot(x-a.at(-2),y-a.at(-1))<1.2)return;
      a.push(x,y);active.trace.setAttribute("d",inkPath(a));
    };
    pad.addEventListener("pointermove",move);
    for(const name of ["pointerup","pointercancel","lostpointercapture"])pad.addEventListener(name,e=>{
      if(!active||active.id!==e.pointerId)return;
      if(e.type==="pointerup"){move(e);remember();strokes=[...strokes,active.s];}
      active=null;draw();
    });
    foot.append(tip,done);box.append(tools,pad,foot);draw();
  }
  toggleOCR(){
    const enabled=compatMode();
    if(!enabled&&!Services.prompt.confirm(Zotero.getMainWindow(),"PaperPin · 本机兼容模式",
      "切换到 Windows 本机兼容模式？\n\n识别与扩展排版时，会在所选组件的 cache 文件夹短暂写入截图或公式及结果，完成后删除。异常关闭可能残留临时文件。请使用非同步目录。\n\n可在「公式 → 识别自检」切回默认的内存模式。"))return false;
    this.stopOCR();Services.prefs.setBoolPref(COMPAT_PREF,!enabled);return true;
  }
  checkOCR(){
    if(!enginePath()){this.setupFormula(()=>this.checkOCR());return;}
    const d=this.d,box=this.dialogue("识别自检");
    const path=enginePath(),sample=testPNG(d);
    const image=element(d,"img","pp-snippet");image.src=sample;image.alt="自检样图 x + y = 2";
    const desc=element(d,"div","","只用上方样图检查本地组件，不读取论文。");
    const status=element(d,"div","pp-status");status.setAttribute("role","status");
    const actions=element(d,"div","pp-row");
    const mode=button(d,"","切换进程通信方式",()=>{if(this.toggleOCR())run();});
    const run=async()=>{
      this.stopOCR();const job=this.formulaJob={done:false};
      const channel=compatMode()?"兼容模式":"内存模式";
      mode.textContent=compatMode()?"切回内存模式":"改用兼容模式";
      status.textContent=channel+" · 正在检查组件与排版…";
      try{
        const res=await runFormula(path,{latex:"x+y=2"},job);
        if(job.done||!box.isConnected)return;
        if(!res?.mathml?.includes("<math"))throw Error("reply");
        status.textContent=channel+" · 本机通信正常，正在识别测试图…";
        const reply=await runFormula(path,{png:sample.split(",")[1]},job);
        if(job.done||!box.isConnected)return;
        const text=reply.latex.replace(/[\s{}]/g,"");
        status.textContent=channel+(text==="x+y=2"?" · 自检通过，已识别 x+y=2。若框选仍不准，请检查截图预览或尝试原图。":" · 组件已运行，但样图结果不符。识别结果为 "+reply.latex.slice(0,64));
      }catch(e){
        if(job.done||!box.isConnected)return;
        status.textContent=channel+" · "+issueText(e,job);
      }
    };
    actions.append(button(d,"重新自检","用内置样图重新测试",()=>run()),mode,
      button(d,"组件设置","设置组件目录",()=>this.setupFormula(()=>this.checkOCR())),
      button(d,"框选公式","在论文中框选",()=>this.startFormula(),"pp-btn pp-hot"));
    box.append(image,desc,status,actions);run();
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
      if(path!==enginePath())Services.prefs.setBoolPref(COMPAT_PREF,false);
      Services.prefs.setStringPref(ENGINE_PREF,path);
      this.cancel();if(next)next();else this.say("已连接本地识别组件");
    },"pp-btn pp-hot");
    actions.append(button(d,"下载组件","打开 GitHub 发布页",()=>Zotero.launchURL(FX_RELEASE)),
      button(d,"断开","清除本机目录设置",()=>{
        Services.prefs.setBoolPref(COMPAT_PREF,false);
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
    v.addEventListener("pointerup",async e=>{
      const box=update(e);if(!box)return;
      const hit=start;start=null;
      if(box.width<10||box.height<7||hit.scroll!==this.sc.scrollTop||hit.left!==this.sc.scrollLeft){
        rect.hidden=true;this.say("选区太小或页面移动了，请重新框选");return;
      }
      v.style.pointerEvents="none";this.say("正在提取 PDF 选区…",true);
      try{
        const capture=await captureFormula(this,hit,box);
        if(this.dead||this.veil!==v)return;
        this.formulaResult(capture.png,null,{page:hit.page,box,b:hit.b,clean:capture.clean,kind:capture.kind});
      }catch(e){
        if(this.dead||this.veil!==v)return;
        this.cancel();this.say(e.message==="blank"?issues.blank:"页面图像暂不可用。请等待加载，或用系统截图后选择「公式 → 识别剪贴板公式」");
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
    const tools=element(d,"div","pp-row"),copies=element(d,"div","pp-row");
    const info=t=>{status.textContent=t;};
    let latest="",mathml="",measured=2;
    const raw=()=>edit.value.trim();
    const copy=(name,get,hot=false)=>button(d,name,name,()=>{
      if(!ribbon.ready()){info("请填完虚线框后再复制。");return;}
      const value=get();
      if(!raw()||!value){info("请等待识别或预览完成，再复制。");return;}
      try{clipText(value);info("已复制 · "+name.replace(/^复制\s*/,""));}
      catch(_){box.querySelector(".pr-switch button:last-child").click();edit.focus();edit.select();info("已选中 LaTeX，请按 Ctrl + C");}
    },hot?"pp-btn pp-hot":"pp-btn");
    const ink={face:pin?.face||"normal",color:pin?.color||INKS[0]};
    const styleNote=()=>{
      penStyle(rendered,ink);
      const math=rendered.firstElementChild;
      if(math){
        const r=math.getBoundingClientRect();
        measured=clamp((r.width+8)/Math.max(1,r.height+6),.18,35);
      }
    };
    const paint=math=>{
      if(!math){info("暂时无法排版，请检查括号和命令。仍可复制 LaTeX。");return;}
      rendered.replaceChildren(math);
      latest=raw();mathml=new XMLSerializer().serializeToString(math);
      styleNote();
      info(manual?"插入后可拖动、缩放或双击编辑。":"请对照原图检查上下标和符号。可在下方直接修改。");
    };
    const options=element(d,"div","pp-row pp-methods");
    const cache=new Map();
    let current=source?"saved":"",lastMethod="enhanced";
    const titles={saved:"已有源码",enhanced:"增强识别",adaptive:"复杂背景",large:"换尺寸识别",raw:"原图重试"};
    const processed=new Map();
    let showingClean=false,displayKey="";
    const togglePicture=button(d,"查看净图","切换原图和本次送入识别的图像",()=>{
      showingClean=!showingClean;showImage(displayKey);
    });
    const showImage=key=>{
      if(!png)return;
      displayKey=key;
      const clean=processed.get(key);
      togglePicture.hidden=!clean;
      const next=showingClean&&clean?clean:png;
      if(picture.getAttribute("src")!==next)picture.src=next;
      togglePicture.textContent=showingClean?"查看原图":"查看净图";
    };
    const selectMethod=key=>{
      current=key;showImage(key);
      for(const btn of options.querySelectorAll("button[data-method]")){
        btn.setAttribute("aria-pressed",String(btn.dataset.method===key));
      }
    };
    const remember=()=>{
      if(current&&raw()&&ribbon.ready()){
        cache.set(current,{latex:raw(),mathml:latest===raw()?mathml:"",layout:ribbon.snapshot()});
      }
    };
    const channel=()=>compatMode()?"兼容模式":"内存模式";
    const run=async(ocr,method="enhanced",force=false)=>{
      if(ocr){
        if(raw()&&!ribbon.ready()){info("请先填完虚线框，或撤销未完成的结构。");return;}
        remember();lastMethod=method;
        if(!force&&cache.has(method)){
          this.stopOCR();selectMethod(method);
          const saved=cache.get(method);
          ribbon.open(saved.latex,saved.layout,!saved.layout);
          if(saved.mathml)paint(asMath(d,saved.mathml)||nativeMath(d,raw()));
          else changed();
          return;
        }
      }
      this.stopOCR();
      const job={done:false};this.formulaJob=job;
      latest="";mathml="";rendered.replaceChildren();
      if(!ocr){
        if(!raw()){info("选择模板开始编辑。无需安装 OCR 模型。");return;}
        const quick=nativeMath(d,raw());
        if(quick){paint(quick);return;}
        if(!enginePath()){info("请检查语法。安装本地识别组件后，还可以排版更多 LaTeX 命令。");return;}
      }
      info(ocr?"正在检查公式图片…":"正在更新预览…");
      try{
        let payload={latex:raw()};
        if(ocr){
          const image=method==="raw"?png:method==="adaptive"?await analyzePNG(d,png,72,true):method==="large"?await analyzePNG(d,png,104):
            origin?.clean||await analyzePNG(d,png);
          if(job.done||!box.isConnected)return;
          if(method!=="raw")processed.set(method,image);
          showImage(method);payload={png:image.split(",")[1]};
          info(channel()+" · 正在运行"+titles[method]+"…");
        }
        const result=await runFormula(enginePath(),payload,job);
        if(job.done||!box.isConnected)return;
        if(ocr){selectMethod(method);ribbon.open(result.latex,null,true);}
        job.stage="preview";
        paint(asMath(d,result.mathml)||nativeMath(d,raw()));
        if(ocr&&/(.{10,90})\1{1,}/.test(raw()))info("结果中有重复片段。请对照原图，或点「换尺寸识别」比较。");
      }catch(e){
        if(job.done||!box.isConnected)return;
        if(ocr&&current&&cache.get(current)?.latex===raw()){
          const old=cache.get(current);paint(asMath(d,old.mathml)||nativeMath(d,raw()));
        }
        info(job.stage==="preview"?"已返回源码，预览失败。可复制 LaTeX。":channel()+" · "+issueText(e,job));
      }
    };
    const changed=()=>{
      this.stopOCR();mathml="";rendered.replaceChildren();
      const quick=nativeMath(d,raw());
      if(quick){paint(quick);return;}
      info("等待编辑完成…");this.mathTimer=setTimeout(()=>run(false),420);
    };
    const ribbon=this.ribbon=ribbonEditor(d,box,edit,ok=>{
      if(ok)changed();else{this.stopOCR();mathml="";latest="";rendered.replaceChildren();}
    },changed,info);
    copies.append(copy("复制 LaTeX",raw),copy("行内 $…$",()=>"$"+raw()+"$"),
      copy("独立 $$…$$",()=>"$$\n"+raw()+"\n$$"),copy("复制 MathML",()=>latest===raw()?mathml:""));
    const put=button(d,manual&&pin?"保存修改":"插入到页面","插入可编辑公式",async()=>{
      if(!ribbon.ready()||!raw()||latest!==raw()||!mathml){info("请先完成有效的公式预览");return;}
      const data={latex:raw(),mathml,aspect:measured,layout:ribbon.snapshot(),...ink};
      await this.putNote(data,manual?pin:null);
    },"pp-btn pp-hot");
    tools.append(put);
    if(!manual){
      tools.append(button(d,"重新框选","重新框选",()=>this.startFormula()),
        button(d,compatMode()?"切回内存模式":"改用兼容模式","切换本机通信方式并重试",e=>{
          if(this.toggleOCR()){e.currentTarget.textContent=compatMode()?"切回内存模式":"改用兼容模式";run(true,lastMethod,true);}
        }),
        button(d,"组件设置","组件设置",()=>this.setupFormula(()=>this.formulaResult(png,pin,origin))));
      if(pin||origin)tools.append(button(d,pin?"保存到贴图":"保留截图与源码","保存截图和 LaTeX 到本机",async()=>{
        if(!ribbon.ready()||!raw()){info("请先识别或输入 LaTeX");return;}
        const latex=raw();
        if(pin){
          if(!this.b.data.pins.includes(pin))return;
          pin.latex=latex;pin.ocrCrop=pin.crop?.slice()||null;await save(this.b);
          if(!this.b.dirty&&box.isConnected){this.cancel();this.say("已保存公式");}
        }else{
          const {page,b,box:area}=origin;
          const n={page,x:0,y:0,w:1,aspect:area.width/area.height,side:false,fold:true,latex};
          place(n,b,area.left+area.width+6,area.top,Math.min(b.w*.62,Math.max(185,area.width)));
          this.cancel();this.add(n,{png});
        }
      }));
    }
    box.append(ribbon.bar,ribbon.strip);
    if(png){
      box.append(picture);
      const label=element(d,"div","pp-status");
      const describe=()=>{label.textContent=(showingClean&&processed.has(displayKey)?"识别净图":origin?.kind||"原始截图")+" · "+picture.naturalWidth+" × "+picture.naturalHeight+" px";};
      picture.addEventListener("load",describe);if(picture.complete)describe();options.append(label);
      for(const name of Object.keys(titles)){
        if(name==="saved"&&!source)continue;
        const btn=button(d,titles[name],titles[name]+" · 可切换查看本次结果",()=>run(true,name));
        btn.dataset.method=name;options.append(btn);
      }
      options.append(togglePicture);box.append(options);selectMethod(current);
    }
    const footer=element(d,"div","pr-bottom");footer.append(copies,tools);
    box.append(ribbon.stage,edit,penBar(d,ink,styleNote),rendered,status,footer);
    ribbon.open(source,pin?.layout,!manual);
    if(manual){if(!pin?.mathml||!asMath(d,pin.mathml))run(false);else paint(asMath(d,pin.mathml));}
    else run(!source);
  }
  formulaResult(png,pin=null,origin=null){
    if(!png?.startsWith("data:image/png;base64,")){this.say("请等图片加载后再识别");return;}
    const saved=pin?.latex&&JSON.stringify(pin.ocrCrop||null)===JSON.stringify(pin.crop||null)?pin.latex:"";
    if(!enginePath()&&!saved){this.setupFormula(()=>this.formulaResult(png,pin,origin));return;}
    this.equationEditor(pin,saved,png,origin);
  }
  formulaMenu(){
    if(!this.menu.hidden&&this.menu.dataset.mode==="math"){this.menu.hidden=true;return;}
    const m=this.menu,d=this.d;
    m.replaceChildren(element(d,"div","pp-title","公式"));m.dataset.mode="math";
    const add=(s,f)=>m.append(button(d,s,s,()=>{m.hidden=true;f();}));
    add("插入公式",()=>this.equationEditor());
    add("插入手写文字",()=>this.writeNote());
    add("手写板",()=>this.penPad());
    add("框选识别 PDF 公式",()=>this.startFormula());
    add("识别剪贴板公式",()=>this.clipboardFormula());
    add("识别自检",()=>this.checkOCR());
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
    this.dead=true;this.ribbon?.close();this.ribbon=null;this.stopOCR();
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
    add("插入手写文字",()=>this.writeNote());
    add("手写板",()=>this.penPad());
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
    m.append(element(d,"div","pp-hint","粘贴后单击页面放置。拖动图片移动，拖右下角缩放，双击放大或裁剪。按 Esc 取消。"));
    m.hidden=false;
    const r=this.btn.getBoundingClientRect();
    m.style.top=Math.min(48,r.bottom+6)+"px";
    m.style.left=clamp(r.right-m.offsetWidth,4,this.win.innerWidth-m.offsetWidth-5)+"px";
  }
  onKey(e) {
    if(!e.isTrusted||editable(e.target))return;
    if(this.ribbon&&this.modal?.contains(e.target))return;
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
    this.ribbon?.close();this.ribbon=null;this.stopOCR();
    this.modal?.remove();this.modal=null;
    this.veil?.remove();this.veil=null;this.pending=null;
    this.menu.hidden=this.toast.hidden=true;
    this.btn.removeAttribute("data-on");
  }
  async prepare(url){
    if(this.busy||!this.b.ready||!this.sc||this.dead)return;
    this.busy=true;this.cancel();
    try{
      const payload=isNote(url)?url:await raster(this.d,url);
      if(this.dead)return;
      this.pending=payload;
      this.hidden=false;this.sync();
      this.btn.setAttribute("data-on","");
      this.veil=element(this.d,"div","pp-veil");
      const ghost=element(this.d,isNote(payload)?"div":"img","pp-ghost");
      if(isNote(payload))renderNote(ghost,payload);else ghost.src=payload.png;
      ghost.hidden=true;
      this.veil.append(ghost);this.root.append(this.veil);
      this.veil.addEventListener("pointermove",e=>{
        const dest=this.destination(e,payload);
        ghost.hidden=!dest;if(dest){styleBox(ghost,bounds(dest.n,dest.b));if(isNote(payload))fitMath(ghost);}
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
      this.say(isNote(payload)?"单击页面或右侧留白插入"+noteName(payload)+"   ·   Esc 取消":"单击放置截图   ·   Esc 取消",true);
    }catch(e){err(e);this.say("图片过大或格式不支持，请尝试截取较小区域");}
    finally{this.busy=false;}
  }
  async add(n,payload){
    const b=this.b;
    b.adding++;
    try{
      n.id=newID();
      await mkdir(b);
      if(isNote(payload)){
        for(const key of ["mathml","latex","layout","note","strokes","face","color"])
          if(payload[key]!=null)n[key]=payload[key];
      }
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
    const w=payload.initialWidth?Math.min(payload.initialWidth,b.w*.92,b.h*.7*n.aspect):payload.mathml?Math.min(b.w*.95,Math.max(62,Math.min(440,46*n.aspect))):Math.min(side?b.w*.97:Math.min(345,b.w*.45),b.h*.65*n.aspect);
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
        const label="▸ "+noteName(pin);
        if(tag.textContent!==label)tag.textContent=label;
        card.title=n.fold?"单击展开，拖动移动":"拖动移动 · 双击放大";
        styleBox(card,r);
        if(!isNote(n)&&!n.fold){
          const outside=r.width<154||r.height<65;
          card.classList.toggle("pp-out",outside);card.classList.toggle("pp-low",r.top<29);
          const tools=card.querySelector(".pp-actions");
          tools.style.right=Math.min(0,r.left+r.width-148)+"px";
        }
        if(isNote(n)&&!n.fold){card.classList.toggle("pp-low",r.top<28);fitMath(card);card.title="双击编辑"+noteName(n)+" · 拖动移动";}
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
    const editFormula=()=>pin.strokes?this.penPad(pin):pin.note?this.writeNote(pin):this.equationEditor(pin,pin.latex);
    if(isNote(pin)){
      img.hidden=true;renderNote(el,pin);
    }
    else originalImage(d,this.b,pin).then(image=>{
      if(el.isConnected)img.src=croppedPNG(d,image,pin.crop);
    }).catch(e=>{err(e);img.alt="图片丢失";});
    const actions=element(d,"div","pp-actions");
    actions.append(
      button(d,pin.strokes||pin.note?"✎":"ƒx",isNote(pin)?"编辑"+noteName(pin):"识别或编辑公式",isNote(pin)?editFormula:()=>this.formulaResult(img.getAttribute("src"),pin)),
      ...(isNote(pin)?[]:[button(d,"⤢","放大查看",()=>this.preview(img,pin)),
        button(d,"裁剪","裁剪或恢复原图",()=>this.crop(pin),"pp-trim-btn")]),
      button(d,"−","折叠贴图",()=>{pin.fold=true;save(this.b);}),
      button(d,"×","删除贴图",()=>this.remove(pin))
    );
    const grip=element(d,"span","pp-grip");grip.title="拖动以等比例缩放";
    el.tabIndex=0;
    el.append(img,element(d,"span","pp-tag","▸ "+noteName(pin)),grip,actions);
    const openCard=isNote(pin)?editFormula:()=>this.preview(img,pin);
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
  async crop(pin){
    if(isNote(pin)||!this.b.data.pins.includes(pin))return;
    const d=this.d,box=this.dialogue("裁剪贴图");
    const wait=element(d,"div","pp-status","正在打开原图…");box.append(wait);
    try{
      const image=await originalImage(d,this.b,pin);
      if(!box.isConnected||this.dead)return;
      wait.remove();
      cropControl(d,box,image,pin.crop,async area=>{
        if(!box.isConnected||!this.b.data.pins.includes(pin))return;
        const old=pin.crop||[0,0,image.naturalWidth,image.naturalHeight];
        const [x,y,w,h]=area;
        if(old.every((v,i)=>v===area[i])){this.cancel();return;}
        const b=this.region(this.page(pin.page),pin.side,this.layout());
        const r=b?bounds(pin,b):null;
        pin.aspect=w/h;
        if(w===image.naturalWidth&&h===image.naturalHeight)delete pin.crop;
        else pin.crop=area;
        if(b){
          const scale=r.width/old[2];
          place(pin,b,r.left+(x-old[0])*scale,r.top+(y-old[1])*scale,w*scale);
        }
        this.refreshNote(pin);this.cancel();await save(this.b);
        if(!this.b.dirty)this.say(pin.crop?"已裁剪，可随时恢复原图":"已恢复原图");
      },()=>this.cancel());
    }catch(e){if(box.isConnected)wait.textContent="原图未能读取，请检查本地贴图文件。";}
  }
  preview(img,pin){
    if(!img.getAttribute("src"))return;
    this.cancel();
    const m=element(this.d,"div","pp-ui pp-modal"),big=element(this.d,"img");
    big.src=img.src;big.title="单击切换原始尺寸";m.tabIndex=-1;
    m.addEventListener("click",e=>{if(e.target===big)big.classList.toggle("pp-full");else this.cancel();});
    m.append(big,button(this.d,"关闭  Esc","关闭预览",()=>this.cancel()));
    if(pin)m.append(button(this.d,"裁剪","裁剪或恢复原图",()=>this.crop(pin),"pp-btn pp-preview-crop"));
    this.d.body.append(m);this.modal=m;m.focus();
  }
  remove(pin){
    if(!Services.prompt.confirm(Zotero.getMainWindow(),"PaperPin","删除第 "+pin.page+" 页的这个对象？此操作无法撤销。"))return;
    const data=this.b.data;
    data.pins=data.pins.filter(n=>n.id!==pin.id);
    save(this.b,isNote(pin)?undefined:pin.id);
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
