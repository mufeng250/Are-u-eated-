import CampusMapView from "@/components/campus-map-view";

export const metadata = {
  title: "校园地图 · 今天吃什么",
  description: "从校门走到窗口，标出步行距离与时间。",
};

export default function MapPage() {
  return <CampusMapView />;
}
