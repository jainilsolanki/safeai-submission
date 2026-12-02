import type { KpiBundle, UsageRecord } from "./types";
import { validateDateRange, type DateRange } from "./date-range";

// Alert thresholds apply to the selected range versus the prior equal-length range.
export const KPI_CONFIG = {
  minimumValidDayFraction: 0.85,
  errorRateRelativeIncrease: 0.2, errorRateAbsoluteIncrease: 0.005,
  p95RelativeIncrease: 0.15, p95AbsoluteIncreaseMs: 25,
  costRelativeIncrease: 0.15, costAbsoluteIncreaseUsdPerDay: 10,
} as const;
const DAY=86400000;
const shift=(date:string,days:number)=>new Date(Date.parse(`${date}T00:00:00Z`)+days*DAY).toISOString().slice(0,10);
const average=(xs:number[])=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
const sum=(xs:number[])=>xs.reduce((a,b)=>a+b,0);
const pct=(errors:number,requests:number)=>requests?errors/requests:0;
const validDays=(rows:UsageRecord[],predicate:(r:UsageRecord)=>boolean=()=>true)=>new Set(rows.filter(predicate).map(r=>r.date)).size;
const labelDate=(date:string)=>new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"});
function periodLabel(from:string,to:string){const a=new Date(`${from}T00:00:00Z`),b=new Date(`${to}T00:00:00Z`);return a.getUTCMonth()===b.getUTCMonth()?`${labelDate(from)}–${b.getUTCDate()}`:`${labelDate(from)}–${labelDate(to)}`;}

