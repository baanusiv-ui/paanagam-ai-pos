import {check,digest} from './protocol.mjs';
export async function printReceipt(t,printer,text,width,spool){
 check(typeof printer==='string'&&printer&&typeof text==='string'&&text.length<=32000&&[58,80].includes(width),'Select a printer first');
 const row=t.db.prepare('insert into print_log(at,receipt,printer,outcome) values(?,?,?,?)').run(new Date().toISOString(),digest(text),printer,'unknown');
 const finish=state=>t.db.prepare('update print_log set outcome=? where id=?').run(state,row.lastInsertRowid);
 try{await spool(printer,text,width);finish('spooled');return 'Sent to Windows. Check paper.'}
 catch{finish('check paper');throw Error('Check paper before reprinting from Bills.')}
}

