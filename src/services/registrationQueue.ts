// Owner staging only; never infer approval from a sheet row or write to inventory here.
export const queueHeaders=['Source ID','Proposed POS ID','Ingredient','POS unit','Category','Classification','Reorder level','Perishable','Shelf life days','Initial state','Action','Review note'] as const;
export type QueueCandidate={sourceId:string;id:string;name:string;fields:{unit:string;category:string;reorderLevel:number|null;perishable:string;shelfLifeDays:string};note:string};
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu,'');
export function parseRegistrationQueue(source:string):QueueCandidate[]{
 if(source.length>150000||source.includes('"'))throw Error('Paste plain unquoted TSV, up to 150 KB.');
 const rows=source.replace(/\r\n/g,'\n').split('\n').filter(l=>l.trim()).map(l=>l.split('\t').map(c=>c.trim()));
 if(rows.length<2||rows.length>101||rows[0].length!==12||rows[0].some((x,i)=>x!==queueHeaders[i]))throw Error('Use Registration Queue A:L with its header and 1–100 rows.');
 const ids=new Set<string>(),names=new Set<string>(),sources=new Set<string>();
 return rows.slice(1).map((r,index)=>{
  if(r.length!==12||r.some(c=>/[\x00-\x1f]/.test(c)||/^[=+@]/.test(c)||c.length>1000))throw Error('Invalid cells at queue row '+(index+2));
  const [sourceId,id,name,unit,category,classification,reorder,perishable,shelfLifeDays,state,action,note]=r;
  const expected=category==='Packaging'?'PACKAGING':category==='Premix'?'SEMI_FINISHED':'RAW_MATERIAL';
  if(!sourceId||sources.has(sourceId)||!/^ing_[a-z0-9_]{1,80}$/.test(id)||ids.has(id)||!norm(name)||names.has(norm(name))||name.length>120||!category||category.length>100||!['g','kg','ml','l','nos'].includes(unit)||classification!==expected||state!==(expected==='SEMI_FINISHED'?'Inactive':'Active')||action!=='REVIEW'||expected==='PACKAGING'&&(unit!=='nos'||perishable==='Yes')||expected==='SEMI_FINISHED'&&!['g','nos'].includes(unit))throw Error('Invalid or duplicate queue identity/classification at row '+(index+2));
  if(reorder&&(!/^\d+(\.\d{1,6})?$/.test(reorder)||Number(reorder)>1e8||unit==='nos'&&!Number.isSafeInteger(Number(reorder)))||!['','Yes','No'].includes(perishable)||shelfLifeDays&&(!/^\d+$/.test(shelfLifeDays)||Number(shelfLifeDays)<1||Number(shelfLifeDays)>3650||perishable!=='Yes'))throw Error('Invalid queue metadata at row '+(index+2));
  ids.add(id);names.add(norm(name));sources.add(sourceId);
  return {sourceId,id,name,fields:{unit,category,reorderLevel:reorder?Number(reorder):null,perishable:perishable.toLowerCase(),shelfLifeDays},note};
 });
}