export function calculateKpis(records:UsageRecord[],issues:{type:string;service?:string;date?:string}[]=[],selectedService?:string,selectedRange?:DateRange):KpiBundle{
  const latestDate=records.map(r=>r.date).sort().at(-1)??"";
  const resolved=selectedRange?{ok:true as const,range:selectedRange}:validateDateRange(null,null,records);
  const range=resolved.ok?resolved.range:{from:latestDate,to:latestDate,dataFrom:latestDate,dataTo:latestDate,length:1,priorFrom:null,priorTo:null,hasPrior:false};
  const scoped=selectedService&&selectedService!=="all"?records.filter(r=>r.service===selectedService):records;
  const inRange=(from:string,to:string)=>(rows:UsageRecord[])=>rows.filter(r=>r.date>=from&&r.date<=to);
  const current=inRange(range.from,range.to)(scoped);
  const prior=range.hasPrior?inRange(range.priorFrom!,range.priorTo!)(scoped):[];
  const comparison=range.hasPrior?{from:range.from,to:range.to,priorFrom:range.priorFrom!,priorTo:range.priorTo!,length:range.length,within:false}
    :range.length>=14?{from:shift(range.to,-6),to:range.to,priorFrom:shift(range.to,-13),priorTo:shift(range.to,-7),length:7,within:true}:null;
  const compareCurrent=comparison?inRange(comparison.from,comparison.to)(scoped):[];
  const comparePrior=comparison?inRange(comparison.priorFrom,comparison.priorTo)(scoped):[];
  const required=comparison?Math.ceil(comparison.length*KPI_CONFIG.minimumValidDayFraction):Infinity;
  const enough=(rows:UsageRecord[],predicate:(r:UsageRecord)=>boolean=()=>true)=>validDays(rows,predicate)>=required;
  const weighted=(rows:UsageRecord[])=>pct(sum(rows.map(r=>r.errors)),sum(rows.map(r=>r.requests)));
  const errorCurrent=weighted(current),errorPrior=range.hasPrior?weighted(prior):null;
  const costCurrent=sum(current.filter(r=>r.cost_usd>=0).map(r=>r.cost_usd));
  const costPrior=range.hasPrior?sum(prior.filter(r=>r.cost_usd>=0).map(r=>r.cost_usd)):null;
  const services=[...new Set(scoped.map(r=>r.service))].sort(),attention:KpiBundle["attention"]=[];
  const serviceRows=services.map(service=>{
    const now=current.filter(r=>r.service===service),before=prior.filter(r=>r.service===service);
    const compNow=compareCurrent.filter(r=>r.service===service),compBefore=comparePrior.filter(r=>r.service===service);
    const rateNow=weighted(compNow),rateBefore=weighted(compBefore);
    const pNow=compNow.map(r=>r.p95_ms).filter((v):v is number=>v!==null),pBefore=compBefore.map(r=>r.p95_ms).filter((v):v is number=>v!==null);
    const costsNow=compNow.filter(r=>r.cost_usd>=0).map(r=>r.cost_usd),costsBefore=compBefore.filter(r=>r.cost_usd>=0).map(r=>r.cost_usd);
    const errorWorse=!!comparison&&enough(compNow,r=>r.requests>0)&&enough(compBefore,r=>r.requests>0)&&rateNow-rateBefore>=KPI_CONFIG.errorRateAbsoluteIncrease&&rateNow>=rateBefore*(1+KPI_CONFIG.errorRateRelativeIncrease);
    const pNowAvg=average(pNow),pBeforeAvg=average(pBefore);
    const pWorse=!!comparison&&enough(compNow,r=>r.p95_ms!==null)&&enough(compBefore,r=>r.p95_ms!==null)&&pNowAvg!==null&&pBeforeAvg!==null&&pNowAvg-pBeforeAvg>=KPI_CONFIG.p95AbsoluteIncreaseMs&&pNowAvg>=pBeforeAvg*(1+KPI_CONFIG.p95RelativeIncrease);
    const dailyCostNow=sum(costsNow)/Math.max(validDays(compNow,r=>r.cost_usd>=0),1),dailyCostBefore=sum(costsBefore)/Math.max(validDays(compBefore,r=>r.cost_usd>=0),1);
    const costWorse=!!comparison&&enough(compNow,r=>r.cost_usd>=0)&&enough(compBefore,r=>r.cost_usd>=0)&&dailyCostNow-dailyCostBefore>=KPI_CONFIG.costAbsoluteIncreaseUsdPerDay&&dailyCostNow>=dailyCostBefore*(1+KPI_CONFIG.costRelativeIncrease);
    const errorBetter=!!comparison&&enough(compNow,r=>r.requests>0)&&enough(compBefore,r=>r.requests>0)&&rateBefore-rateNow>=KPI_CONFIG.errorRateAbsoluteIncrease&&rateNow<=rateBefore*(1-KPI_CONFIG.errorRateRelativeIncrease);
    const pBetter=!!comparison&&enough(compNow,r=>r.p95_ms!==null)&&enough(compBefore,r=>r.p95_ms!==null)&&pNowAvg!==null&&pBeforeAvg!==null&&pBeforeAvg-pNowAvg>=KPI_CONFIG.p95AbsoluteIncreaseMs&&pNowAvg<=pBeforeAvg*(1-KPI_CONFIG.p95RelativeIncrease);
    const costBetter=!!comparison&&enough(compNow,r=>r.cost_usd>=0)&&enough(compBefore,r=>r.cost_usd>=0)&&dailyCostBefore-dailyCostNow>=KPI_CONFIG.costAbsoluteIncreaseUsdPerDay&&dailyCostNow<=dailyCostBefore*(1-KPI_CONFIG.costRelativeIncrease);
    const reasons:string[]=[],comparisonLabel=comparison?(comparison.within?"last 7d vs prior 7d within range":`${periodLabel(comparison.from,comparison.to)} vs ${periodLabel(comparison.priorFrom,comparison.priorTo)}`):"";
    if(errorWorse)reasons.push(`error rate ${(rateBefore*100).toFixed(1)}% → ${(rateNow*100).toFixed(1)}% (${comparisonLabel})`);
    if(pWorse)reasons.push(`p95 ${(pBeforeAvg as number).toFixed(0)} → ${(pNowAvg as number).toFixed(0)} ms (${comparisonLabel})`);
    if(costWorse)reasons.push(`daily cost $${dailyCostBefore.toFixed(2)} → $${dailyCostNow.toFixed(2)} (${comparisonLabel})`);
    if(reasons.length)attention.push({service,severity:Number(((rateNow-rateBefore)/Math.max(rateBefore,0.0001)+(pWorse&&pBeforeAvg?pNowAvg!/pBeforeAvg:0)+(costWorse&&dailyCostBefore?dailyCostNow/dailyCostBefore:0)).toFixed(2)),reason:reasons.join("; ")});
    const rowCost=sum(now.filter(r=>r.cost_usd>=0).map(r=>r.cost_usd));
    const trend:KpiBundle["services"][number]["trend"]=!comparison?"none":errorWorse||pWorse||costWorse?"up":errorBetter||pBetter||costBetter?"down":"stable";
    return{service,requests:sum(now.map(r=>r.requests)),errorRate:weighted(now),p95:average(now.map(r=>r.p95_ms).filter((v):v is number=>v!==null)),cost:rowCost,trend};
  });
  attention.sort((a,b)=>b.severity-a.severity);
  const excludedNegativeCount=issues.filter(i=>i.type==="negative-cost"&&(!selectedService||selectedService==="all"||i.service===selectedService)&&i.date!>=range.from&&i.date!<=range.to).length;
  return{latestDate,range,attention,attentionMessage:!comparison?"Not enough history in this range to compare":null,errorRate:{selected:errorCurrent,prior:errorPrior},cost:{selected:costCurrent,prior:costPrior,excludedNegativeCount},services:serviceRows,daily:scoped.sort((a,b)=>a.date.localeCompare(b.date))};
}
