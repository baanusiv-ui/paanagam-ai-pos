import { istDateKey } from '../utils/navigation';

const validDay=(s:string)=>/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
function rowDay(value:unknown):string {
  if(typeof value!=='string')return '';
  if(validDay(value))return value;
  if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(?:Z|[+-][0-9]{2}:[0-9]{2})$/.test(value)||!validDay(value.slice(0,10)))return '';
  return istDateKey(value);
}
export function filterLegacyTelemetry(rows:Record<string,unknown>[],filter:{branchId?:unknown;startDate?:unknown;endDate?:unknown}) {
  const {branchId,startDate,endDate}=filter;
  if(branchId!==undefined&&(typeof branchId!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(branchId)))throw Error('Invalid branch filter.');
  for(const value of [startDate,endDate])if(value!==undefined&&(typeof value!=='string'||!validDay(value)))throw Error('Invalid IST business date filter.');
  if(typeof startDate==='string'&&typeof endDate==='string'&&startDate>endDate)throw Error('Invalid date range.');
  return rows.filter(row=>{
    if(!row||typeof row!=='object'||Array.isArray(row))return false;
    if(branchId!==undefined&&branchId!=='ALL'&&row.branchId!==branchId)return false;
    if(startDate!==undefined||endDate!==undefined){
      const day=rowDay(row.date??row.batchDate??row.createdAt);
      if(!day||typeof startDate==='string'&&day<startDate||typeof endDate==='string'&&day>endDate)return false;
    }
    return true;
  });
}
export function safeCsvCell(value:unknown):string {
  let text=String(value==null?'':typeof value==='object'?JSON.stringify(value):value);
  // Quoting alone does not stop spreadsheet applications interpreting formula text.
  // Preserve genuine numeric values while neutralizing untrusted string cells and headers.
  if(typeof value==='string'&&(/^[\s\u0000-\u001f\u007f]*[=+\-@]/u.test(text)||/^[\t\r\n]/.test(text)))text="'"+text;
  return '"'+text.replace(/"/g,'""')+'"';
}
