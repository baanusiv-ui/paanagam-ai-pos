import assets from './catalogue-assets.json' with {type:'json'};
// The archive binds POS IDs explicitly. Never infer a match from a title or keypad.
export function productImages(sku,productId){
 const entry=assets.find(x=>x.status==='bound'&&x.productId===productId);
 if(!entry || (sku && sku!==entry.sku && sku!==productId))return {icon:null,imageUrl:''};
 return {icon:'icons/'+entry.icon,imageUrl:''};
}
export function withOfflineImages(state){
 return {...state,products:state.products.map(p=>{
  const {icon}=productImages(p.sku,p.id);
  return icon?{...p,imageUrl:icon}:p;
 })};
}
