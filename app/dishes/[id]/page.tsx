import DishDetail from "@/components/dish-detail";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ mode?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  return <DishDetail id={id} mode={query.mode === "demo" ? "demo" : "live"} />;
}
