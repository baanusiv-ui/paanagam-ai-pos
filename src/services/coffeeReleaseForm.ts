// Kitchen-facing calculations only; the server still validates all physical
// confirmations, current FIFO stock, the exact recipe and the signed review.
const round=(n:number)=>Number(n.toFixed(6));
const qty=(n:number)=>Number.isFinite(n)&&n>0&&Number(n.toFixed(6))===n;
export function coffeeBatchCalculation(powder:string,actual:string,preparedCups="0"){
 const grams=Number(powder),bulkMl=Number(actual),pending=Number(preparedCups),validPending=Number.isSafeInteger(pending)&&pending>=0&&pending<=50,measuredMl=actual.trim()?round(bulkMl+pending*20):0;
 if(!qty(grams)||grams>20000)return {grams:0,waterMl:0,expectedMl:0,expectedCups:0,expectedBulkMl:0,actualCups:0,remainderMl:0,pendingCups:0,bulkCups:0,actualYieldMl:0,error:'Enter the powder weight in grams.'};
 const waterMl=round(grams*5),expectedMl=round(grams*3.2),expectedCups=Math.floor(expectedMl/20),expectedBulkMl=validPending?Math.max(0,round(expectedMl-pending*20)):0;
 const actualCups=qty(measuredMl)?Math.floor(measuredMl/20):0;
 const remainderMl=qty(measuredMl)?round(measuredMl-actualCups*20):0;
 const error=!validPending?'Enter a whole number of prepared unpaid cups (0–50).':!actual.trim()||!Number.isFinite(bulkMl)||bulkMl<0||round(bulkMl)!==bulkMl||!qty(measuredMl)?'Enter the actual measured decoction still in the container.':
  measuredMl>expectedMl?'Measured output exceeds the approved recipe yield; recheck the measurement.':
  measuredMl<20?'At least 20 ml is needed for one coffee.':'';
 return {grams,waterMl,expectedMl,expectedCups,expectedBulkMl,actualCups,remainderMl,pendingCups:validPending?pending:0,bulkCups:qty(bulkMl)?Math.floor(bulkMl/20):0,actualYieldMl:qty(measuredMl)?measuredMl:0,error};
}
export function coffeeLocalPreparationTime(now=new Date()){
 return new Date(now.getTime()+330*60*1000).toISOString().slice(0,16);
}
export function coffeePreparationUtc(localIst:string){
 if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(localIst))return '';
 const day=new Date(localIst+(localIst.length===16?':00':'')+'+05:30');
 if(!Number.isFinite(day.getTime())||coffeeLocalPreparationTime(day)!==localIst.slice(0,16))return '';
 return day.toISOString();
}
export function coffeeExpiryFromPreparation(localIst:string){
 const utc=coffeePreparationUtc(localIst);return utc?new Date(Date.parse(utc)+48*3600000).toISOString():'';
}
