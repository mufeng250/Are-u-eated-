import { BrowsePage } from "@/components/commerce-pages";
export default async function Page({searchParams}:{searchParams:Promise<{mode?:string;missing?:string}>}){
  const query=await searchParams;return <BrowsePage initialMode={query.mode==="demo"?"demo":"live"} missing={query.missing==="1"}/>;
}
