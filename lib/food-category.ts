import type { MealCategory } from "./meal-types";

/**
 * 菜品用途分类（主食/配菜·小吃/饮品/汤/甜品）。
 *
 * 旧实现「包含关键词就归类」，于是「面筋串」被“面”抢成主食、「鸡排炒饭」被“排”抢成小吃。
 * 现在按顺序判定：
 *   套餐 → 甜品 → 店铺先验（奶茶店=饮品、烘焙=甜品） → 饮品词 → 汤 → 词尾优先 → 小吃词 → 主食词
 * 分类只决定"拼装时占哪一格"，不代表食材或过敏信息。
 */

export type DishCategory = MealCategory | "unknown";
export type ClassifyInput = { name: string; venue?: string | null };

const COMBO = /[+＋➕]|套餐|件套|自选|双拼|三拼/;
const DESSERT = /慕斯|圣代|布丁|双皮奶|蛋糕|甜筒|冰淇淋|雪糕|芋圆|西米露|龟苓膏|泡芙|蛋挞|糖水|仙草|豆花|甜甜圈|可颂|贝果|麦芬|吐司|曲奇|饼干/;
const DRINK = /奶茶|奶盖|咖啡|可乐|雪碧|芬达|果汁|豆浆|酸梅汤|柠檬|矿泉水|汽水|苏打|奶昔|酸奶|豆奶|牛奶|牛乳|椰|乳酸菌|益生菌|气泡|果茶|春茶|红茶|绿茶|乌龙|拿铁|摩卡|卡布|花茶|茉莉|甘露|鲜奶/;
const TEA_SNACK = /茶叶蛋/;
const SOUP = /汤|羹/;
const SOUP_MAIN = /汤面|汤粉|汤饭|泡饭/;
const MAIN_TAIL = /(饭|面|粉|线|饺|馄饨|堡|粥|年糕|河粉|卷|烧麦|包|馒头|饭团|盖浇|拌饭|米线)$/;
const SNACK = /串|肠|薯|面筋|豆腐|豆干|豆皮|腐竹|鸡块|鸡米花|鸡翅|鸡排|鸡柳|洋葱圈|骨肉相连|小食|小吃|凉菜|烧饼|手抓饼|鸭脖|卤味/;
const SNACK_TAIL = /(蛋|菜|豆皮|腐竹|丸子|鱼丸|虾滑|肠|串|翅|腿|块|饼)$/;
const MAIN = /饭|面(?!包|筋)|粉|米线|线|饺|馄饨|堡|粥|年糕|河粉|卷|盖浇|拌饭|烧麦|馒头|饭团/;
const DRINK_SHOP = /奶茶|茶饮|咖啡|蜜雪|饮品|鲜果/;

const strip = (s: string) => s.replace(/[（(【\[][^）)】\]]*[）)】\]]\s*$/g, "").trim();

/** 功能性选项：加饭/加粉/加量/加料这类"让老板多给一点"的 SKU，不是菜 */
export function isFunctionalOption(name: string): boolean {
  const n = strip(name);
  // 「加X」「【加料】X」都是"让老板多一点"的选项，不是菜本身
  return /^【?加/.test(n);
}

export function classifyDish(input: ClassifyInput | string): { category: DishCategory; why: string } {
  const raw = typeof input === "string" ? input : input.name;
  const venue = typeof input === "string" ? "" : (input.venue ?? "").split(/[·｜|]/).at(-1) ?? "";
  const n = strip(raw);
  if (!n) return { category: "unknown", why: "空菜名" };

  if (COMBO.test(n)) return { category: "main", why: "套餐名（含 + 或“套餐”），主分类按主食" };
  if (TEA_SNACK.test(n)) return { category: "snack", why: "排除表：茶叶蛋是小吃" };
  if (DESSERT.test(n)) return { category: "dessert", why: "命中甜品/烘焙词" };
  if (DRINK_SHOP.test(venue)) return { category: "drink", why: "店铺先验：" + venue + "是饮品店" };
  if (DRINK.test(n)) return { category: "drink", why: "命中饮品词" };
  if (SOUP.test(n) && !SOUP_MAIN.test(n)) return { category: "soup", why: "命中汤/羹，且不是汤面/汤饭" };
  if (MAIN_TAIL.test(n)) return { category: "main", why: "词尾是饭/面/粉/堡等，优先于中间的“肠、排”" };
  if (SNACK.test(n)) return { category: "snack", why: "命中串/肠/薯等小吃词" };
  if (SNACK_TAIL.test(n)) return { category: "snack", why: "词尾是菜/蛋/豆皮等配菜" };
  if (MAIN.test(n)) return { category: "main", why: "命中饭/面/粉等主食词" };
  return { category: "unknown", why: "没有可靠线索，留待人工" };
}
