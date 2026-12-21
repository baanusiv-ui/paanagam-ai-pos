import catalog from './product-images.json' with {type:'json'};
// Only release-reviewed SKU bindings belong here. Archive names never authorize publication.
const approved=new Set();
export function productImages(sku){
 const entry=catalog.find(x=>x.sku===sku);
 if(!entry||!approved.has(sku))return {icon:null,imageUrl:''};
 return {icon:'icons/'+entry.png,imageUrl:'https://96degree.co.in/images/menu/'+entry.jpg};
}
