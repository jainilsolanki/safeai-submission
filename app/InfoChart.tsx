"use client";

import { useState } from "react";
import { buildChartSummary, findSustainedOnset, isChartAnomaly, isMetricTriggered, type ChartMetric } from "@/lib/chart-summary";
import { KPI_CONFIG } from "@/lib/kpis";
import type { DataIssue, KpiBundle, UsageRecord } from "@/lib/types";

type Metric="errorRate"|"p95_ms"|"requests"|"cost_usd";
type Tip={date:string;main:string;metrics:string;flags:string[];left:string;top:string};
const labels:Record<Metric,string>={errorRate:"Error rate",p95_ms:"p95 latency",requests:"Requests",cost_usd:"Cost"};
const rate=(n:number)=>`${(n*100).toFixed(1)}%`;
const money=(n:number)=>`$${n.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}`;
const dateShift=(date:string,days:number)=>new Date(Date.parse(`${date}T00:00:00Z`)+days*86400000).toISOString().slice(0,10);
const dateLabel=(date:string)=>new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"});
const median=(values:number[])=>{const a=[...values].sort((x,y)=>x-y);return a.length?(a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2):null;};
const average=(values:number[])=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
const niceStep=(target:number)=>{if(!Number.isFinite(target)||target<=0)return 1;const p=10**Math.floor(Math.log10(target)),f=target/p;return(f<=1?1:f<=2?2:f<=5?5:10)*p;};
const issueId=(issue:DataIssue,index:number)=>`data-issue-${issue.type}-${issue.date??""}-${issue.service??""}-${index}`.replace(/[^a-z0-9-]/gi,"-");

