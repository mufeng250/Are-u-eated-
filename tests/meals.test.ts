import { describe,it,expect } from "vitest";
import { compositionSchema,defaultComposition,presetInputSchema } from "../lib/meal-types";
import { bundleCandidates,materializeBundle } from "../lib/bundle-engine";
import { defaultConstraints,type MenuItem } from "../lib/types";
import { sampleMenu } from "../lib/sample-menu";
import { addCartItems } from "../lib/commerce-types";
// Generic anonymous items have no dish identity → intentionally unknown spice for these engine tests.
const item=(id:string,category:MenuItem["category"],price:number|null,location="窗口一"):MenuItem=>({id,category,price,location,canteen:"食堂",name:`超值自选${id}`,spice:null,ingredients:[],ingredients_verified:false,source_id:"s",verified_at:"2026-10-27",source_label:"示例"});
const menu=[item("rice","main",12),item("noodles","main",10),item("tea","drink",4,"窗口二"),item("water","drink",3,"窗口二"),item("unknown",undefined,1),item("unpriced","main",null)];
const c={...defaultConstraints,budget:16};
describe("套餐组成与分类",()=>{
  it("默认一份主食一份饮品，允许无主食的下午茶模板",()=>{
    expect(compositionSchema.parse(defaultComposition)).toEqual(defaultComposition);
    expect(compositionSchema.safeParse({...defaultComposition,main:0,drink:2}).success).toBe(true);
  });
  it.each([0,7,-1,1.5])("拒绝总数或数量边界%s",n=>{
    expect(compositionSchema.safeParse({main:n,snack:0,drink:0,soup:0,dessert:0}).success).toBe(false);
  });
  it("拒绝额外字段、总数超限、过长或空白预设名称",()=>{
    expect(compositionSchema.safeParse({...defaultComposition,main:6}).success).toBe(false);
    expect(compositionSchema.safeParse({...defaultComposition,userId:"forged"}).success).toBe(false);
    expect(presetInputSchema.safeParse({name:" ",composition:defaultComposition}).success).toBe(false);
    expect(presetInputSchema.safeParse({name:"a".repeat(21),composition:defaultComposition}).success).toBe(false);
  });
  it("120样人工分类不留待分类；未标注配饭的煲和水煮菜不是主食",()=>{
    expect(sampleMenu.every(i=>i.category&&i.category!=="unknown")).toBe(true);
    expect(sampleMenu.find(i=>i.name==="鸡公煲")?.category).toBe("snack");
    expect(sampleMenu.find(i=>i.name==="水煮鱼")?.category).toBe("snack");
    expect(sampleMenu.find(i=>i.name==="珍珠奶茶")?.category).toBe("drink");
    expect(sampleMenu.every(i=>!i.ingredients_verified)).toBe(true);
  });
});
describe("合规候选套餐",()=>{
  it("整套整数分预算，分类及数量准确，允许跨店",()=>{
    const result=bundleCandidates(menu,c,defaultComposition,"demo");expect(result.candidates).toHaveLength(4);
    for(const p of result.candidates){expect(p.totalCents).toBeLessThanOrEqual(1600);expect(p.items.reduce((n,i)=>n+i.quantity,0)).toBe(2);expect(p.items.some(i=>i.dish.id==="unknown"||i.dish.id==="unpriced")).toBe(false);}
    const materialized=materializeBundle(result.candidates[0],c,defaultComposition,"demo");expect(materialized.storeCount).toBe(2);expect(materialized.reason).toContain("不含配送费");
  });
  it("同款合并数量，预算按总份数累计",()=>{
    const composition={...defaultComposition,main:3,drink:0};
    const result=bundleCandidates([menu[1]],{...c,budget:30},composition,"demo");
    expect(result.candidates[0].items[0].quantity).toBe(3);expect(result.candidates[0].totalCents).toBe(3000);
    expect(bundleCandidates([menu[1]],{...c,budget:29.99},composition,"demo").candidates).toHaveLength(0);
  });
  it("先执行忌口、过敏、辣度与食堂约束，不用分类冒充已核实食材",()=>{
    for(const patch of [{avoid:["花生"]},{allergies:["花生"]},{spice:"none" as const},{canteen:"另一食堂"}])expect(bundleCandidates(menu,{...c,...patch},defaultComposition,"demo").candidates).toHaveLength(0);
    const verified=menu.map(i=>({...i,ingredients:["花生"],ingredients_verified:true}));expect(bundleCandidates(verified,{...c,allergies:["花生"]},defaultComposition,"demo").candidates).toHaveLength(0);
  });
  it("缺类与预算不足区分，未分类商品不补位",()=>{
    expect(bundleCandidates(menu,c,{...defaultComposition,drink:0,soup:1},"demo").missing).toContain("soup");
    expect(bundleCandidates(menu,{...c,budget:12},defaultComposition,"demo").missing).toEqual([]);
    expect(bundleCandidates(menu,{...c,budget:12},defaultComposition,"demo").candidates).toHaveLength(0);
  });
  it("换一套排除组合，仍可复用同款商品；数据模式有独立组合ID",()=>{
    const first=bundleCandidates(menu,c,defaultComposition,"demo").candidates;
    const next=bundleCandidates(menu,c,defaultComposition,"demo",[first[0].id]);expect(next.candidates).toHaveLength(3);expect(next.candidates.some(p=>p.id===first[0].id)).toBe(false);
    expect(bundleCandidates(menu,c,defaultComposition,"demo",first.map(p=>p.id)).exhausted).toBe(true);
    expect(bundleCandidates(menu,c,defaultComposition,"live").candidates[0].id).not.toBe(first[0].id);
  });
  it("有界搜索保留不同主食，不会被廉价粥组合完全占据",()=>{
    const generated=bundleCandidates(sampleMenu,{...c,budget:20},defaultComposition,"demo");expect(generated.candidates.length).toBeLessThanOrEqual(80);
    expect(generated.candidates.some(p=>p.items.some(i=>i.dish.name==="香菇滑鸡饭"))).toBe(true);
  });
});
describe("整套加购原子性",()=>{
  it("跨店同款合并，校园与示例隔离",()=>{
    expect(addCartItems([{id:"a",mode:"demo",quantity:1}],[{id:"a",mode:"demo",quantity:2},{id:"a",mode:"live",quantity:1}])).toEqual([{id:"a",mode:"demo",quantity:3},{id:"a",mode:"live",quantity:1}]);
  });
  it("后面的商品超限时整套失败，不修改原购物车",()=>{
    const original=[{id:"a",mode:"demo" as const,quantity:99}];
    expect(()=>addCartItems(original,[{id:"b",mode:"demo",quantity:1},{id:"a",mode:"demo",quantity:1}])).toThrow("整套未加入");expect(original).toEqual([{id:"a",mode:"demo",quantity:99}]);
  });
  it("超过种类上限和非法数量均不能部分加入",()=>{
    const original=Array.from({length:200},(_,i)=>({id:String(i),mode:"demo" as const,quantity:1}));
    expect(()=>addCartItems(original,[{id:"new",mode:"demo",quantity:1}])).toThrow("整套未加入");
    expect(()=>addCartItems([],[{id:"new",mode:"demo",quantity:0}])).toThrow();expect(original).toHaveLength(200);
  });
});
