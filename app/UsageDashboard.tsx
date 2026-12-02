"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import ServiceTable from "./ServiceTable";
import { filterIssues, filterServices, filterTableServices } from "@/lib/search";
import type { DataIssue, KpiBundle, UsageRecord } from "@/lib/types";
import InformativeChart from "./InfoChart";

type ResponseData={records:UsageRecord[];issues:DataIssue[];kpis:KpiBundle};
type Metric="errorRate"|"p95_ms"|"requests"|"cost_usd";
const metricLabels:Record<Metric,string>={errorRate:"Error rate",p95_ms:"p95 latency",requests:"Requests",cost_usd:"Cost"};
const money=(n:number)=>`$${n.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}`;
const rate=(n:number)=>`${(n*100).toFixed(2)}%`;
const shiftDate=(date:string,days:number)=>new Date(Date.parse(`${date}T00:00:00Z`)+days*86400000).toISOString().slice(0,10);
const median=(values:number[])=>{const a=[...values].sort((x,y)=>x-y);return a.length?(a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2):null;};
const niceStep=(target:number)=>{if(!Number.isFinite(target)||target<=0)return 1;const power=10**Math.floor(Math.log10(target)),fraction=target/power;return(fraction<=1?1:fraction<=2?2:fraction<=5?5:10)*power;};
const issueId=(issue:DataIssue,index:number)=>`data-issue-${issue.type}-${issue.date??""}-${issue.service??""}-${index}`.replace(/[^a-z0-9-]/gi,"-");
const shortDate=(date:string)=>new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"});
const periodLabel=(from:string,to:string)=>{const a=new Date(`${from}T00:00:00Z`),b=new Date(`${to}T00:00:00Z`);return a.getUTCMonth()===b.getUTCMonth()?`${shortDate(from)}–${b.getUTCDate()}`:`${shortDate(from)}–${shortDate(to)}`;};

