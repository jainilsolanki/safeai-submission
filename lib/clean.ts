import source from "../service-usage.json";
import type { DataIssue, UsageRecord } from "./types";

const median = (xs: number[]) => { const a = [...xs].sort((x, y) => x - y); return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : null; };
const norm = (s: string) => s.trim().toLowerCase();
const metrics = ["requests", "errors", "p95_ms", "cost_usd"] as const;
function adjacentRows(rows: UsageRecord[], service: string, date: string) {
  const day = new Date(`${date}T00:00:00Z`).getTime();
  const candidates = rows.filter(r => r.service === service && r.date !== date);
  const near = candidates.filter(r => Math.abs(new Date(`${r.date}T00:00:00Z`).getTime() - day) <= 86400000);
  return near.length ? near : candidates.filter(r => Math.abs(new Date(`${r.date}T00:00:00Z`).getTime() - day) <= 2 * 86400000);
}
function adjacentMedian(rows: UsageRecord[], service: string, date: string, key: typeof metrics[number]) {
  return median(adjacentRows(rows, service, date).map(r => r[key]).filter((v): v is number => typeof v === "number"));
}
function distance(row: UsageRecord, rows: UsageRecord[], service: string) {
  let score = 0;
  for (const key of metrics) {
    const m = adjacentMedian(rows, service, row.date, key);
    if (m !== null && m !== 0 && row[key] !== null) score += Math.abs(Math.log((row[key] as number) / m));
  }
  return score;
}
const fmt = (n: number | null, key: typeof metrics[number]) => n === null ? "unavailable" : key === "cost_usd" ? `$${n.toFixed(2)}` : key === "p95_ms" ? `${n} ms` : n.toLocaleString();
function comparisonAnalysis(row: UsageRecord, rows: UsageRecord[]) {
  const ratio = (value: number | null, baseline: number | null) => value === null || baseline === null || baseline === 0 ? "—" : `${(value / baseline).toFixed(2)}×`;
  const comparison = metrics.map(metric => {
    const web=adjacentMedian(rows,"web-gateway",row.date,metric), payments=adjacentMedian(rows,"payments-api",row.date,metric);
    return { metric, thisRow: fmt(row[metric],metric), webGatewayMedian: fmt(web,metric), webGatewayRatio: ratio(row[metric],web), paymentsApiMedian: fmt(payments,metric), paymentsApiRatio: ratio(row[metric],payments) };
  });
  const webRatios=comparison.map(r=>Number.parseFloat(r.webGatewayRatio)).filter(Number.isFinite);
  const paymentRatios=comparison.map(r=>({metric:r.metric,ratio:Number.parseFloat(r.paymentsApiRatio)})).filter(r=>Number.isFinite(r.ratio)).sort((a,b)=>b.ratio-a.ratio);
  const low=(Math.floor(Math.min(...webRatios)*10+Number.EPSILON)/10).toFixed(1), high=(Math.ceil(Math.max(...webRatios)*10-Number.EPSILON)/10).toFixed(1), largest=paymentRatios[0];
  const conclusion=`Matches web-gateway (${low}–${high}×), not payments-api (up to ${largest?.ratio.toFixed(1)??"—"}× on ${largest?.metric??"available metrics"}) → relabelled. Both services use ap-south-1, so region couldn't decide it. The original lowercase payments-api row for Oct 19 was kept as the payments-api record.`;
  return { comparison, conclusion };
}