export default function InfoChart({records,issues,kpis,latestDate,from,to,service,metric,onGapClick}:{records:UsageRecord[];issues:DataIssue[];kpis:KpiBundle;latestDate:string;from:string;to:string;service:string;metric:Metric;onGapClick:(issue:DataIssue,index:number)=>void}){
  const[tip,setTip]=useState<Tip|null>(null);
  const rows=service==="all"?records:records.filter(r=>r.service===service);
  const missingDates=issues.filter(i=>i.type==="missing-day"&&(service==="all"||i.service===service)).map(i=>i.date!).filter(Boolean);
  const dateSet=[...rows.map(r=>r.date),...missingDates,latestDate].sort(),first=dateSet[0]??latestDate;
  const firstTime=Date.parse(`${first}T00:00:00Z`),lastTime=Date.parse(`${latestDate}T00:00:00Z`);
  const days=Array.from({length:Math.max(1,Math.round((lastTime-firstTime)/86400000)+1)},(_,i)=>new Date(firstTime+i*86400000).toISOString().slice(0,10));
  const points=days.map(date=>{
    const dayRows=rows.filter(r=>r.date===date),dayIssues=issues.filter(i=>i.date===date&&(service==="all"||i.service===service));
    const requests=dayRows.reduce((s,r)=>s+r.requests,0),errors=dayRows.reduce((s,r)=>s+r.errors,0),errorRate=requests?errors/requests:null;
    const p95=median(dayRows.map(r=>r.p95_ms).filter((v):v is number=>v!==null));
    const validCost=dayRows.filter(r=>r.cost_usd>=0),cost=validCost.length?validCost.reduce((s,r)=>s+r.cost_usd,0):null;
    const negative=dayRows.filter(r=>r.cost_usd<0).reduce((s,r)=>s+r.cost_usd,0);
    const value=metric==="errorRate"?(errorRate===null?null:errorRate*100):metric==="p95_ms"?p95:metric==="requests"?(dayRows.length?requests:null):cost;
    const flags:string[]=[];
    if(dayIssues.some(i=>i.type==="negative-cost"))flags.push("excluded: negative cost");
    if(dayIssues.some(i=>i.type==="null-p95"))flags.push("p95 missing");
    if(dayIssues.some(i=>i.type==="missing-day"))flags.push("missing record");
    return{date,requests,errorRate,p95,cost,negative,value,flags};
  });
  const range=kpis.range,baseFrom=range.hasPrior?range.priorFrom!:range.from;
  const baseTo=range.hasPrior?range.priorTo!:dateShift(range.from,Math.min(6,range.length-1));
  const baseline=median(points.filter(p=>p.date>=baseFrom&&p.date<=baseTo&&p.value!==null).map(p=>p.value as number));
  const comparePeriod=range.hasPrior?{from:range.priorFrom!,to:range.priorTo!}:range.length>=14?{from:dateShift(range.to,-13),to:dateShift(range.to,-7)}:null;
  const comparisonRows=comparePeriod?rows.filter(r=>r.date>=comparePeriod.from&&r.date<=comparePeriod.to):[];
  const compareRequests=comparisonRows.reduce((s,r)=>s+r.requests,0),compareErrors=comparisonRows.reduce((s,r)=>s+r.errors,0);
  const previousError=compareRequests?compareErrors/compareRequests:null;
  const previousP95=average(comparisonRows.map(r=>r.p95_ms).filter((v):v is number=>v!==null));
  const previousCost=sumDailyCost(comparisonRows);
  const attention=kpis.attention.find(a=>a.service===service),isTriggered=isMetricTriggered(attention?.reason,metric);
  const absoluteErrorLevel=previousError===null?null:Math.max(previousError*100*(1+KPI_CONFIG.errorRateRelativeIncrease),previousError*100+KPI_CONFIG.errorRateAbsoluteIncrease*100);
  const metricAlertLevel=metric==="errorRate"?absoluteErrorLevel:metric==="p95_ms"&&previousP95!==null?Math.max(previousP95*(1+KPI_CONFIG.p95RelativeIncrease),previousP95+KPI_CONFIG.p95AbsoluteIncreaseMs):metric==="cost_usd"&&previousCost!==null?Math.max(previousCost*(1+KPI_CONFIG.costRelativeIncrease),previousCost+KPI_CONFIG.costAbsoluteIncreaseUsdPerDay):null;
  const alertLevel=isTriggered?metricAlertLevel:null;
  const values=points.map(p=>p.value).filter((v):v is number=>v!==null),rawMax=Math.max(...values,baseline??0,alertLevel??0),rawMin=Math.min(...values,baseline??0,0);
  const step=metric==="errorRate"?1:metric==="requests"?100000:metric==="cost_usd"?50:niceStep((rawMax-rawMin)/4),min=0,max=Math.max(step,Math.ceil(rawMax/step)*step);
  const W=900,H=300,L=76,R=18,T=24,B=42,PW=W-L-R,PH=H-T-B;
  const x=(i:number)=>L+(points.length<2?0:i*PW/(points.length-1)),y=(v:number)=>T+(max-v)/(max-min)*PH;
  const ticks=Array.from({length:Math.round((max-min)/step)+1},(_,i)=>max-i*step);
  const fromIndex=Math.max(0,days.findIndex(d=>d>=from)),toIndex=Math.max(fromIndex,days.findIndex(d=>d>=to)),dayWidth=points.length>1?PW/(points.length-1):PW;
  const shadeWidth=Math.max(0,Math.min(L+PW,x(toIndex)+dayWidth)-x(fromIndex));
  const format=(v:number)=>metric==="errorRate"?`${v.toFixed(1)}%`:metric==="p95_ms"?`${v.toFixed(0)} ms`:metric==="requests"?v>=1000?`${Math.round(v/1000)}K`:Math.round(v).toString():`$${Math.round(v)}`;
  const gaps=issues.map((issue,index)=>({issue,index})).filter(({issue})=>{
    if(!issue.date||(service!=="all"&&issue.service!==service))return false;
    if(issue.type==="missing-day")return !rows.some(r=>r.date===issue.date);
    if(metric==="cost_usd"&&issue.type==="negative-cost")return service==="all"||!rows.some(r=>r.date===issue.date&&r.cost_usd>=0);
    if(metric==="p95_ms"&&issue.type==="null-p95")return service==="all"||!rows.some(r=>r.date===issue.date&&r.p95_ms!==null);
    return false;
  });
  const pastThreshold=(p:typeof points[number])=>p.value!==null&&alertLevel!==null&&p.value>=alertLevel;
  const anomaly=(p:typeof points[number])=>isChartAnomaly(p.value,baseline,alertLevel,isTriggered);
  const onsetIndex=isTriggered?findSustainedOnset(points,baseFrom,to,alertLevel):-1;
  const segments:string[][]=[];let segment:string[]=[];
  points.forEach((p,i)=>{if(p.value===null){if(segment.length)segments.push(segment);segment=[];}else segment.push(`${x(i)},${y(p.value)}`);});if(segment.length)segments.push(segment);
  const pos=(px:number,py:number)=>({left:`${Math.max(18,Math.min(82,px/W*100))}%`,top:`${Math.max(14,py/H*100)}%`});
  const pointInfo=(p:typeof points[number])=>{
    const ratio=p.value!==null&&baseline!==null&&baseline>0?`${(p.value/baseline).toFixed(1)}× baseline`:"no non-zero baseline";
    const metrics=`${p.requests.toLocaleString()} requests · ${p.errorRate===null?"—":rate(p.errorRate)} error rate · ${p.p95===null?"—":`${p.p95.toFixed(0)} ms`} p95 · ${p.cost===null?"—":money(p.cost)} cost${p.negative<0?` (excluded −${money(Math.abs(p.negative))})`:""}`;
    const flags=[...p.flags];if(anomaly(p))flags.push(alertLevel!==null&&p.value!>=alertLevel?"flagged: worsening threshold":"flagged: >2× baseline");
    return{date:dateLabel(p.date),main:`${labels[metric]}: ${p.value===null?"missing":format(p.value)} · ${ratio}`,metrics,flags};
  };
  const shade=buildChartSummary(kpis,records,service,metric);
  const baselineMedian=median(points.filter(p=>p.date>=baseFrom&&p.date<=baseTo&&p.value!==null).map(p=>p.value as number));
  const baselineLabel=`Baseline ${baselineMedian===null?"—":format(baselineMedian)}`;
  const summaryText=`${shade.label}${baselineLabel?` · ${baselineLabel}`:""}${isTriggered&&onsetIndex>=0?` · Rising since ${dateLabel(points[onsetIndex].date)}`:""}${isTriggered&&alertLevel!==null?` · Alert ${format(alertLevel)}`:""}`;
  const gapInfo=(issue:DataIssue)=>{
    const d=dateLabel(issue.date!),row=records.find(r=>r.date===issue.date&&r.service===issue.service);
    if(issue.type==="negative-cost")return{date:d,main:`Cost −${money(Math.abs(row?.cost_usd??0))} excluded (unresolved adjustment)`,metrics:"See Data notes for details.",flags:["excluded: negative cost"]};
    if(issue.type==="null-p95")return{date:d,main:"p95 latency missing (null)",metrics:"See Data notes for details.",flags:["p95 missing"]};
    return{date:d,main:`${issue.service??"Service"} record missing`,metrics:"See Data notes for details.",flags:["missing record"]};
  };
  const shown=new Set([0,Math.floor((days.length-1)/4),Math.floor((days.length-1)/2),Math.floor(3*(days.length-1)/4),days.length-1]);
  const showTip=(details:Omit<Tip,"left"|"top">,px:number,py:number)=>setTip({...details,...pos(px,py)});
  return <><div className="chart-frame"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${service==="all"?"All services":service} daily ${labels[metric]} chart. ${summaryText}`} className="chart">
    <rect className="chart-window" x={x(fromIndex)} y={T} width={shadeWidth} height={PH}/>
    {ticks.map((v,i)=><g key={i}><line className="chart-grid" x1={L} x2={L+PW} y1={y(v)} y2={y(v)}/><text className="chart-tick" x={L-10} y={y(v)+4} textAnchor="end">{format(v)}</text></g>)}
    <line className="chart-axis" x1={L} x2={L} y1={T} y2={T+PH}/><line className="chart-axis" x1={L} x2={L+PW} y1={T+PH} y2={T+PH}/>
    {baseline!==null&&<line className="chart-baseline" x1={L} x2={L+PW} y1={y(baseline)} y2={y(baseline)}/>}
    {isTriggered&&alertLevel!==null&&<line className="chart-threshold" x1={L} x2={L+PW} y1={y(alertLevel)} y2={y(alertLevel)}/>}
    {segments.map((pts,i)=><polyline className="chart-line" key={i} points={pts.join(" ")}/>)}
    {points.map((p,i)=>{if(p.value===null)return null;const info=pointInfo(p),show=()=>showTip(info,x(i),y(p.value!));return <circle key={p.date} className={`chart-dot${anomaly(p)?" accent":""}`} cx={x(i)} cy={y(p.value)} r="3.5" tabIndex={0} role="img" aria-label={`${info.date}; ${info.main}; ${info.metrics}${info.flags.length?`; ${info.flags.join(", ")}`:""}`} onPointerEnter={show} onPointerLeave={()=>setTip(null)} onFocus={show} onBlur={()=>setTip(null)}/>;})}
    {gaps.map(({issue,index})=>{const i=days.indexOf(issue.date!);if(i<0)return null;const info=gapInfo(issue),show=()=>showTip(info,x(i),T+PH);return <circle className="chart-gap-marker" key={issueId(issue,index)} cx={x(i)} cy={T+PH} r="5" role="button" tabIndex={0} aria-label={`${info.date}; ${info.main}`} onPointerEnter={show} onPointerLeave={()=>setTip(null)} onFocus={show} onBlur={()=>setTip(null)} onClick={()=>{setTip(null);onGapClick(issue,index);}} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setTip(null);onGapClick(issue,index);}}}/>;})}
    {points.map((p,i)=>shown.has(i)?<text className="chart-date" key={p.date} x={x(i)} y={H-10} textAnchor="middle">{p.date.slice(5)}</text>:null)}
  </svg>{tip&&<div role="tooltip" className="chart-tooltip" style={{left:tip.left,top:tip.top}}><strong>{tip.date}</strong><span>{tip.main}</span><small>{tip.metrics}</small>{tip.flags.length>0&&<small className="tooltip-flags">{tip.flags.join(" · ")}</small>}</div>}</div><p className="chart-summary-row">{summaryText}</p>{gaps.length>0&&<p className="gap-legend">Gaps = missing or excluded values ({gaps.length}), see Data notes.</p>}</>;
}

function sumDailyCost(rows:UsageRecord[]){return rows.filter(r=>r.cost_usd>=0).reduce((s,r)=>s+r.cost_usd,0)/Math.max(new Set(rows.filter(r=>r.cost_usd>=0).map(r=>r.date)).size,1);}
