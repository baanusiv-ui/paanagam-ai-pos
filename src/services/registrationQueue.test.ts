import {describe,it,expect} from 'vitest';
import {parseRegistrationQueue,queueHeaders} from './registrationQueue';
const row=['SRC001','ing_fixture','Fixture','nos','Premix','SEMI_FINISHED','','','','Inactive','REVIEW','Review candidate'];
const paste=(...rows:string[][])=>[queueHeaders.join('\t'),...rows.map(r=>r.join('\t'))].join('\n');
describe('registration queue paste',()=>{
 it('parses inactive counted outputs without inferring metadata or approval',()=>{
 const [r]=parseRegistrationQueue(paste(row));expect(r.id).toBe('ing_fixture');expect(r.fields.unit).toBe('nos');expect(r.fields.reorderLevel).toBeNull();expect(r.fields.perishable).toBe('');
 });
 it('rejects invalid unit, fractional counted threshold and automatic approval',()=>{
 for(const [i,v] of [[3,'ml'],[6,'1.5'],[9,'Active'],[10,'NEW']] as const){const copy=[...row];copy[i]=v;expect(()=>parseRegistrationQueue(paste(copy))).toThrow();}
 });
 it('rejects duplicate canonical identity and names',()=>{
 expect(()=>parseRegistrationQueue(paste(row,[...row]))).toThrow();
 const other=[...row];other[0]='SRC002';other[1]='ing_other';expect(()=>parseRegistrationQueue(paste(row,other))).toThrow();
 });
 it('rejects invalid storage metadata but retains a verified source suggestion',()=>{
 const copy=[...row];copy[7]='No';copy[8]='2';expect(()=>parseRegistrationQueue(paste(copy))).toThrow();
 copy[8]='';expect(parseRegistrationQueue(paste(copy))[0].fields.perishable).toBe('no');
 });
});