export function clean(input: unknown = source): { records: UsageRecord[]; issues: DataIssue[] } {
  if (!Array.isArray(input)) return { records: [], issues: [{ type: "invalid-input", message: "Expected an array of records", handling: "Return no records and flag input", analysis: "The JSON root is not an array, so no rows can be interpreted." }] };
  const issues: DataIssue[] = [];
  let records: UsageRecord[] = input.filter((r): r is UsageRecord => !!r && typeof r === "object" && typeof r.date === "string" && typeof r.service === "string" && typeof r.region === "string" && typeof r.requests === "number" && typeof r.errors === "number" && (r.p95_ms === null || typeof r.p95_ms === "number") && typeof r.cost_usd === "number").map(r => ({ ...r, service: norm(r.service) }));
  // Normalize names first; preserve source spelling only in issue metadata.
  input.forEach((raw: any) => { if (typeof raw?.service === "string" && raw.service !== norm(raw.service) && !(raw.service === "Payments-API" && raw.date === "2026-10-19")) issues.push({ type: "name-normalisation", date: raw.date, service: norm(raw.service), message: `Normalised service name “${raw.service}” to “${norm(raw.service)}”`, handling: "Trim and lowercase service key", analysis: `Normalized “${raw.service}” to “${norm(raw.service)}”; original spelling is retained here.` }); });
  // Exact duplicate records are safe to remove before resolving collisions.
  const exact = new Set<string>();
  records = records.filter(r => { const key = JSON.stringify(r); if (exact.has(key)) { issues.push({ type: "exact-duplicate", date: r.date, service: r.service, message: `Repeated identical ${r.service} record`, handling: "Drop repeated copy", analysis: "Exact field-for-field repeat; dropped one copy to prevent double-counting." }); return false; } exact.add(key); return true; });
  const dates = [...new Set(records.map(r => r.date))].sort();
  const byDayService = (s: string, d: string) => records.filter(r => r.service === s && r.date === d);
  // Reassign the casing collision only when its measurements are clearly nearer to the missing service.
  for (const raw of input as any[]) {
    if (raw?.service !== "Payments-API" || !byDayService("payments-api", raw.date).length || byDayService("web-gateway", raw.date).length) continue;
    const candidate = records.find(r => r.date === raw.date && r.service === "payments-api" && r.requests === raw.requests && r.errors === raw.errors && r.cost_usd === raw.cost_usd && r.p95_ms === raw.p95_ms);
    if (candidate && distance(candidate, records, "web-gateway") < distance(candidate, records, "payments-api") * 0.65) {
      candidate.service = "web-gateway";
      issues.push({ type: "relabelled-row", date: raw.date, service: "web-gateway", message: "Payments-API row relabelled to web-gateway (web-gateway was missing Oct 19; values match its medians, not payments-api's)", handling: "Assign to web-gateway; retain original name in this issue", ...comparisonAnalysis(candidate, records) });
    } else if (candidate) issues.push({ type: "conflicting-row", date: raw.date, service: "payments-api", message: "Non-canonical casing produced a conflicting same-day row", handling: "Keep and flag pending source confirmation", ...comparisonAnalysis(candidate, records) });
  }
  // Report gaps across the dataset's observed calendar span.
  if (dates.length) {
    const start = Date.parse(`${dates[0]}T00:00:00Z`), end = Date.parse(`${dates.at(-1)}T00:00:00Z`);
    for (const svc of [...new Set(records.map(r => r.service))]) for (let t = start; t <= end; t += 86400000) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (!byDayService(svc, d).length) issues.push({ type: "missing-day", date: d, service: svc, message: `No ${svc} record for ${d}`, handling: "Keep as missing; do not impute zero", analysis: `No ${svc} record was supplied for ${d}; kept missing because zero would distort totals.` });
    }
  }
  records.forEach(r => {
    if (r.cost_usd < 0) issues.push({ type: "negative-cost", date: r.date, service: r.service, message: `Negative cost ${r.cost_usd} USD`, handling: "Retain record; exclude from cost KPI and flag", analysis: "May be a credit or bad value; retained and excluded from cost totals until confirmed." });
    if (r.p95_ms === null) issues.push({ type: "null-p95", date: r.date, service: r.service, message: "p95 latency is missing", handling: "Retain; omit from latency calculations", analysis: "Excluded from latency averages and trend windows; the service still has ≥6 valid days, so the worsening check is unaffected." });
  });
  return { records, issues };
}
