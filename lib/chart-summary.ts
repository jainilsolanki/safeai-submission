import type { KpiBundle, UsageRecord } from "./types";

export type ChartMetric = "errorRate" | "p95_ms" | "requests" | "cost_usd";
export type ChartSummary = { service: string; current: number | null; baseline: number | null; label: string };

const DAY = 86400000;
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const median = (values: number[]) => { const a = [...values].sort((x, y) => x - y); return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : null; };
const average = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const scoped = (rows: UsageRecord[], service: string) => rows.filter(r => service === "all" || r.service === service);
const valueFor = (rows: UsageRecord[], metric: ChartMetric, from: string, to: string): number | null => {
  const selected = rows.filter(r => r.date >= from && r.date <= to);
  if (metric === "errorRate") {
    const requests = selected.reduce((s, r) => s + r.requests, 0);
    return requests ? selected.reduce((s, r) => s + r.errors, 0) / requests * 100 : null;
  }
  const days = new Set(selected.map(r => r.date));
  if (!days.size) return null;
  if (metric === "requests") return selected.reduce((s, r) => s + r.requests, 0) / days.size;
  if (metric === "cost_usd") return selected.filter(r => r.cost_usd >= 0).reduce((s, r) => s + r.cost_usd, 0) / days.size;
  return average(selected.map(r => r.p95_ms).filter((v): v is number => v !== null));
};

export function buildChartSummary(kpis: KpiBundle, records: UsageRecord[], service: string, metric: ChartMetric): ChartSummary {
  const { range } = kpis;
  const selected = scoped(records, service);
  const current = valueFor(selected, metric, range.from, range.to);
  const priorFrom = range.hasPrior ? range.priorFrom! : null;
  const priorTo = range.hasPrior ? range.priorTo! : null;
  const firstTo = shift(range.from, Math.min(6, range.length - 1));
  const baseline = priorFrom ? valueFor(selected, metric, priorFrom, priorTo!) : valueFor(selected, metric, range.from, firstTo);
  const label = metric === "errorRate" ? `${current?.toFixed(1) ?? "—"}%` : metric === "p95_ms" ? `${current?.toFixed(0) ?? "—"} ms` : metric === "requests" ? `${formatCompact(current)} requests/day` : `$${formatCompact(current)}/day`;
  const baselineLabel = metric === "errorRate" ? `${baseline?.toFixed(1) ?? "—"}%` : metric === "p95_ms" ? `${baseline?.toFixed(0) ?? "—"} ms` : metric === "requests" ? `${formatCompact(baseline)} requests/day` : `$${formatCompact(baseline)}/day`;
  const change = baseline !== null && baseline > 0 && current !== null ? (current / baseline - 1) * 100 : null;
  const period = range.length === 7 ? "Last 7d avg" : `${range.length}d avg`;
  return { service, current, baseline, label: `${service === "all" ? "All services" : service} · ${period} ${label} vs ${baselineLabel} ${priorFrom ? "prior" : "first 7d"}${change === null ? "" : ` (${change >= 0 ? "+" : ""}${Math.round(change)}%)`}` };
}

export function formatCompact(value: number | null) {
  if (value === null) return "—";
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(abs >= 100_000 ? 0 : 1)}K`;
  return value.toFixed(0);
}

export function worseningMetrics(reason: string | undefined): ChartMetric[] {
  if (!reason) return [];
  const result: ChartMetric[] = [];
  if (reason.includes("error rate")) result.push("errorRate");
  if (reason.includes("p95")) result.push("p95_ms");
  if (reason.includes("daily cost")) result.push("cost_usd");
  return result;
}

export function isMetricTriggered(reason: string | undefined, metric: ChartMetric) {
  return worseningMetrics(reason).includes(metric);
}

export function isChartAnomaly(value: number | null, baseline: number | null, alertLevel: number | null, triggered: boolean) {
  if (value === null) return false;
  return triggered ? alertLevel !== null && value >= alertLevel : baseline !== null && baseline > 0 && value >= 2 * baseline;
}

export function findSustainedOnset(points: { date: string; value: number | null }[], from: string, to: string, threshold: number | null) {
  if (threshold === null) return -1;
  return points.findIndex((point, index) => point.date >= from && point.date <= to && point.value !== null && point.value >= threshold && points[index + 1]?.date <= to && points[index + 1]?.value !== null && points[index + 1].value! >= threshold);
}
