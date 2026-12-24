import type { MenuItem } from "./types";
// Reviewed textual clues only. These rules propose metadata for an audit manifest;
// they never run during recommendation, and never infer ingredients/spiciness.
export function reviewMetadata(d: MenuItem) {
  const name=d.name.replace(/[（(].*$/,""),isOption=/^(?:【加料】|加青菜|加粉加面|加量)|单点不卖/.test(d.name);
  const uncertain=/自选|双拼|[一两二三四五六]荤|套餐|[+＋➕]/.test(d.name);
  const combo=d.meal_kind==="combo"||uncertain;
  let category:MenuItem["category"]="unknown",subcategory:string|undefined;
  const set=(c:MenuItem["category"],s:string)=>{category=c;subcategory=s;};
  if(isOption){}
  else if(/饭|米饭/.test(name))set("main",/炒饭/.test(name)?"炒饭":"米饭餐");
  else if(/烤冷面/.test(name))set("main","烤冷面");
  else if(/炒面/.test(name))set("main","炒面");
  else if(/馄饨|混炖/.test(name))set("main","馄饨");
  else if(/水饺|蒸饺/.test(name))set("main","饺子");
  else if(/手抓饼|烧饼/.test(name))set("main","饼类");
  else if(/炒.*(?:粉|米线|河粉)/.test(name))set("main","炒粉");
  else if(/面筋/.test(name))set("snack","面筋");
  else if(/堡/.test(name))set("main","汉堡");
  else if(/面$|面，|面冷汤|鱼粉|米线/.test(name))set("main","面粉米线");
  else if(/包$|烧麦|馒头|鸡肉卷/.test(name))set("main","包点卷饼");
  else if(/粥/.test(name))set("main","粥");
  else if(/慕斯|蛋挞|圣代|红豆派|双皮奶|西米露|汤圆|酒酿.*丸子|龟苓膏/.test(name))set("dessert","甜品");
  else if(/奶茶|奶绿|撞奶|珍珠牛乳/.test(name))set("drink","奶茶");
  else if(/美式|拿铁|咖啡/.test(name))set("drink","咖啡");
  else if(/可乐|雪碧|矿泉水|酸梅汤/.test(name))set("drink","水与汽水");
  else if(/果汁|柠檬|百香|葡萄|四季春|龙井|茉莉|红茶|甘露|蜜桃|鲜橙/.test(name))set("drink","果茶与茶饮");
  else if(/豆奶|牛奶|豆浆|奶昔/.test(name))set("drink","乳饮豆饮");
  else if(/紫菜.*汤|乌鸡汤|排骨汤|银耳羹/.test(name))set("soup","汤羹");
  else if(/薯条|摇摇薯/.test(name))set("snack","薯条");
  else if(/串|烤肠|香肠|淀粉肠|开花肠/.test(name))set("snack","串与肠");
  else if(/鸡排|鸡腿|鸡翅|鸡块|鸡米花|半鸡|半只鸡/.test(name))set("snack","鸡肉小吃");
  else if(/荷包蛋|卤蛋|卤鸡蛋|水煮蛋|茶叶蛋|豆干|豆腐|狮子头|瘦肉丸|南瓜饼|脆皮年糕|杏鲍菇|卤鸡腿|红烧肉|茄子|土豆|花菜|排骨|小炒鸡|水蒸蛋|生炒鸡块/.test(name))set("snack","配菜小吃");
  const confidence=category!=="unknown"&&!uncertain&&!isOption;
  // A rice dish is one complete SKU; do not count its vegetables as extra side portions.
  const riceMeal=/[+＋➕]米饭|[+＋➕]饭[+＋➕]|饭[+＋➕]/.test(d.name)&&!/(堡|可乐|薯条)/.test(d.name);
  const knownParts:Record<string,MenuItem["combo_parts"]>={"套餐5：劲脆鸡腿堡+薯条+可乐":{main:1,snack:1,drink:1}};
  const parts=knownParts[d.name];
  return { category:isOption?"unknown":riceMeal?"main":category,subcategory:riceMeal?"米饭餐":subcategory,
    category_verified:confidence||riceMeal||!!parts,is_option:isOption,
    meal_kind:riceMeal?"single" as const:combo?"combo" as const:"single" as const,
    combo_verified:!!parts,combo_parts:parts,
    reviewNote:parts?"菜单标题明确列出汉堡、薯条、可乐，按各一项记录；不核实食材或份量大小":riceMeal?"标题明确包含米饭，按一份米饭餐处理，不拆出额外配菜份数":confidence?"对照已有菜单标题核对用途与细分类":isOption?"加料或附加选项，不参与推荐":"名称或套餐数量不明确，待维护者对照原菜单核实" };
}
