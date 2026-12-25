import { CheckoutPage } from "@/components/commerce-pages";
export default async function Page({searchParams}:{searchParams:Promise<{mode?:string;store?:string}>}){
  const query=await searchParams;return <CheckoutPage storeId={query.store||""} mode={query.mode==="demo"?"demo":"live"}/>;
}
