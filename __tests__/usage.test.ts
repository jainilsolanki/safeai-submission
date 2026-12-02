import { describe, expect, it } from "vitest";
import { clean } from "../lib/clean";
import { calculateKpis } from "../lib/kpis";
import type { UsageRecord } from "../lib/types";
import data from "../service-usage.json";
import { GET } from "../app/api/usage/route";
import { NextRequest } from "next/server";
import { validateDateRange } from "../lib/date-range";
import { filterIssues, filterServices, filterTableServices } from "../lib/search";
import { buildChartSummary, findSustainedOnset, isChartAnomaly, isMetricTriggered, type ChartMetric } from "../lib/chart-summary";
import { KPI_CONFIG } from "../lib/kpis";

const source = data as UsageRecord[];
const base = (overrides: Partial<UsageRecord> = {}): UsageRecord => ({ date: "2026-10-01", service: "alpha", region: "r1", requests: 1000, errors: 10, p95_ms: 100, cost_usd: 10, ...overrides });
describe("clean", () => {
  it("drops one exact duplicate", () => { const { records, issues } = clean([base(), base()]); expect(records).toHaveLength(1); expect(issues.some(i => i.type === "exact-duplicate")).toBe(true); });
  it("relabels the Oct 19 Payments-API row and preserves lowercase payments", () => { const { records, issues } = clean(source); expect(records.filter(r=>r.date==="2026-10-19"&&r.service==="payments-api")).toHaveLength(1); expect(records.find(r=>r.date==="2026-10-19"&&r.service==="web-gateway")?.requests).toBe(588035); expect(issues.some(i=>i.type==="relabelled-row"&&i.message.includes("Payments-API"))).toBe(true); });
  it("reports and preserves the web-gateway missing day", () => { const { records, issues } = clean(source); expect(records.some(r=>r.service==="web-gateway"&&r.date==="2026-10-19")).toBe(true); expect(issues.some(i=>i.type==="missing-day"&&i.service==="web-gateway"&&i.date==="2026-10-19")).toBe(false); });
  it("retains and flags negative cost", () => { const row=base({cost_usd:-2}); const { records, issues }=clean([row]); expect(records[0].cost_usd).toBe(-2); expect(issues.some(i=>i.type==="negative-cost")).toBe(true); });
  it("retains null p95 and flags it", () => { const { records, issues }=clean([base({p95_ms:null})]); expect(records[0].p95_ms).toBeNull(); expect(issues.some(i=>i.type==="null-p95")).toBe(true); });
  it("trims and lowercases service names", () => { const { records, issues }=clean([base({service:" Alpha "})]); expect(records[0].service).toBe("alpha"); expect(issues.some(i=>i.type==="name-normalisation")).toBe(true); });
  it("reports dataset missing day without manufacturing zero usage", () => { const { records, issues }=clean([base({date:"2026-10-01"}),base({date:"2026-10-03"})]); expect(records).toHaveLength(2); expect(issues.some(i=>i.type==="missing-day"&&i.date==="2026-10-02")).toBe(true); });
});

