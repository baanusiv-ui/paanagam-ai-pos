import catalog from './product-images.json' with {type:'json'};
// Only release-reviewed SKU bindings belong here. Archive names never authorize publication.
const approved=new Set();
export function productImages(sku,productId){
 // Owner approved this exact photo for the existing POS product ID on 29 Dec 2026.
 // The URL is only projected for already approved public, available products.
 if(productId==='prod_filter_kaapi')return {icon:null,imageUrl:'https://96degree.co.in/images/menu/filter_coffee_web.jpg'};
 const entry=catalog.find(x=>x.sku===sku);
 if(!entry||!approved.has(sku))return {icon:null,imageUrl:''};
 return {icon:'icons/'+entry.png,imageUrl:'https://96degree.co.in/images/menu/'+entry.jpg};
}
