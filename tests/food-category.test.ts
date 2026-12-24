import { describe, expect, it } from "vitest";
import { classifyDish, isFunctionalOption } from "@/lib/food-category";

const c = (n: string) => classifyDish(n).category;

describe("菜品用途分类（后缀优先 + 排除表）", () => {
  it("套餐一律归主食，不被名字里的饮料带偏", () => {
    expect(c("套餐5：劲脆鸡腿堡+薯条+可乐")).toBe("main");
    expect(c("香辣鸡腿堡+薯条+鸡块+可乐")).toBe("main");
    expect(c("麻辣烫（番茄味）四荤五素套餐（随机）带主食（米面粉）选一备注）")).toBe("main");
  });

  it("串/肠/薯 归小吃，哪怕名字里有“面”", () => {
    expect(c("面筋串")).toBe("snack");
    expect(c("年糕串")).toBe("snack");
    expect(c("卤香肠")).toBe("snack");
    expect(c("开花肠")).toBe("snack");
    expect(c("骨肉相连（2）")).toBe("snack");
    expect(c("美式薯条（中）")).toBe("snack");
  });

  it("饮品归饮品，但茶叶蛋是例外", () => {
    expect(c("高山四季春茶")).toBe("drink");
    expect(c("冰鲜柠檬水")).toBe("drink");
    expect(c("百事可乐（中杯）")).toBe("drink");
    expect(c("茶叶蛋")).toBe("snack");
  });

  it("甜品、汤与主食的边界", () => {
    expect(c("雪王大圣代")).toBe("dessert");
    expect(c("三重抹茶慕斯")).toBe("dessert");
    expect(c("紫菜蛋花汤")).toBe("soup");
    expect(c("牛骨汤面")).toBe("main"); // 带“汤”但是面
    expect(c("招牌鱼粉")).toBe("main");
    expect(c("多汁烧麦")).toBe("main");
  });

  it("词尾优先：带“肠/排”的盖浇饭仍然是主食", () => {
    expect(c("卤汁肉肠饭")).toBe("main");
    expect(c("鸡排炒饭（店长推荐）")).toBe("main");
    expect(c("甜辣鸭翅根饭")).toBe("main");
  });

  it("店铺先验：奶茶店的东西默认算饮品", () => {
    const at = (n: string) => classifyDish({ name: n, venue: "商业街 · 古茗奶茶" }).category;
    expect(at("茉莉奶绿")).toBe("drink");
    expect(at("超A多肉葡萄")).toBe("drink");
    expect(at("云深幽兰")).toBe("drink");
    expect(classifyDish({ name: "香菇青菜包", venue: "食堂1楼 · 包子叔叔" }).category).toBe("main");
    expect(classifyDish({ name: "卤豆干", venue: "商业街 · 印象沙县" }).category).toBe("snack");
    expect(classifyDish({ name: "A超值自选四件套", venue: "食堂3楼 · 仕德乐汉堡炸鸡" }).category).toBe("main");
    expect(classifyDish({ name: "三重抹茶慕斯", venue: "商业街 · 古茗奶茶" }).category).toBe("dessert");
  });

  it("全角加号也算套餐，不会因为“酸汤”两字掉进汤里", () => {
    expect(c("酸汤肥牛➕米饭➕分开装")).toBe("main");
    expect(c("酸汤肉片➕米饭➕分开装")).toBe("main");
  });

  it("功能性选项单独识别：不是菜，不参与推荐", () => {
    expect(isFunctionalOption("加量加量")).toBe(true);
    expect(isFunctionalOption("加粉加面")).toBe(true);
    expect(isFunctionalOption("【加料】鸡蛋")).toBe(true);
    expect(isFunctionalOption("加饭")).toBe(true);
    expect(isFunctionalOption("加青菜")).toBe(true); // 「加青菜」也是让老板多给一把，不是独立菜品
    expect(isFunctionalOption("套餐5：劲脆鸡腿堡+薯条+可乐")).toBe(false);
  });

  it("认不出来的留空，不瞎猜", () => {
    expect(c("加青菜")).toBe("snack");
    expect(classifyDish("").category).toBe("unknown");
    expect(classifyDish("神秘料理X").category).toBe("unknown");
  });
});
