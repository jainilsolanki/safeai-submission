import type { UsageRecord } from "./types";

const DAY=86400000;
const shift=(date:string,days:number)=>new Date(Date.parse(`${date}T00:00:00Z`)+days*DAY).toISOString().slice(0,10);
const validDate=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(`${value}T00:00:00Z`))&&new Date(`${value}T00:00:00Z`).toISOString().slice(0,10)===value;
export type DateRange={from:string;to:string;dataFrom:string;dataTo:string;length:number;priorFrom:string|null;priorTo:string|null;hasPrior:boolean};
export type DateRangeResult={ok:true;range:DateRange}|{ok:false;error:string};

export function validateDateRange(from:string|null,to:string|null,records:UsageRecord[]):DateRangeResult{
  const dates=records.map(r=>r.date).sort();
  if(!dates.length)return {ok:false,error:"No data dates are available."};
  const dataFrom=dates[0],dataTo=dates[dates.length-1];
  if((from===null)!==(to===null))return {ok:false,error:"Provide both from and to dates."};
  let start=from,end=to;
  if(start===null&&end===null){end=dataTo;start=shift(end,-6);if(start<dataFrom)start=dataFrom;}
  if(!validDate(start!)||!validDate(end!))return {ok:false,error:"Dates must use YYYY-MM-DD and be valid calendar dates."};
  if(start!<dataFrom||start!>dataTo||end!<dataFrom||end!>dataTo)return {ok:false,error:`Dates must be within the available data range ${dataFrom} to ${dataTo}.`};
  if(start!>end!)return {ok:false,error:"The from date must be on or before the to date."};
  const length=Math.round((Date.parse(`${end}T00:00:00Z`)-Date.parse(`${start}T00:00:00Z`))/DAY)+1;
  const priorTo=shift(start!,-1),priorFrom=shift(priorTo,-(length-1));
  const hasPrior=priorFrom>=dataFrom&&priorTo<=dataTo;
  return {ok:true,range:{from:start!,to:end!,dataFrom,dataTo,length,priorFrom:hasPrior?priorFrom:null,priorTo:hasPrior?priorTo:null,hasPrior}};
}
