"use client";

import type { KpiBundle } from "@/lib/types";

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const rate = (n: number) => `${(n * 100).toFixed(2)}%`;

export default function ServiceTable({ services, selectedService, onSelect }: {
  services: KpiBundle["services"];
  selectedService?: string;
  onSelect: (service: string) => void;
}) {
  return <div className="table-scroll"><table><thead><tr><th>Service</th><th>Requests</th><th>Error rate</th><th>p95</th><th>Cost</th><th>Trend</th></tr></thead><tbody>{services.map(s => <tr
    key={s.service}
    className={selectedService === s.service ? "selected" : ""}
    role="link"
    tabIndex={0}
    aria-current={selectedService === s.service ? "page" : undefined}
    aria-label={`Select ${s.service} service`}
    onClick={() => onSelect(s.service)}
    onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(s.service); } }}
  ><td>{s.service}</td><td>{s.requests.toLocaleString()}</td><td>{rate(s.errorRate)}</td><td>{s.p95 === null ? "—" : `${s.p95.toFixed(0)} ms`}</td><td>{money(s.cost)}</td><td><span className={`trend ${s.trend}`}>{s.trend === "up" ? "↑ worsening" : s.trend === "down" ? "↓ improving" : s.trend === "none" ? "— (no prior period)" : "→ stable"}</span></td></tr>)}</tbody></table></div>;
}
