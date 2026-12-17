import {zipSync,Unzip,UnzipInflate,strToU8,strFromU8} from 'fflate';
import {Recipe} from '../types/domain';
import {PLAN_HEADER,RecipeWorksheet,exportRecipeWorksheet,importRecipeWorksheet} from './recipePlanningEngine';

const MAIN='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG='http://schemas.openxmlformats.org/package/2006/relationships';
const TYPE='http://schemas.openxmlformats.org/package/2006/content-types';
const SHEET='xl/worksheets/sheet1.xml';
const XML='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const escapeXml=(s:string)=>s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
export type WorksheetCell=string|number;
export function buildWorkbook(rows:WorksheetCell[][]):Uint8Array{
 if(!rows.length||rows.length>2000||rows.some(r=>r.length>26))throw Error('Workbook exceeds planning export limits.');
 const sheet=XML+'<worksheet xmlns="'+MAIN+'"><sheetData>'+rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((v,j)=>{
  const addr=String.fromCharCode(65+j)+(i+1);
  if(typeof v==='number'){if(!Number.isFinite(v))throw Error('Invalid numeric cell.');return '<c r="'+addr+'"><v>'+v+'</v></c>';}
  return '<c r="'+addr+'" t="inlineStr"><is><t xml:space="preserve">'+escapeXml(v)+'</t></is></c>';
 }).join('')+'</row>').join('')+'</sheetData></worksheet>';
 const files:Record<string,Uint8Array>={};
 const parts:Record<string,string>={
 '[Content_Types].xml':XML+'<Types xmlns="'+TYPE+'"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
 '_rels/.rels':XML+'<Relationships xmlns="'+PKG+'"><Relationship Id="rId1" Type="'+REL+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
 'xl/workbook.xml':XML+'<workbook xmlns="'+MAIN+'" xmlns:r="'+REL+'"><sheets><sheet name="RecipePlan" sheetId="1" r:id="rId1"/></sheets></workbook>',
 'xl/_rels/workbook.xml.rels':XML+'<Relationships xmlns="'+PKG+'"><Relationship Id="rId1" Type="'+REL+'/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
 [SHEET]:sheet
 };
 for(const [name,value] of Object.entries(parts))files[name]=strToU8(value);
 return zipSync(files,{level:6});
}
export function buildPlanningWorkbook(row:RecipeWorksheet):Uint8Array{
 const csv=exportRecipeWorksheet(row).trim().split(/\r?\n/);
 return buildWorkbook([csv[0].split(','),[row.recipeId,row.version,row.servings,row.orderType,row.sizeVariant,row.includeOptional?'YES':'NO']]);
}
// Read a strictly bounded ZIP stream. No paths are extracted to the filesystem.
export function readWorkbookParts(bytes:Uint8Array):Map<string,string>{
 if(bytes.length<22||bytes.length>1024*1024||bytes[0]!==80||bytes[1]!==75)throw Error('Use an XLSX file under 1 MB.');
 const out=new Map<string,string>(),seen=new Set<string>();
 let expanded=0,entries=0,finished=0;
 const needed=new Set(['[Content_Types].xml','_rels/.rels','xl/workbook.xml','xl/_rels/workbook.xml.rels',SHEET,'xl/worksheets/sheet2.xml','xl/worksheets/sheet3.xml','xl/sharedStrings.xml']);
 const unzip=new Unzip(file=>{
  const name=file.name;
  if(++entries>64||seen.has(name)||name.startsWith('/')||name.includes('\\')||name.split('/').includes('..')||/vbaProject|externalLinks|embeddings|macrosheets|\.bin$/i.test(name))throw Error('Unsupported or unsafe XLSX archive.');
  seen.add(name);
  if(file.originalSize!==undefined&&file.originalSize>2*1024*1024)throw Error('Workbook part exceeds limit.');
  const chunks:Uint8Array[]=[];
  file.ondata=(err,data,final)=>{
   if(err)throw err;
   expanded+=data.length;
   if(expanded>2*1024*1024)throw Error('Expanded workbook exceeds 2 MB.');
   if(needed.has(name))chunks.push(data);
   if(final){finished++;if(needed.has(name)){const size=chunks.reduce((s,c)=>s+c.length,0),all=new Uint8Array(size);let offset=0;for(const c of chunks){all.set(c,offset);offset+=c.length;}out.set(name,strFromU8(all));}}
  };
  file.start();
 });
 unzip.register(UnzipInflate);
 for(let i=0;i<bytes.length;i+=1024)unzip.push(bytes.subarray(i,Math.min(bytes.length,i+1024)),i+1024>=bytes.length);
 if(entries!==finished||!out.has(SHEET)||!out.has('xl/workbook.xml')||!out.has('xl/_rels/workbook.xml.rels')||!out.has('[Content_Types].xml')||!out.has('_rels/.rels'))throw Error('Incomplete or unsupported workbook.');
 return out;
}
function parseXml(text:string):Document{
 if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('XML declarations with entities are not supported.');
 const doc=new DOMParser().parseFromString(text,'application/xml');
 if(doc.getElementsByTagName('parsererror').length)throw Error('Invalid workbook XML.');
 return doc;
}
const elements=(doc:Document|Element,ns:string,name:string)=>Array.from(doc.getElementsByTagNameNS(ns,name));
export function parsePlanningWorkbook(bytes:Uint8Array,recipes:Recipe[]):RecipeWorksheet{
 const parts=readWorkbookParts(bytes);
 const types=parseXml(parts.get('[Content_Types].xml')!);
 if(elements(types,TYPE,'Override').some(e=>/macroEnabled|vbaProject/i.test(e.getAttribute('ContentType')||'')))throw Error('Macro-enabled workbook is not supported.');
 const rootRels=parseXml(parts.get('_rels/.rels')!);
 const rootLinks=elements(rootRels,PKG,'Relationship');
 if(rootLinks.some(e=>e.getAttribute('TargetMode')==='External')||!rootLinks.some(e=>e.getAttribute('Type')===REL+'/officeDocument'&&['xl/workbook.xml','/xl/workbook.xml'].includes(e.getAttribute('Target')||'')))throw Error('Unsupported workbook relationship.');
 const workbook=parseXml(parts.get('xl/workbook.xml')!);
 const sheets=elements(workbook,MAIN,'sheet');
 if(sheets.length!==1||elements(workbook,MAIN,'definedName').length||elements(workbook,MAIN,'externalReference').length)throw Error('Use a single-sheet planning template without named formulas or external links.');
 const rels=elements(parseXml(parts.get('xl/_rels/workbook.xml.rels')!),PKG,'Relationship');
 if(rels.some(e=>e.getAttribute('TargetMode')==='External'))throw Error('External links are not supported.');
 const target=rels.find(e=>e.getAttribute('Id')===sheets[0].getAttributeNS(REL,'id'));
 if(!target||target.getAttribute('Type')!==REL+'/worksheet'||!['worksheets/sheet1.xml','/xl/worksheets/sheet1.xml'].includes(target.getAttribute('Target')||''))throw Error('Use the original first-sheet planning template.');
 const sheet=parseXml(parts.get(SHEET)!);
 if(elements(sheet,MAIN,'f').length||elements(sheet,MAIN,'hyperlink').length||elements(sheet,MAIN,'mergeCell').length)throw Error('Formulas, hyperlinks and merged cells are not supported.');
 const shared=parts.has('xl/sharedStrings.xml')?elements(parseXml(parts.get('xl/sharedStrings.xml')!),MAIN,'si').map(e=>elements(e,MAIN,'t').map(t=>t.textContent||'').join('')):[];
 const rows=elements(sheet,MAIN,'row');
 if(rows.length!==2||rows[0].getAttribute('r')!=='1'||rows[1].getAttribute('r')!=='2')throw Error('Use exactly the header and one planning row.');
 const vals=rows.map((r,i)=>{
  const cells=elements(r,MAIN,'c');
  if(cells.length!==6)throw Error('Exactly six planning cells required.');
  return cells.map((c,j)=>{
   if(c.getAttribute('r')!==String.fromCharCode(65+j)+(i+1))throw Error('Unexpected cell address.');
   const type=c.getAttribute('t')||'n';
   const raw=elements(c,MAIN,'v')[0]?.textContent||'';
   let value:string;
   if(type==='inlineStr')value=elements(c,MAIN,'t').map(t=>t.textContent||'').join('');
   else if(type==='s'){if(!/^\d+$/.test(raw)||shared[Number(raw)]===undefined)throw Error('Invalid shared string.');value=shared[Number(raw)];}
   else if(type==='n'||type==='str')value=raw;
   else throw Error('Unsupported cell type.');
   if(value.length>200||/[,\r\n]/.test(value))throw Error('Invalid planning cell value.');
   return value;
  });
 });
 if(vals[0].join(',')!==PLAN_HEADER)throw Error('Planning template header mismatch.');
 return importRecipeWorksheet(vals.map(r=>r.join(',')).join('\n'),recipes);
}
