import {readWorkbookParts,buildWorkbook} from './recipeXlsx';
export const headers=['Product','Category','Serving','Price INR','Ingredient','Quantity','Unit','Preparation'];
export type ImportRow={product:string;category:string;serving:string;price:string;ingredient:string;quantity:string;unit:string;preparation:string};
export const template=()=>buildWorkbook([headers]);
export function parseRows(rows:string[][]):ImportRow[]{
 if(rows.length<2||rows.length>501||rows[0].join('\t')!==headers.join('\t'))throw Error('Use the Smart Import template (maximum 500 ingredient rows).');
 return rows.slice(1).map((r,i)=>{
  if(r.length!==8||r.some(v=>v.length>2000)||!r[0].trim()||!r[4].trim()||!r[5].trim()||!Number.isFinite(Number(r[5]))||Number(r[5])<=0||!['g','kg','ml','l','pcs'].includes(r[6].trim().toLowerCase())||(r[3].trim()&&(!Number.isFinite(Number(r[3]))||Number(r[3])<=0)))throw Error('Check product, ingredient, quantity, unit and price on row '+(i+2));
  const [product,category,serving,price,ingredient,quantity,unit,preparation]=r.map(v=>v.trim());
  return {product,category,serving,price,ingredient,quantity,unit:unit.toLowerCase(),preparation};
 });
}
export function parsePasted(text:string){
 if(text.length>250000)throw Error('Paste is too large.');
 return parseRows(text.trimEnd().split(/\r?\n/).map(r=>r.split('\t')));
}
export function parseRecipeWorkbook(bytes:Uint8Array){
 const parts=readWorkbookParts(bytes);
 const xml=(s:string)=>{if(/<!DOCTYPE|<!ENTITY/i.test(s))throw Error('Unsafe XML');const d=new DOMParser().parseFromString(s,'application/xml');if(d.getElementsByTagName('parsererror').length)throw Error('Invalid XML');return d;};
 const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
 const els=(d:Document|Element,n:string)=>Array.from(d.getElementsByTagNameNS(ns,n));
 const book=xml(parts.get('xl/workbook.xml')!);
 if(els(book,'sheet').length!==1||els(book,'definedName').length||els(book,'externalReference').length)throw Error('Use the single-sheet template.');
 const sheet=xml(parts.get('xl/worksheets/sheet1.xml')!);
 if(['f','hyperlink','mergeCell'].some(n=>els(sheet,n).length))throw Error('Formulas, links and merged cells are unsupported.');
 const shared=parts.has('xl/sharedStrings.xml')?els(xml(parts.get('xl/sharedStrings.xml')!),'si').map(e=>els(e,'t').map(t=>t.textContent||'').join('')):[];
 return parseRows(els(sheet,'row').map((r,i)=>{
  const cells=Array(8).fill('');const seen=new Set<number>();
  for(const c of els(r,'c')){
   const m=/^([A-H])([1-9][0-9]*)$/.exec(c.getAttribute('r')||'');
   if(!m||Number(m[2])!==i+1)throw Error('Unexpected cell address.');
   const j=m[1].charCodeAt(0)-65;if(seen.has(j))throw Error('Duplicate cell');seen.add(j);
   const type=c.getAttribute('t')||'n',v=els(c,'v')[0]?.textContent||'';
   if(type==='inlineStr')cells[j]=els(c,'t').map(t=>t.textContent||'').join('');
   else if(type==='s'&&/^\d+$/.test(v)&&shared[Number(v)]!==undefined)cells[j]=shared[Number(v)];
   else if(type==='n'||type==='str')cells[j]=v;
   else throw Error('Unsupported cell type.');
  }
  return cells;
 }));
}
