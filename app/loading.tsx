import { BowlLoader } from "@/components/meal-motion";

export default function Loading() {
  return <div className="route-wait" role="status"><BowlLoader /><span className="sr-only">正在加载页面</span></div>;
}
