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
      typeof n.fold!=="boolean") throw Error("Invalid PaperPin note");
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
@media print{.pp-ui,.pp-surface,#pp-main{display:none!important}}`;

class Session {
  constructor(reader,d,book) {
    this.reader=reader;this.d=d;this.win=d.defaultView;this.b=book;
    this.cards=new Map();this.off=[];this.frameOff=[];
    book.views.add(this);
    this.style=element(d,"style","",CSS_TEXT); d.head.append(this.style);
    this.btn=button(d,"贴图","PaperPin 论文贴图",()=>this.toggleMenu(),"toolbar-button");
    this.btn.id="pp-main";
    this.menu=element(d,"div","pp-ui pp-menu");this.menu.hidden=true;
    this.toast=element(d,"div","pp-ui pp-toast");this.toast.hidden=true;this.toast.setAttribute("role","status");
    this.root=element(d,"div","pp-surface");
    this.strip=element(d,"div","pp-strip");this.root.append(this.strip);
    d.body.append(this.menu,this.toast);
    this.insert=()=>this.schedule();
    this.key=e=>this.onKey(e);
    this.outside=e=>{if(!this.menu.contains(e.target)&&!this.btn.contains(e.target))this.menu.hidden=true;};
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
      if(end)end.prepend(this.btn);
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
  unbind(){
    for(const fn of this.frameOff.splice(0)){try{fn();}catch(_){}}
    if(this.f&&this.marginWidth)this.f.style.setProperty("width",...this.oldWidth);
    this.marginWidth=0;this.f=this.fd=this.sc=this.host=null;
  }
  close(){
    if(this.dead)return;
    this.dead=true;
    clearInterval(this.poll);clearTimeout(this.timer);
    try{if(this.frame)this.win.cancelAnimationFrame(this.frame);this.unbind();}catch(_){}
    for(const fn of this.off.splice(0)){try{fn();}catch(_){}}
    for(const el of [this.root,this.style,this.btn,this.menu,this.toast,this.modal,this.input]){try{el?.remove();}catch(_){}}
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
    if(!this.menu.hidden){this.menu.hidden=true;return;}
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
    this.modal?.remove();this.modal=null;
    this.veil?.remove();this.veil=null;this.pending=null;
    this.menu.hidden=this.toast.hidden=true;
    this.btn.removeAttribute("data-on");
  }
  async prepare(url){
    if(this.busy||!this.b.ready||!this.sc||this.dead)return;
    this.busy=true;this.cancel();
    try{
      const payload=await raster(this.d,url);
      if(this.dead)return;
      this.pending=payload;
      this.hidden=false;this.sync();
      this.btn.setAttribute("data-on","");
      this.veil=element(this.d,"div","pp-veil");
      const ghost=element(this.d,"img","pp-ghost");ghost.src=payload.png;ghost.hidden=true;
      this.veil.append(ghost);this.root.append(this.veil);
      this.veil.addEventListener("pointermove",e=>{
        const dest=this.destination(e,payload);
        ghost.hidden=!dest;if(dest)styleBox(ghost,bounds(dest.n,dest.b));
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
      this.say("单击放置截图   ·   Esc 取消",true);
    }catch(e){err(e);this.say("图片过大或格式不支持，请尝试截取较小区域");}
    finally{this.busy=false;}
  }
  async add(n,payload){
    const b=this.b;
    b.adding++;
    try{
      n.id=newID();
      await mkdir(b);
      await IOUtils.write(imagePath(b,n.id),decode(payload.png.split(",")[1]),{noOverwrite:true});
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
    const w=Math.min(side?b.w*.97:Math.min(345,b.w*.45),b.h*.65*n.aspect);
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
        card.title=n.fold?"单击展开，拖动移动":"拖动移动 · 双击放大";
        styleBox(card,r);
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
    IOUtils.read(imagePath(this.b,pin.id)).then(bytes=>{
      if(el.isConnected&&bytes.length<=LIMIT)img.src=pngURL(bytes);
    }).catch(e=>{err(e);img.alt="图片丢失";});
    const actions=element(d,"div","pp-actions");
    actions.append(
      button(d,"⤢","放大查看",()=>this.preview(img)),
      button(d,"−","折叠贴图",()=>{pin.fold=true;save(this.b);}),
      button(d,"×","删除贴图",()=>this.remove(pin))
    );
    const grip=element(d,"span","pp-grip");grip.title="拖动以等比例缩放";
    el.tabIndex=0;
    el.append(img,element(d,"span","pp-tag","▸ 贴图"),grip,actions);
    el.addEventListener("dblclick",e=>{if(!pin.fold&&!e.target.closest(".pp-actions"))this.preview(img);});
    el.addEventListener("keydown",e=>{
      if(e.target!==el||e.key!=="Enter")return;
      stop(e);if(pin.fold){pin.fold=false;save(this.b);}else this.preview(img);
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
    if(!Services.prompt.confirm(Zotero.getMainWindow(),"PaperPin","删除第 "+pin.page+" 页的这张贴图？此操作无法撤销。"))return;
    const data=this.b.data;
    data.pins=data.pins.filter(n=>n.id!==pin.id);
    save(this.b,pin.id);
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
    if(append)append(s.btn);
    else if(!s.btn.isConnected)doc.querySelector(".toolbar .end")?.prepend(s.btn);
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
