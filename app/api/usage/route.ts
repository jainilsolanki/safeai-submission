import { NextRequest, NextResponse } from "next/server";
import { clean } from "@/lib/clean";
import { calculateKpis } from "@/lib/kpis";
import { validateDateRange } from "@/lib/date-range";
export function GET(request: NextRequest) {
  const { records, issues } = clean();
  const from=request.nextUrl.searchParams.get("from"),to=request.nextUrl.searchParams.get("to");
  const validation=validateDateRange(from,to,records);
  if(!validation.ok)return NextResponse.json({error:validation.error},{status:400});
  const requestedService = request.nextUrl.searchParams.get("service")?.trim().toLowerCase();
  const service = requestedService === "all" ? undefined : requestedService;
  const selected = service ? records.filter(r => r.service === service) : records;
  const kpis = calculateKpis(records, issues, service ?? "all",validation.range);
  if (service) kpis.attention = calculateKpis(records, issues, "all", validation.range).attention;
  return NextResponse.json({ records: selected, issues, kpis });
}