function Chart({records,issues,latestDate,from,to,service,metric,onGapClick}:{records:UsageRecord[];issues:DataIssue[];latestDate:string;from:string;to:string;service:string;metric:Metric;onGapClick:(issue:DataIssue,index:number)=>void}){
  const[hoveredGap,setHoveredGap]=useState<{text:string;left:number;top:number}|null>(null);
  const chartRecords=service==="all"?records:records.filter(r=>r.service===service);
  const issueDates=issues.filter(i=>i.type==="missing-day"&&(service==="all"||i.service===service)).map(i=>i.date!).filter(Boolean);
  const allDates=[...chartRecords.map(r=>r.date),...issueDates,latestDate].sort(),first=allDates[0]??latestDate;
  const start=Date.parse(`${first}T00:00:00Z`),end=Date.parse(`${latestDate}T00:00:00Z`);
  const days=Array.from({length:Math.max(1,Math.round((end-start)/86400000)+1)},(_,i)=>new Date(start+i*86400000).toISOString().slice(0,10));
  const points=days.map(date=>{
    const rows=chartRecords.filter(r=>r.date===date);let value:number|null=null;
    if(rows.length){
      if(metric==="errorRate"){const requests=rows.reduce((s,r)=>s+r.requests,0);value=requests?rows.reduce((s,r)=>s+r.errors,0)/requests*100:null;}
      if(metric==="p95_ms")value=median(rows.map(r=>r.p95_ms).filter((n):n is number=>n!==null));
      if(metric==="requests")value=rows.reduce((s,r)=>s+r.requests,0);
      if(metric==="cost_usd"){const valid=rows.filter(r=>r.cost_usd>=0);value=valid.length?valid.reduce((s,r)=>s+r.cost_usd,0):null;}
    }
    return{date,value};
  });
  const gapIssues=issues.map((issue,index)=>({issue,index})).filter(({issue})=>{
    if(!issue.date||(service!=="all"&&issue.service!==service))return false;
    if(issue.type==="missing-day")return !chartRecords.some(r=>r.date===issue.date);
    if(metric==="cost_usd"&&issue.type==="negative-cost")return service==="all"||!chartRecords.some(r=>r.date===issue.date&&r.cost_usd>=0);
    if(metric==="p95_ms"&&issue.type==="null-p95")return service==="all"||!chartRecords.some(r=>r.date===issue.date&&r.p95_ms!==null);
    return false;
  });
  const values=points.map(p=>p.value).filter((v):v is number=>v!==null),rawMax=Math.max(...values,0),rawMin=Math.min(...values,0);
  const step=niceStep((rawMax-rawMin)/4),min=rawMin<0?Math.floor(rawMin/step)*step:0,max=rawMax>0?Math.ceil(rawMax/step)*step:step;
  const W=900,H=300,L=76,R=18,T=24,B=42,PW=W-L-R,PH=H-T-B;
  const x=(i:number)=>L+(points.length<2?0:i*PW/(points.length-1)),y=(v:number)=>T+(max-v)/(max-min)*PH;
  const count=Math.round((max-min)/step)+1,ticks=Array.from({length:count},(_,i)=>max-i*step);
  const segments:string[][]=[];let segment:string[]=[];
  points.forEach((p,i)=>{if(p.value===null){if(segment.length)segments.push(segment);segment=[];}else segment.push(`${x(i)},${y(p.value)}`);});if(segment.length)segments.push(segment);
  const fromIndex=Math.max(0,days.findIndex(d=>d>=from)),toIndex=Math.max(fromIndex,days.findIndex(d=>d>=to)),dayWidth=points.length>1?PW/(points.length-1):PW;
  const shadeWidth=Math.max(0,Math.min(L+PW,x(toIndex)+dayWidth)-x(fromIndex));
  const fmt=(v:number)=>metric==="errorRate"?`${v.toFixed(v<1?2:1)}%`:metric==="p95_ms"?`${v.toFixed(0)} ms`:metric==="requests"?Math.round(v).toLocaleString():`$${v.toFixed(0)}`;
  const shown=new Set([0,Math.floor((days.length-1)/4),Math.floor((days.length-1)/2),Math.floor(3*(days.length-1)/4),days.length-1]);
  const tooltip=({issue}:typeof gapIssues[number])=>{
    const day=shortDate(issue.date!);
    if(issue.type==="negative-cost"){const amount=records.find(r=>r.date===issue.date&&r.service===issue.service)?.cost_usd??0;return `${day} · cost −$${Math.abs(amount).toFixed(2)} excluded (unresolved adjustment), see Data notes`;}
    if(issue.type==="null-p95")return `${day} · p95 latency missing (null), see Data notes`;
    return `${day} · ${issue.service??"Service"} value missing, see Data notes`;
  };
  return <><div className="chart-frame"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${service==="all"?"All services":service} daily ${metricLabels[metric]} chart`} className="chart">
    <rect className="chart-window" x={x(fromIndex)} y={T} width={shadeWidth} height={PH}/>
    {ticks.map((v,i)=><g key={i}><line className="chart-grid" x1={L} x2={L+PW} y1={y(v)} y2={y(v)}/><text className="chart-tick" x={L-10} y={y(v)+4} textAnchor="end">{fmt(v)}</text></g>)}
    <line className="chart-axis" x1={L} x2={L} y1={T} y2={T+PH}/><line className="chart-axis" x1={L} x2={L+PW} y1={T+PH} y2={T+PH}/>
    <text className="chart-unit" x={L} y={13}>{metric==="errorRate"?"Error rate (%)":metric==="p95_ms"?"Latency (ms)":metric==="requests"?"Requests per day":"Cost (USD per day)"}</text>
    {segments.map((pts,i)=><polyline className="chart-line" key={i} points={pts.join(" ")}/>)}
    {points.map((p,i)=>p.value===null?null:<circle className="chart-dot" key={p.date} cx={x(i)} cy={y(p.value)} r="3"><title>{`${p.date} · ${metricLabels[metric]}: ${fmt(p.value)}`}</title></circle>)}
    {gapIssues.map(marker=>{const i=days.indexOf(marker.issue.date!);if(i<0)return null;const show=()=>setHoveredGap({text:tooltip(marker),left:Math.max(16,Math.min(84,x(i)/W*100)),top:(T+PH)/H*100});return <circle className="chart-gap-marker" key={issueId(marker.issue,marker.index)} cx={x(i)} cy={T+PH} r="5" role="button" tabIndex={0} aria-label={tooltip(marker)} onPointerEnter={show} onPointerLeave={()=>setHoveredGap(null)} onFocus={show} onBlur={()=>setHoveredGap(null)} onClick={()=>{setHoveredGap(null);onGapClick(marker.issue,marker.index);}} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setHoveredGap(null);onGapClick(marker.issue,marker.index);}}}/>;})}
    {points.map((p,i)=>shown.has(i)?<text className="chart-date" key={p.date} x={x(i)} y={H-10} textAnchor="middle">{p.date.slice(5)}</text>:null)}
  </svg>{hoveredGap&&<div role="tooltip" className="chart-tooltip" style={{left:`${hoveredGap.left}%`,top:`${hoveredGap.top}%`}}>{hoveredGap.text}</div>}<span className="chart-window-label">Shaded · {from} to {to}</span></div>{gapIssues.length>0&&<p className="gap-legend">Gaps = missing or excluded values ({gapIssues.length}), see Data notes.</p>}</>;
}

export default function UsageDashboard({initialData,initialService,services}:{initialData:ResponseData;initialService:string;services:string[]}){
  const[ data,setData ]=useState(initialData),[selected,setSelected]=useState(initialService),[metric,setMetric]=useState<Metric>("errorRate"),[loading,setLoading]=useState(false),[fetchError,setFetchError]=useState<string|null>(null),[search,setSearch]=useState("");
  const notesRef=useRef<HTMLDetailsElement>(null);
  const[dateFrom,setDateFrom]=useState(initialData.kpis.range.from),[dateTo,setDateTo]=useState(initialData.kpis.range.to);
  const router=useRouter(),pathname=usePathname();
  const dataFrom=data.kpis.range.dataFrom,dataTo=data.kpis.range.dataTo;
  const defaultTo=dataTo,defaultFrom=shiftDate(dataTo,-6)<dataFrom?dataFrom:shiftDate(dataTo,-6);

  const updateFilters=async(service:string,from:string,to:string,history:"push"|"replace"="push")=>{
    if(from>to)return;
    setSelected(service);setDateFrom(from);setDateTo(to);if(service==="all")setMetric("errorRate");
    const params=new URLSearchParams(window.location.search);
    if(service==="all")params.delete("service");else params.set("service",service);
    params.set("from",from);params.set("to",to);
    router[history](`${pathname}?${params.toString()}`,{scroll:false});
    setLoading(true);setFetchError(null);
    try{const api=new URLSearchParams({service,from,to});const response=await fetch(`/api/usage?${api}`,{cache:"no-store"});const body=await response.json();if(!response.ok)throw new Error(body.error??"Unable to load usage data");setData(body);}
    catch(error){setFetchError(error instanceof Error?error.message:"Unable to load usage data. Try again.");}
    finally{setLoading(false);}
  };
  useEffect(()=>{
    const params=new URLSearchParams(window.location.search),current=params.get("service"),from=params.get("from"),to=params.get("to");
    const expectedService=initialService==="all"?null:initialService;
    if(current!==expectedService||from!==initialData.kpis.range.from||to!==initialData.kpis.range.to){
      if(expectedService)params.set("service",expectedService);else params.delete("service");
      params.set("from",initialData.kpis.range.from);params.set("to",initialData.kpis.range.to);
      router.replace(`${pathname}?${params.toString()}`,{scroll:false});
    }
  },[initialService,initialData.kpis.range.from,initialData.kpis.range.to,pathname,router]);
  useEffect(()=>{
    const back=()=>{const params=new URLSearchParams(window.location.search),service=params.get("service")??"all",from=params.get("from")??defaultFrom,to=params.get("to")??defaultTo;if(service!==selected||from!==dateFrom||to!==dateTo)void updateFilters(service,from,to,"replace");};
    window.addEventListener("popstate",back);return()=>window.removeEventListener("popstate",back);
  },[selected,dateFrom,dateTo,defaultFrom,defaultTo,pathname]);

  const visibleServices=filterServices(services,search);
  const tableServices=data.kpis.services.filter(s=>filterTableServices([s.service],data.issues,search).length>0);
  const visibleIssues=filterIssues(data.issues,search);
  const presets=[{label:"Last 7 days",from:defaultFrom,to:defaultTo},{label:"Last 14 days",from:shiftDate(dataTo,-13)<dataFrom?dataFrom:shiftDate(dataTo,-13),to:dataTo},{label:"All 30 days",from:dataFrom,to:dataTo}];
  const serviceName=selected==="all"?"All services":selected;
  const chartService=selected==="all"?data.kpis.attention[0]?.service??"all":selected;
  const priorLabel=data.kpis.range.hasPrior?`${data.kpis.range.priorFrom} to ${data.kpis.range.priorTo}`:"No prior period";
  const openIssue=(issue:DataIssue,index:number)=>{setSearch("");if(notesRef.current)notesRef.current.open=true;requestAnimationFrame(()=>document.getElementById(issueId(issue,index))?.scrollIntoView({behavior:"smooth",block:"center"}));};

  return <main className="wrap" aria-busy={loading}>
    <header><div><p className="eyebrow">OPERATIONS · SERVICE HEALTH</p><h1>Usage overview</h1></div><span className="asof">Data · {dataFrom} to {dataTo}</span></header>
    {loading&&<p className="fetch-status" role="status">Loading updated usage data…</p>}{fetchError&&<p className="fetch-error" role="alert">Could not update the dashboard: {fetchError}</p>}
    <section className="filter-bar panel">
      <label htmlFor="service-filter">Service</label><select id="service-filter" value={selected} onChange={e=>void updateFilters(e.target.value,dateFrom,dateTo)}><option value="all">All services</option>{!visibleServices.includes(selected)&&selected!=="all"&&<option value={selected}>{selected} (selected)</option>}{visibleServices.map(s=><option key={s} value={s}>{s}</option>)}{search&&!visibleServices.length&&<option disabled value="__no-match">No matches</option>}</select>
      <label htmlFor="from-date">From</label><input id="from-date" type="date" min={dataFrom} max={dateTo} value={dateFrom} onChange={e=>void updateFilters(selected,e.target.value,dateTo)}/>
      <label htmlFor="to-date">To</label><input id="to-date" type="date" min={dateFrom} max={dataTo} value={dateTo} onChange={e=>void updateFilters(selected,dateFrom,e.target.value)}/>
      <div className="date-presets" aria-label="Date range presets">{presets.map(p=><button type="button" key={p.label} aria-pressed={dateFrom===p.from&&dateTo===p.to} className={dateFrom===p.from&&dateTo===p.to?"active":""} onClick={()=>void updateFilters(selected,p.from,p.to)}>{p.label}</button>)}</div>
      <label className="search-label" htmlFor="usage-search">Search</label><input id="usage-search" type="search" placeholder="Service or issue text" value={search} onChange={e=>setSearch(e.target.value)}/>
    </section>
    <section className="attention panel"><div className="attention-head"><div><p className="eyebrow">TODAY’S PRIORITIES</p><h2>Needs attention <span className="count">{data.kpis.attention.length}</span></h2></div><span className="muted">Ranked by severity · select a service</span></div>{data.kpis.attention.length?<ol>{data.kpis.attention.map(a=><li key={a.service}><button className="attention-link" aria-pressed={selected===a.service} onClick={()=>void updateFilters(a.service,dateFrom,dateTo)}><strong>{a.service}</strong><span>{a.reason}</span><span className="attention-chevron">›</span></button></li>)}</ol>:<p className="muted empty-attention">{data.kpis.attentionMessage??"No services crossed the worsening thresholds."}</p>}</section>
    <section className="summary-grid"><article className="panel"><p className="eyebrow">ERROR RATE · SELECTED RANGE</p><strong className="big">{rate(data.kpis.errorRate.selected)}</strong><span className="compare">{data.kpis.errorRate.prior===null?"No prior period":`Prior · ${rate(data.kpis.errorRate.prior)}`}</span><small>{serviceName} · weighted by requests · {dateFrom} to {dateTo} vs {priorLabel}</small></article><article className="panel"><p className="eyebrow">COST · SELECTED RANGE</p><strong className="big">{money(data.kpis.cost.selected)}</strong><span className="compare">{data.kpis.cost.prior===null?"No prior period":`Prior · ${money(data.kpis.cost.prior)}`}</span><small>{serviceName}{data.kpis.cost.excludedNegativeCount>0?` · negative cost excluded (${data.kpis.cost.excludedNegativeCount} unresolved adjustment${data.kpis.cost.excludedNegativeCount===1?"":"s"})`:""}</small></article></section>
    <section className="panel"><div className="section-head"><div><p className="eyebrow">SERVICE DETAIL</p><h2>Selected range · {dateFrom} to {dateTo}</h2></div><span className="muted">Range totals and averages · row click selects service</span></div>{tableServices.length?<ServiceTable services={tableServices} selectedService={selected==="all"?undefined:selected} onSelect={s=>void updateFilters(s,dateFrom,dateTo)}/>:<p className="no-matches">No matches</p>}</section>
    <section className="panel chart-panel"><div className="section-head chart-heading"><div><p className="eyebrow">DAILY TREND</p><h2>{chartService==="all"?"All services":chartService} · {metricLabels[metric]}</h2></div><div className="metric-toggle" role="group" aria-label="Chart metric">{(Object.keys(metricLabels) as Metric[]).map(m=><button key={m} className={metric===m?"active":""} aria-pressed={metric===m} onClick={()=>setMetric(m)}>{metricLabels[m]}</button>)}</div></div><InformativeChart records={data.records} issues={data.issues} kpis={data.kpis} latestDate={data.kpis.latestDate} from={dateFrom} to={dateTo} service={chartService} metric={metric} onGapClick={openIssue}/></section>
    <details className="panel notes" ref={notesRef}><summary>Data notes <span>{visibleIssues.length}{search?` of ${data.issues.length}`:""} issues</span></summary>{visibleIssues.length?<ul>{visibleIssues.map(i=>{const idx=data.issues.indexOf(i);return <li id={issueId(i,idx)} key={`${i.type}-${i.date}-${i.service}-${idx}`}><div><strong>{i.date??"Dataset"} · {i.service??i.type}</strong><p>{i.message}</p><details className="issue-analysis"><summary>View detailed analysis</summary>{i.comparison?<><div className="analysis-table-scroll"><table className="analysis-table"><thead><tr><th>Metric</th><th>This row</th><th>web-gateway median (ratio)</th><th>payments-api median (ratio)</th></tr></thead><tbody>{i.comparison.map(row=><tr key={row.metric}><th scope="row">{row.metric}</th><td>{row.thisRow}</td><td>{row.webGatewayMedian} ({row.webGatewayRatio})</td><td>{row.paymentsApiMedian} ({row.paymentsApiRatio})</td></tr>)}</tbody></table></div><p className="analysis-conclusion">{i.conclusion}</p></>:<p>{i.analysis??i.handling}</p>}</details></div><span>{i.handling}</span></li>;})}</ul>:<p className="no-matches">No matches</p>}</details>
    <footer>Comparison windows use the selected range and the prior period. Worsening requires at least 85% valid days in both periods.</footer>
  </main>;
}
