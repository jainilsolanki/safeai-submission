import type { DataIssue } from "./types";

export const matchesServiceSearch=(service:string,query:string)=>service.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
export const filterServices=(services:string[],query:string)=>query.trim()?services.filter(s=>matchesServiceSearch(s,query)):services;
export const filterIssues=(issues:DataIssue[],query:string)=>{
  const q=query.trim().toLocaleLowerCase();
  return q?issues.filter(i=>[i.service,i.type,i.message,i.handling,i.analysis,i.conclusion,...(i.comparison??[]).flatMap(r=>[r.metric,r.thisRow,r.webGatewayMedian,r.webGatewayRatio,r.paymentsApiMedian,r.paymentsApiRatio])].filter(Boolean).join(" ").toLocaleLowerCase().includes(q)):issues;
};
export const filterTableServices=(services:string[],issues:DataIssue[],query:string)=>query.trim()?services.filter(service=>matchesServiceSearch(service,query)||filterIssues(issues.filter(i=>i.service===service),query).length>0):services;
