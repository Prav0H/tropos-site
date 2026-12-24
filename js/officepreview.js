// Извлекаем только текст и значения ячеек. Внешние связи, макросы и формулы не запускаем.
// Для небольших документов показываем содержимое прямо в браузере.
import { esc } from "./ui.js?v=41";

const MAX_XML=3*1024*1024;
const nodes=(el,name)=>Array.from(el.getElementsByTagNameNS("*",name));
const text=el=>nodes(el,"t").map(t=>t.textContent).join("").slice(0,2000);

function entries(bytes) {
  const view=new DataView(bytes.buffer);
  const u16=i=>view.getUint16(i,true), u32=i=>view.getUint32(i,true);
  let e=bytes.length-22;
  while(e>=0 && e>=bytes.length-65557 && u32(e)!==0x06054b50)e--;
  if(e<0 || u32(e)!==0x06054b50 || u16(e+10)>3000) throw Error();
  const map=new Map(),decode=new TextDecoder();
  let i=u32(e+16);
  for(let n=0;n<u16(e+10);n++) {
    if(u32(i)!==0x02014b50) throw Error();
    const length=u16(i+28),name=decode.decode(bytes.subarray(i+46,i+46+length));
    map.set(name,i);i+=46+length+u16(i+30)+u16(i+32);
  }
  let remaining=8*1024*1024;
  return async name=>{
    const i=map.get(name);
    if(i===undefined) return null;
    const pos=u32(i+42), size=u32(i+24), method=u16(i+10);
    if(u32(pos)!==0x04034b50 || size>MAX_XML || (method!==0&&method!==8)) throw Error();
    remaining-=size;
    if(remaining<0) throw Error();
    const start=pos+30+u16(pos+26)+u16(pos+28);
    let stream=new Blob([bytes.subarray(start,start+u32(i+20))]).stream();
    if(method===8) stream=stream.pipeThrough(new DecompressionStream("deflate-raw"));
    const reader=stream.getReader(),out=new Uint8Array(size);
    let at=0;
    for(;;) {
      const {done,value}=await reader.read();
      if(done)break;
      if(at+value.length>size) {await reader.cancel(); throw Error();}
      out.set(value,at); at+=value.length;
    }
    const xml=decode.decode(out);
    if(at!==size || /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(xml)) throw Error();
    const doc=new DOMParser().parseFromString(xml,"application/xml");
    if(nodes(doc,"parsererror").length)throw Error();
    return doc;
  };
}

export async function officePreview(blob,ext,mini=false) {
  if(blob.size>8*1024*1024)return "";
  const read=entries(new Uint8Array(await blob.arrayBuffer()));
  let body="";
  if(ext==="xlsx") {
    const sheet=await read("xl/worksheets/sheet1.xml"), ss=await read("xl/sharedStrings.xml");
    if(!sheet) return "";
    const strings=ss?nodes(ss,"si").map(text):[];
    const rows=nodes(sheet,"row").slice(0,mini?8:250).map(r=>{
      const cells=Array(mini?8:26).fill("");
      for(const c of nodes(r,"c").slice(0,cells.length)) {
        const address=c.getAttribute("r")||"";
        if(!/^[A-Z]\d+$/.test(address)||address.charCodeAt(0)-65>=cells.length)continue;
        const t=c.getAttribute("t"), v=nodes(c,"v")[0]?.textContent||"";
        cells[address.charCodeAt(0)-65]=t==="s"?strings[Number(v)]||"":t==="inlineStr"?text(c):v;
      }
      while(cells.length&&!cells.at(-1)) cells.pop();
      return cells.length?`<tr>${cells.map(v=>`<td>${esc(v.slice(0,500))}</td>`).join("")}</tr>`:"";
    }).join("");
    if(rows) body=`<table>${rows}</table>`;
  } else {
    const slides=ext==="pptx";
    for(let i=1;i<=(slides&&!mini?40:1);i++) {
      const doc=await read(slides?`ppt/slides/slide${i}.xml`:"word/document.xml");
      if(!doc) break;
      const content=nodes(doc,"p").slice(0,mini?10:slides?90:1000).map(text).filter(Boolean).map(s=>`<p>${esc(s)}</p>`).join("");
      if(content) body+=(slides?`<h3>Слайд ${i}</h3>`:"")+content;
      if(body.length>512*1024) break;
    }
  }
  const tag=ext==="xlsx"?"Фрагмент первого листа":ext==="pptx"?"Текст слайдов · до 40 слайдов":"Текст документа · до 1 000 абзацев";
  return body?`<article class="df-paper"><small>${tag} · без оформления</small>${body}</article>`:"";
}
