import type { MenuItem, Constraints } from "./types";
export const spiceLabels={none:"不辣",mild:"微辣",hot:"辣味"} as const;
// A spicy component cannot be overridden by a nonspicy component in a mixed SKU.
// Only explicit wording is evidence; names like 麻辣烫/可乐/酸汤 do not establish a level.
export function namedSpice(name:string):MenuItem["spice"] {
  const stripped=name.replace(/(?:不辣|无辣|免辣|微辣)/g,"");
  if(/香辣|重辣|中辣|特辣|辣味|辣子|辣堡/.test(stripped))return "hot";
  if(/微辣/.test(name))return "mild";
  if(/不辣|无辣|免辣/.test(name))return "none";
  return null;
}
export function effectiveSpice(d:Pick<MenuItem,"name"|"spice">){return d.spice??namedSpice(d.name);}
export function isDrinkWithoutSpice(d:MenuItem){return d.category==="drink"&&d.category_verified===true&&d.meal_kind!=="combo"&&effectiveSpice(d)===null;}
export function matchesSpice(d:MenuItem,c:Constraints){
  if(c.spice==="any")return true;
  const level=effectiveSpice(d);
  if(level!==null)return level===c.spice;
  return isDrinkWithoutSpice(d)||c.allowUnknownSpice===true;
}
export function withSpiceEvidence(d:MenuItem):MenuItem {
  const inferred=d.spice===null?namedSpice(d.name):null;
  return inferred?{...d,spice:inferred,spice_source:"name"}:d;
}
