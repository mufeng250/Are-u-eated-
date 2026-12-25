import type { MealCategory } from "./meal-types";
// Manually reviewed merchandising roles for this specific historical sample.
// These classifications are not an ingredient, allergen or included-rice claim.
const mainNames=new Set([
  "回锅肉饭","宫保鸡丁饭","鱼香茄子饭","香菇滑鸡饭","皇上皇饭","小炒肉饭","土豆牛腩饭","尖椒肥肠饭",
  "黑米粥（中杯）","燕麦葡萄粥（中杯）","红豆薏仁粥（中杯）","小米南瓜粥（中杯）","木瓜牛奶粥（中杯）",
  "三丝盖浇饭","扬州蛋炒饭","腊肠蛋炒饭","牛肉炒饭","本帮炒年糕","鸡肉炒饭",
  "番茄肥牛鱼粉","番茄牛肉丸鱼粉","番茄鱼丸鱼粉","番茄鱼豆腐鱼粉","招牌鱼粉",
]);
const dessertNames=new Set(["酒酿小丸子（中杯）","香芋丸子沙（中杯）","西米露（中杯）","龟苓膏（中杯）","双皮奶（中杯）","杨枝甘露（中杯）","巧克力布丁（中杯）","桂花藕粉"]);
const soupNames=new Set(["红枣银耳汤（中杯）","绿豆汤（中杯）"]);
export function sampleCategory(window:string,name:string):MealCategory|"unknown"{
  if(mainNames.has(name))return "main";
  if(dessertNames.has(name))return "dessert";
  if(soupNames.has(name))return "soup";
  if(window==="茄汁面档口"||window==="水饺档口")return "main";
  if(window==="糖水粥铺档口")return "drink";
  if(["鸡公煲档口","川湘荟档口","极速快炒档口","DIY档口"].includes(window))return "snack";
  return "unknown";
}
