import { clean } from "@/lib/clean";
import { calculateKpis } from "@/lib/kpis";
import { validateDateRange } from "@/lib/date-range";
import UsageDashboard from "./UsageDashboard";

export default async function Home({ searchParams }: { searchParams: Promise<{ service?: string; from?: string; to?: string }> }) {
  const params = await searchParams;
  const { records, issues } = clean();
  const fallbackRange=validateDateRange(null,null,records);
  if(!fallbackRange.ok)throw new Error(fallbackRange.error);
  const resolvedRange=validateDateRange(params.from??null,params.to??null,records);
  const range=resolvedRange.ok?resolvedRange.range:fallbackRange.range;
  const allKpis=calculateKpis(records,issues,"all",range);
  const services=[...new Set(records.map(r=>r.service))].sort();
  const requested = params.service?.trim().toLowerCase();
  const selected=requested&&(requested==="all"||services.includes(requested))?requested:"all";
  const kpis=calculateKpis(records,issues,selected,range);
  if(selected!=="all")kpis.attention=allKpis.attention;
  const filteredRecords = selected === "all" ? records : records.filter(r => r.service === selected);
  return <UsageDashboard initialData={{ records: filteredRecords, issues, kpis }} initialService={selected} services={services}/>;
}
