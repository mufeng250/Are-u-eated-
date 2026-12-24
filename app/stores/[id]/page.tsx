import { StorePage } from "@/components/commerce-pages";
export default async function Page({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{mode?:string;dish?:string}>}){
  const [{id},query]=await Promise.all([params,searchParams]);return <StorePage id={id} mode={query.mode==="demo"?"demo":"live"} highlight={query.dish||""}/>;
}
