import type { MenuItem } from "./types";
import audit from "../docs/menu-audit.json";
import { sampleCategory } from "./sample-categories";
export const MENU_SOURCE =
  "https://www.lixin.edu.cn/gk/xxgklm/hqbz/hjstgl/116666.htm";
export const PHOTO_SOURCES = {
  rice: "https://www.pexels.com/photo/selective-focus-photography-of-fried-rice-in-bowl-343871/",
  noodles:
    "https://www.pexels.com/photo/top-view-of-noodles-in-a-bowl-4223927/",
  dumplings: "https://www.pexels.com/photo/plate-with-dumplings-6440086/",
};
const groups: {
  window: string;
  image?: keyof typeof PHOTO_SOURCES;
  portion: string;
  items: [string, number, string?][];
}[] = [
  {
    window: "鸡公煲档口",
    image: "rice",
    portion: "份",
    items: [
      ["回锅肉饭", 13],
      ["宫保鸡丁饭", 13],
      ["鱼香茄子饭", 13],
      ["香菇滑鸡饭", 14],
      ["皇上皇饭", 14],
      ["小炒肉饭", 14],
      ["土豆牛腩饭", 16],
      ["尖椒肥肠饭", 16],
    ],
  },
  {
    window: "茄汁面档口",
    image: "noodles",
    portion: "份",
    items: [
      ["牛骨汤面", 8],
      ["重庆小面", 8],
      ["乌冬面", 9],
      ["番茄鸡蛋面", 9],
      ["陕西拌面皮", 9],
      ["老坛酸菜面", 9],
      ["火腿酸汤面", 10],
      ["酸辣笋尖面", 10],
      ["韩式炸酱面", 10],
      ["鸡丝麻酱面", 11],
      ["酸菜鸡丝面", 11],
      ["香菇肉酱面", 12],
    ],
  },
  {
    window: "水饺档口",
    image: "dumplings",
    portion: "15只/份",
    items: [
      ["香菇肉水饺", 10],
      ["三鲜水饺", 10],
      ["玉米肉水饺", 10],
      ["荠菜肉水饺", 10],
      ["芹菜鲜肉水饺", 10],
      ["白菜鲜肉水饺", 10],
      ["韭菜鲜肉水饺", 10],
      ["韭菜鸡蛋水饺", 10],
      ["东北酸菜水饺", 10],
      ["大葱猪肉", 10],
    ],
  },
];
// Appended after the original 30 records to preserve their fallback IDs.
// All additional prices were checked against the same public 2022–2023 table.
groups.push(
  {
    window: "鸡公煲档口", portion: "份", items: [
      ["鸡公煲", 14], ["排骨煲", 16], ["牛腩煲", 16], ["大肠煲", 16],
    ],
  },
  {
    window: "茄汁面档口", image: "noodles", portion: "份", items: [
      ["鸡捞面", 12], ["火腿乌冬面", 12], ["泡椒鸡杂面", 12],
      ["陕西油泼面", 12], ["上海辣肉面", 12], ["biangbiang面", 12],
      ["海鲜乌冬面", 13], ["岐山臊子面", 13], ["牛肉粉", 16],
      ["私房牛肉面", 16], ["酸菜牛肉面", 16], ["金牌猪手面", 16],
      ["红烧排骨面", 16], ["红烧肥肠面", 16], ["牛肉乌冬面", 16],
      ["网红剁椒面", 10], ["椒麻鸡丝面", 11],
    ],
  },
  {
    window: "水饺档口", image: "dumplings", portion: "15只/份", items: [
      ["茴香猪肉水饺", 10], ["豆角猪肉水饺", 10], ["虾仁玉米水饺", 18],
      ["牛肉水饺", 18], ["羊肉水饺", 18],
    ],
  },
  {
    window: "糖水粥铺档口", portion: "杯（容量未标注）", items: [
      ["黑米粥（中杯）", 3.5, "中杯M（容量未标注）"],
      ["燕麦葡萄粥（中杯）", 3.5, "中杯M（容量未标注）"],
      ["红豆薏仁粥（中杯）", 3.5, "中杯M（容量未标注）"],
      ["酒酿小丸子（中杯）", 3.5, "中杯M（容量未标注）"],
      ["小米南瓜粥（中杯）", 3.5, "中杯M（容量未标注）"],
      ["红枣银耳汤（中杯）", 3.5, "中杯M（容量未标注）"],
      ["木瓜牛奶粥（中杯）", 4.5, "中杯M（容量未标注）"],
      ["香芋丸子沙（中杯）", 4.5, "中杯M（容量未标注）"],
      ["奶香玉米汁（中杯）", 5.5, "中杯M（容量未标注）"],
      ["西米露（中杯）", 3.5, "中杯M（容量未标注）"],
      ["绿豆汤（中杯）", 3.5, "中杯M（容量未标注）"],
      ["酸梅汤（中杯）", 3.5, "中杯M（容量未标注）"],
      ["柠檬水（中杯）", 3.5, "中杯M（容量未标注）"],
      ["红豆奶（中杯）", 4.5, "中杯M（容量未标注）"],
      ["龟苓膏（中杯）", 4.5, "中杯M（容量未标注）"],
      ["双皮奶（中杯）", 4.5, "中杯M（容量未标注）"],
      ["杨枝甘露（中杯）", 7, "中杯M（容量未标注）"],
      ["巧克力布丁（中杯）", 5.5, "中杯M（容量未标注）"],
      ["原味奶茶", 4], ["珍珠奶茶", 5], ["布丁奶茶", 5.5],
      ["仙草奶茶", 5.5], ["椰果奶茶", 5.5],
      ["桂花藕粉", 4.5, "份（规格未标注）"],
      ["草莓奶昔", 5.5], ["香蕉奶昔", 5.5], ["抹茶奶绿", 6],
      ["蜂蜜柚子茶", 5.5], ["芋圆香芋奶", 6], ["柳橙汁", 5.5], ["蓝莓酸奶", 5.5],
    ],
  },
  {
    window: "川湘荟档口", portion: "份", items: [
      ["水煮鱼", 14], ["水煮仔鸡", 14], ["水煮毛血旺", 14],
      ["水煮三鲜丸子", 14], ["水煮肠血", 14], ["水煮小酥肉", 14],
      ["水煮五花肉", 16], ["水煮肥肠", 16], ["水煮牛肉", 16], ["水煮肥牛卷", 16],
    ],
  },
  {
    window: "极速快炒档口", portion: "份", items: [
      ["番茄鸡蛋", 8], ["肉丝跑蛋", 10], ["尖椒炒蛋", 10],
      ["三丝盖浇饭", 12], ["扬州蛋炒饭", 12], ["腊肠蛋炒饭", 12],
      ["牛肉炒饭", 14], ["本帮炒年糕", 12], ["鸡肉炒饭", 12],
      ["农家小炒肉", 13], ["土豆牛腩", 16],
    ],
  },
  {
    window: "DIY档口", portion: "份", items: [
      ["小酥肉砂锅", 14], ["雪花肥牛砂锅", 15], ["三鲜砂锅", 11],
      ["里脊肉砂锅", 14], ["香辣鸡肉砂锅", 13], ["番茄牛肉丸砂锅", 13],
      ["番茄鱼丸砂锅", 13], ["番茄肥牛鱼粉", 15], ["番茄牛肉丸鱼粉", 13],
      ["番茄鱼丸鱼粉", 13], ["番茄鱼豆腐鱼粉", 13], ["招牌鱼粉", 13],
    ],
  },
);
// Reuse the same reviewed evidence as the database, never infer verification from a name.
const reviewedDemo = audit.filter(row => row.mode === "demo" && row.metadata.category_verified);
export const sampleMenu: MenuItem[] = groups
  .flatMap((group) =>
    group.items.map(([name, price, portion]) => ({
      name,
      category: sampleCategory(group.window,name),
      price,
      canteen: "网络示例 · 立信新苑食堂",
      location: `二楼 · ${group.window}`,
      portion: portion || group.portion,
      spice: null,
      ingredients: [],
      ingredients_verified: false,
      dataset: "demo" as const,
      source_url: MENU_SOURCE,
      source_date: "2022-09-21",
      source_id: "public-lixin-2022",
      source_label: "2022–2023 学年公开价目表 · 历史价格，仅作演示",
      verified_at: "2026-10-27T00:00:00.000Z",
      ...(group.image ? {
        image_url: `/demo-food/${group.image}.jpg`,
        image_source: PHOTO_SOURCES[group.image],
      } : {}),
    })),
  )
  .map((item, index) => {
    const review = reviewedDemo.find(row =>
      row.name === item.name && row.location === item.location && row.verifiedAt === item.verified_at &&
      row.sourceUrl === item.source_url && row.sourceDate === item.source_date &&
      row.metadata.category === item.category && row.metadata.meal_kind === "single" && !row.metadata.is_option
    );
    return {
      ...item,
      id: `sample-${String(index + 1).padStart(3, "0")}`,
      category_verified: !!review,
      ...(review ? { meal_kind: "single" as const, subcategory: review.metadata.subcategory } : {}),
    };
  });
