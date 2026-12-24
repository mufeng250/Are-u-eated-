import { OrdersPage } from "@/components/commerce-pages";
export default async function Page({searchParams}:{searchParams:Promise<{mode?:string}>}){
  const query=await searchParams;return <OrdersPage initialMode={query.mode==="demo"?"demo":"live"}/>;
}