describe("KPIs", () => {
  it("uses weighted errors over total requests", () => {
    const rows=[base({date:"2026-10-24",requests:100,errors:10}),base({date:"2026-10-25",requests:900,errors:9})];
    expect(calculateKpis(rows).errorRate.selected).toBeCloseTo(19/1000);
  });
  it("compares a custom range with the immediately preceding period",()=>{
    const rows:UsageRecord[]=Array.from({length:14},(_,i)=>base({date:`2026-10-${String(i+1).padStart(2,"0")}`,requests:1000,errors:i<7?10:20,cost_usd:i<7?50:70}));
    const validation=validateDateRange("2026-10-08","2026-10-14",rows);expect(validation.ok).toBe(true);
    if(!validation.ok)return;
    const kpis=calculateKpis(rows,[],undefined,validation.range);
    expect(kpis.errorRate.selected).toBeCloseTo(.02);expect(kpis.errorRate.prior).toBeCloseTo(.01);
    expect(kpis.cost.selected).toBe(490);expect(kpis.cost.prior).toBe(350);
  });
  it("uses the exact weighted KPI error-rate values in the shaded chart summary",()=>{
    const {records,issues}=clean(source),validation=validateDateRange("2026-10-24","2026-10-30",records);
    expect(validation.ok).toBe(true);if(!validation.ok)return;
    const kpis=calculateKpis(records,issues,"all",validation.range),summary=buildChartSummary(kpis,records,"all","errorRate");
    expect(summary.current).toBe(kpis.errorRate.selected*100);
    expect(summary.baseline).toBe(kpis.errorRate.prior!*100);
    expect(summary.label).toContain(`${(kpis.errorRate.selected*100).toFixed(1)}%`);
    expect(summary.label).toContain(`${(kpis.errorRate.prior!*100).toFixed(1)}%`);
  });
  it("uses the plotted top-attention service and its values when the dashboard filter is all",()=>{
    const {records,issues}=clean(source),validation=validateDateRange("2026-10-24","2026-10-30",records);expect(validation.ok).toBe(true);if(!validation.ok)return;
    const allKpis=calculateKpis(records,issues,"all",validation.range),chartService=allKpis.attention[0]?.service??"all";
    const summary=buildChartSummary(allKpis,records,chartService,"errorRate"),seriesKpis=calculateKpis(records,issues,chartService,validation.range);
    expect(chartService).toBe("search");expect(summary.service).toBe(chartService);
    expect(summary.current).toBeCloseTo(seriesKpis.errorRate.selected*100,10);
    expect(summary.baseline).toBeCloseTo(seriesKpis.errorRate.prior!*100,10);
    expect(summary.label).toContain("search · Last 7d avg");
    expect(summary.label).toContain(`${(seriesKpis.errorRate.selected*100).toFixed(1)}% vs ${(seriesKpis.errorRate.prior!*100).toFixed(1)}% prior`);
  });
  it.each<ChartMetric>(["p95_ms","requests","cost_usd"])("uses selected-range and prior KPI/table maths for %s chart summary",metric=>{
    const rows:UsageRecord[]=Array.from({length:14},(_,i)=>base({date:`2026-10-${String(i+1).padStart(2,"0")}`,requests:i<7?1000:2000,errors:i<7?10:40,p95_ms:i<7?300:900,cost_usd:i<7?40:100}));
    const validation=validateDateRange("2026-10-08","2026-10-14",rows);expect(validation.ok).toBe(true);if(!validation.ok)return;
    const kpis=calculateKpis(rows,[],"alpha",validation.range),summary=buildChartSummary(kpis,rows,"alpha",metric);
    const selected=metric==="p95_ms"?900:metric==="requests"?2000:100;
    const prior=metric==="p95_ms"?300:metric==="requests"?1000:40;
    expect(summary.current).toBe(selected);expect(summary.baseline).toBe(prior);
    expect(summary.label).toContain(metric==="p95_ms"?"900 ms":metric==="requests"?"2.0K requests/day":"$100/day");
  });
  it("has no prior comparison period for the full available range",()=>{
    const rows=Array.from({length:30},(_,i)=>base({date:`2026-10-${String(i+1).padStart(2,"0")}`}));
    const validation=validateDateRange("2026-10-01","2026-10-30",rows);expect(validation.ok).toBe(true);
    if(!validation.ok)return;
    const kpis=calculateKpis(rows,[],undefined,validation.range);
    expect(kpis.range.hasPrior).toBe(false);expect(kpis.errorRate.prior).toBeNull();expect(kpis.cost.prior).toBeNull();
  });
  it("uses an in-range 7d comparison for All 30 days, and reports no comparison for a short range",()=>{
    const {records,issues}=clean(source);
    const full=validateDateRange("2026-10-01","2026-10-30",records);expect(full.ok).toBe(true);
    if(!full.ok)return;
    const allThirty=calculateKpis(records,issues,"all",full.range);
    const searchAlert=allThirty.attention.find(a=>a.service==="search");
    expect(searchAlert?.reason).toContain("last 7d vs prior 7d within range");
    const short=validateDateRange("2026-10-01","2026-10-07",records);expect(short.ok).toBe(true);
    if(!short.ok)return;
    const tooShort=calculateKpis(records,issues,"all",short.range);
    expect(tooShort.attention).toHaveLength(0);
    expect(tooShort.attentionMessage).toBe("Not enough history in this range to compare");
    expect(tooShort.services.every(s=>s.trend==="none")).toBe(true);
  });
  it("flags search degradation and leaves stable service unflagged", () => {
    const { records } = clean(source);
    const rows: UsageRecord[]=[...records];
    for(let d=1;d<=30;d++) rows.push(base({date:`2026-10-${String(d).padStart(2,"0")}`,service:"stable",requests:10000,errors:40,p95_ms:250,cost_usd:100}));
    const kpis=calculateKpis(rows); expect(kpis.attention.some(a=>a.service==="search")).toBe(true); expect(kpis.attention.some(a=>a.service==="stable")).toBe(false);
  });
  it("keeps search cost unaccented and without onset when cost did not trigger",()=>{
    const {records,issues}=clean(source),kpis=calculateKpis(records,issues,"search");
    const reason=kpis.attention.find(a=>a.service==="search")?.reason;
    expect(isMetricTriggered(reason,"cost_usd")).toBe(false);
    const costs=records.filter(r=>r.service==="search"&&r.date>="2026-10-17"&&r.date<="2026-10-23").map(r=>r.cost_usd).sort((a,b)=>a-b);
    const baseline=costs[Math.floor(costs.length/2)];
    expect(records.filter(r=>r.service==="search"&&r.date>="2026-10-24").every(r=>!isChartAnomaly(r.cost_usd,baseline,null,false))).toBe(true);
    expect(findSustainedOnset([],"2026-10-24","2026-10-30",null)).toBe(-1);
  });
  it("dates search p95 onset from the first sustained day past its alert threshold",()=>{
    const {records,issues}=clean(source),validation=validateDateRange("2026-10-24","2026-10-30",records);expect(validation.ok).toBe(true);if(!validation.ok)return;
    const kpis=calculateKpis(records,issues,"search",validation.range),reason=kpis.attention.find(a=>a.service==="search")?.reason;
    expect(isMetricTriggered(reason,"p95_ms")).toBe(true);
    const prior=records.filter(r=>r.service==="search"&&r.date>="2026-10-17"&&r.date<="2026-10-23").map(r=>r.p95_ms).filter((v):v is number=>v!==null);
    const avg=prior.reduce((a,b)=>a+b,0)/prior.length,threshold=Math.max(avg*(1+KPI_CONFIG.p95RelativeIncrease),avg+KPI_CONFIG.p95AbsoluteIncreaseMs);
    const points=records.filter(r=>r.service==="search").sort((a,b)=>a.date.localeCompare(b.date)).map(r=>({date:r.date,value:r.p95_ms}));
    const onset=findSustainedOnset(points,validation.range.priorFrom!,"2026-10-30",threshold);
    expect(points[onset]?.date).toBe("2026-10-22");
  });
  it("does not render an alert line for stable auth-api",()=>{
    const {records,issues}=clean(source),kpis=calculateKpis(records,issues,"auth-api");
    expect(kpis.attention.some(a=>a.service==="auth-api")).toBe(false);
    expect(isMetricTriggered(kpis.attention.find(a=>a.service==="auth-api")?.reason,"errorRate")).toBe(false);
    expect(isMetricTriggered(kpis.attention.find(a=>a.service==="auth-api")?.reason,"p95_ms")).toBe(false);
    expect(isMetricTriggered(kpis.attention.find(a=>a.service==="auth-api")?.reason,"cost_usd")).toBe(false);
  });
  it("filters API records and KPI cards by ?service=", async () => {
    const response=await GET(new NextRequest("http://localhost/api/usage?service=search"));
    const payload=await response.json();
    expect(response.status).toBe(200);
    expect(payload.records.length).toBeGreaterThan(0);
    expect(payload.records.every((r:UsageRecord)=>r.service==="search")).toBe(true);
    expect(payload.kpis.services.map((s:{service:string})=>s.service)).toEqual(["search"]);
  });
  it("serves the real dataset with the expected issues, attention, and 7-day KPIs",async()=>{
    const response=await GET(new NextRequest("http://localhost/api/usage")),payload=await response.json();
    expect(response.status).toBe(200);
    expect(payload.issues).toHaveLength(5);
    expect(payload.kpis.attention.some((item:{service:string})=>item.service==="search")).toBe(true);
    expect(payload.kpis.errorRate.selected).toBeCloseTo(0.006,4);
    expect(payload.kpis.errorRate.prior).toBeCloseTo(0.0034,4);
    expect(payload.kpis.cost.selected).toBeCloseTo(3974.71,2);
  });
  it.each([
    ["from=2026-10-32&to=2026-10-30","valid calendar dates"],
    ["from=2026-10-20&to=2026-10-10","on or before"],
    ["from=2026-09-30&to=2026-10-10","within the available data range"],
  ])("rejects invalid API date range %s",async(query,message)=>{
    const response=await GET(new NextRequest(`http://localhost/api/usage?${query}`));
    expect(response.status).toBe(400);expect((await response.json()).error).toContain(message);
  });
});

describe("search",()=>{
  it("filters service names and issue text case-insensitively",()=>{
    expect(filterServices(["search","ledger","web-gateway"],"EAR")).toEqual(["search"]);
    const notes=[{type:"null-p95",service:"auth-api",message:"p95 latency is missing",handling:"omit from averages"},{type:"negative-cost",service:"search",message:"negative cost",handling:"exclude from cost KPI"}];
    expect(filterIssues(notes,"AUTH")).toHaveLength(1);expect(filterIssues(notes,"negative cost")).toHaveLength(1);expect(filterIssues(notes,"nothing here")).toHaveLength(0);
  });
  it("keeps a service row when its issue text matches the query",()=>{
    const notes=[{type:"negative-cost",service:"search",message:"negative cost excluded",handling:"exclude from cost KPI"}];
    expect(filterTableServices(["search","auth-api"],notes,"negative")).toEqual(["search"]);
  });
});
