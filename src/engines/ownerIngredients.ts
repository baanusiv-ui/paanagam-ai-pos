// Owner-supplied names are a review list, never a stock or recipe seed.
export const ownerNames = `Apple
Banana
Black Pepper
Boiled Tapioca
Burger Bun
Burger Sauce
Butter
Butterscotch Icecream
Cabbage
Capsicum
Cardamom
Carrot
Cheese
Cheese Sauce
Cheese Slice
Chicken
Chilli Flakes
Chilli Powder
Chocolate Icecream
Chocolate Spread
Chocolate Syrup
Coffee Powder
Corn Flour
Coriander
Cucumber
Dark Compound
Decoction
Dry Fruits
Egg
Frozen Chicken Momos
Frozen Corn
Frozen Corn-Cheese Momos
Frozen French Fries
Frozen Mushroom Momos
Frozen Paneer Momos
Frozen Smileys
Frozen Veg Momos
Frozen Veg Nuggets
Garlic Paste
Gas
Ginger
Ginger Garlic Paste
Green Apple Syrup
Green Tea Bag
Honey
Ice Cubes
Jumbo Bread
KitKat
Lemon
Lemon Mint Syrup
Lotus Biscoff Biscuits
Maggi
Mango Syrup
Masala Tea Powder
Mayonnaise
Mexican Cheese Sauce
Milk
Milo Powder
Momo Chutney
Mozzarella Cheese
MTR Badam Powder
Mushroom
Musk Melon
Non Veg Patty
Nutella
Oil
Onion
Oregano
Oreo Biscuits
Oreo Cookies
Paneer
Pepper
Peri Peri Masala
Peri Peri Mayonnaise
Peri Peri Seasoning
Pine Apple Syrup
Pineapple
Pizza Base
Pizza Sauce
Rosemilk Syrup
Salt
Schezwan Sauce
Soda Water
Sprite
Strawberry Syrup
Strawberry Icecream
Sugar
Tandoori Mayo
Taro Premix
Tea Powder
Tomato
Tomato Sauce
Turmeric
Vanilla Ice Cream
Veg Patty
Waffle Premix
Water
Watermelon
Whipping Cream`.split('\n');

const spelling = new Map([
  ['boiledtappicoa','boiledtapioca'], ['corriander','coriander'], ['decotion','decoction'],
  ['stawberrysyrup','strawberrysyrup'], ['tandoorimayonnaise','tandoorimayo'], ['taroprimix','taropremix'],
]);

export function ingredientKey(name:string) {
  const key=name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu,'')
    .replace(/^(green|jasmine|peppermint)teabags$/, '$1teabag');
  return spelling.get(key) ?? key;
}

const decisions = new Map([
  ['cardamom','Confirm whole cardamom versus Cardamom Mix'],
  ['masalateapowder','Confirm blend versus Masala Mix and Tea Powder'],
  ['cheese','Identify type separately from Cheese Slice, Sauce and Mozzarella'],
  ['pepper','Confirm whether distinct from Black Pepper'],
  ['oreobiscuits','Check pack and SKU against Oreo Cookies'],
  ['oreocookies','Check pack and SKU against Oreo Biscuits'],
  ['periperimasala','Check blend against Peri Peri Seasoning'],
  ['periperiseasoning','Check blend against Peri Peri Masala'],
  ['boiledtapioca','Confirm purchased item or prepared batch with yield'],
  ['decoction','Confirm purchased item or prepared batch with yield'],
  ['gas','Review as fuel overhead to avoid double counting energy'],
]);

type Master={id:string;name:string;active?:boolean;unit:string;storageUnit?:string};
export function ownerRoster(master:Master[]) {
  const requested=new Set(ownerNames.map(ingredientKey));
  const rows=ownerNames.map(name=>{
    const key=ingredientKey(name);
    const hits=master.filter(m=>ingredientKey(m.name)===key);
    const item=hits.length===1&&hits[0].active!==false?hits[0]:undefined;
    const reason=hits.length>1?'Duplicate names · verify IDs':hits.length&&!item?'Inactive · verify status':
      item?'':decisions.get(key)??'Confirm storage unit';
    return {name,item,reason,canDraft:!hits.length&&!decisions.has(key),
      needsDecision:!hits.length&&decisions.has(key)&&key!=='gas'};
  });
  return {rows,retained:master.filter(m=>!requested.has(ingredientKey(m.name)))};
}
