import {expect,it} from 'vitest';
import {ingredientKey,ownerNames,ownerRoster} from '../engines/ownerIngredients';
import {planImport} from '../services/inventoryImport';

it('preserves owner rows without colliding names or interpreting blanks as stock',()=>{
  expect(ownerNames).toHaveLength(99);
  expect(new Set(ownerNames.map(ingredientKey)).size).toBe(99);
  const master=[{id:'mix',name:'Cardamom Mix',unit:'g'},{id:'bags',name:'Green Tea Bag',unit:'nos'}];
  const {rows,retained}=ownerRoster(master);
  expect(rows.filter(r=>r.item).map(r=>r.item?.id)).toEqual(['bags']);
  expect(retained).toEqual([master[0]]);
  expect(rows.find(r=>r.name==='Cardamom')).toMatchObject({canDraft:false,item:undefined});
  expect(rows.find(r=>r.name==='Gas')?.canDraft).toBe(false);
  expect(rows.find(r=>r.name==='Jumbo Bread')?.canDraft).toBe(true);
});
it('uses spelling aliases without substituting related products',()=>{
  for(const [a,b] of [['CORRIANDER','Coriander'],['GREEN TEA BAGS','Green Tea Bag'],
    ['NON-VEG PATTY','Non Veg Patty'],['STAWBERRY SYRUP','Strawberry Syrup'],
    ['TANDOORI MAYONNAISE','Tandoori Mayo'],['TARO PRIMIX','Taro Premix'],
    ['DECOTION','Decoction'],['BOILED TAPPICOA','Boiled Tapioca']])
    expect(ingredientKey(a)).toBe(ingredientKey(b));
  for(const [a,b] of [['Pepper','Black Pepper'],['Masala Tea Powder','Masala Mix'],
    ['Cheese','Cheese Slice'],['Oreo Cookies','Oreo Biscuits'],['Peri Peri Masala','Peri Peri Seasoning']])
    expect(ingredientKey(a)).not.toBe(ingredientKey(b));
});
it('rejects competing IDs and inactive matches and avoids duplicate alias registration',()=>{
  const ing={id:'one',name:'Taro Premix',unit:'g'};
  const draft={ingredients:[['','TARO PRIMIX','g','NEW','','']],purchases:[]};
  const run=(m:object[])=>planImport(draft,m,[],[],'b','u','2026-12-17T10:00:00Z');
  expect(()=>run([ing])).toThrow(/Nothing new/);
  expect(()=>run([{...ing,active:false}])).toThrow(/ID and name/);
  expect(()=>run([ing,{...ing,id:'two',name:'Taro Primix'}])).toThrow(/ID and name/);
  draft.ingredients[0][0]='other';
  expect(()=>run([ing])).toThrow(/ID and name/);
});
