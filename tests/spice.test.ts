import { describe,it,expect } from "vitest";
import { namedSpice,withSpiceEvidence } from "../lib/spice";
import { filterMenu,evidence,parseLocal,mergeExtracted } from "../lib/engine";
import { defaultConstraints,type MenuItem } from "../lib/types";
const dish=(patch:Partial<MenuItem>={}):MenuItem=>({id:"meal",name:"鸡肉饭",category:"main",price:10,spice:null,canteen:"食堂",location:"窗口",ingredients:[],ingredients_verified:false,source_id:"test",source_label:"测试菜单",verified_at:"2026-11-17T00:00:00Z",...patch});
const c={...defaultConstraints,spice:"none" as const,budget:20};
describe("spice information and explicit pending opt-in",()=>{
 it("reads explicit title labels, not generic dish identity",()=>{expect(namedSpice("鸡肉卷（不辣）")).toBe("none");expect(namedSpice("麻辣烫（骨汤清汤不辣）" )).toBe("none");expect(namedSpice("麻辣烫（骨汤微辣）")).toBe("mild");expect(namedSpice("香辣鸡腿堡")).toBe("hot");for(const n of ["麻辣烫","番茄汤","红烧肉","奶茶"])expect(namedSpice(n)).toBeNull();});
 it("does not label mixed spicy/nonspicy SKUs nonspicy",()=>{expect(namedSpice("不辣鸡肉卷＋香辣鸡翅")).toBe("hot");});
 it("retains confirmed drinks without pretending they are nonspicy",()=>{const drink=dish({id:"drink",name:"可乐",category:"drink",category_verified:true});expect(filterMenu([drink],c)).toHaveLength(1);expect(withSpiceEvidence(drink).spice).toBeNull();expect(evidence(drink,c).matches.join("")).not.toContain("菜单标注不辣");});
 it("does not exempt unknown classifications, mixed combos or explicit spicy drinks",()=>{expect(filterMenu([dish({category:"drink"}),dish({category:"drink",category_verified:true,meal_kind:"combo"}),dish({name:"辣味饮料",category:"drink",category_verified:true})],c)).toEqual([]);});
 it("requires explicit opt-in to unknown food and still rejects known spicy food",()=>{const unknown=dish(),hot=dish({id:"hot",spice:"hot"});expect(filterMenu([unknown,hot],c)).toEqual([]);const chosen=filterMenu([unknown,hot],{...c,allowUnknownSpice:true});expect(chosen.map(d=>d.id)).toEqual(["meal"]);expect(evidence(chosen[0],{...c,allowUnknownSpice:true}).matches.join("")).toContain("辣度待确认");});
 it("preserves allergy, budget and canteen limits after opt-in",()=>{const chosen={...c,allowUnknownSpice:true};expect(filterMenu([dish()],{...chosen,allergies:["花生"]})).toEqual([]);expect(filterMenu([dish({price:30})],chosen)).toEqual([]);expect(filterMenu([dish()],{...chosen,canteen:"另一食堂"})).toEqual([]);});
 it("does not overwrite maintained spice or invent metadata writes",()=>{const d=dish({name:"鸡肉卷（不辣）"});expect(withSpiceEvidence(d).spice).toBe("none");expect(d.spice).toBeNull();expect(withSpiceEvidence({...d,spice:"mild"}).spice).toBe("mild");});
 it("keeps opt-in across followups but fresh taste choice restores strict mode",()=>{const allowed=parseLocal("包含辣度待确认餐品",c);expect(allowed.allowUnknownSpice).toBe(true);expect(mergeExtracted(allowed,{spice:"none"}).allowUnknownSpice).toBe(true);expect(parseLocal("便宜一点",allowed).allowUnknownSpice).toBe(true);expect(parseLocal("要不辣",allowed).allowUnknownSpice).toBe(false);expect(parseLocal("口味改为不限",c).spice).toBe("any");});
});
