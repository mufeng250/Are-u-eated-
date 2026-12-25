import type { MenuItem } from "./types";
import { storeId } from "./stores";

export type Signal = { dishId: string; kind: "view" | "cart" | "order" | "like" | "dislike"; at: string };
export type PersonalStatus = { active: boolean; reason: string; signalCount: number };
const weights = { view: 1, cart: 2, order: 5, like: 6, dislike: -8 };
export type Profile = { scores: Map<string, number>; stores: Map<string, number>; categories: Map<string, number>; disliked: Set<string>; reasons: Map<string, string>; count: number };
export function buildProfile(menu: MenuItem[], signals: Signal[], mode: "demo" | "live", now = Date.now()): Profile {
  const profile: Profile = { scores: new Map(), stores: new Map(), categories: new Map(), disliked: new Set(), reasons: new Map(), count: 0 };
  const byId = new Map(menu.map(d => [d.id, d]));
  const daily = new Map<string, number>();
  const orders = new Map<string, number>();
  for (const s of signals) {
    const d = byId.get(s.dishId), rawAge = (now - Date.parse(s.at)) / 86400000;
    if (!d || !Number.isFinite(rawAge) || rawAge < -5/1440 || rawAge > 180) continue;
    const age=Math.max(0,rawAge); // Allow small database/application clock skew.
    const key = `${s.dishId}:${s.kind}:${new Date(Date.parse(s.at)+8*3600000).toISOString().slice(0,10)}`, cap = s.kind === "view" ? 1 : s.kind === "cart" ? 2 : Infinity;
    if ((daily.get(key) || 0) >= cap) continue;
    daily.set(key, (daily.get(key) || 0) + 1);
    const score = weights[s.kind] * Math.pow(0.5, age / 30);
    profile.scores.set(d.id, (profile.scores.get(d.id) || 0) + score);
    // Negative dish feedback must not condemn every item in that shop/category.
    if (score > 0) {
      const shop = storeId(d, mode);
      profile.stores.set(shop, (profile.stores.get(shop) || 0) + score);
      if (d.subcategory && d.category_verified) profile.categories.set(d.subcategory, (profile.categories.get(d.subcategory) || 0) + score);
    }
    if (s.kind === "dislike") profile.disliked.add(d.id);
    if (s.kind === "order") orders.set(d.id, (orders.get(d.id) || 0) + 1);
    if (s.kind === "like") profile.reasons.set(d.id, "你点赞过这道菜");
    else if (s.kind === "order" && profile.reasons.get(d.id)!=="你点赞过这道菜") profile.reasons.set(d.id, "你之前点过这道菜（演示订单）");
    else if (s.kind === "cart" && (!profile.reasons.has(d.id)||profile.reasons.get(d.id)==="你最近浏览过这道菜")) profile.reasons.set(d.id, "你曾将这道菜加入购物车");
    else if (s.kind === "view" && !profile.reasons.has(d.id)) profile.reasons.set(d.id, "你最近浏览过这道菜");
    profile.count++;
  }
  for (const [id, count] of orders) if (count > 1 && !signals.some(s => s.dishId === id && s.kind === "like")) profile.reasons.set(id, "你多次点过这道菜（演示订单）");
  return profile;
}
export function affinity(d: MenuItem, p: Profile | undefined, mode: "demo" | "live") {
  if (!p) return 0;
  if (p.disliked.has(d.id)) return -100;
  return Math.min(30, p.scores.get(d.id) || 0) + Math.min(4, (p.stores.get(storeId(d, mode)) || 0) * .15)
    + (d.category_verified && d.subcategory ? Math.min(3, (p.categories.get(d.subcategory) || 0) * .1) : 0);
}
export function personalReason(d: MenuItem, p: Profile | undefined, mode: "demo" | "live") {
  if (!p || affinity(d, p, mode) <= 0) return null;
  return p.reasons.get(d.id) || ((p.stores.get(storeId(d, mode)) || 0) > 0 ? "来自你曾浏览、加购或点过的店家" : "与你关注过的已核实细分类相同");
}
export function rankPersonal(menu: MenuItem[], p: Profile | undefined, mode: "demo" | "live") {
  return [...menu].sort((a, b) => affinity(b, p, mode) - affinity(a, p, mode) || (a.price ?? 501) - (b.price ?? 501) || a.id.localeCompare(b.id));
}
// Reserve two discovery slots in six cards, limiting one shop to three cards.
export function discover(menu: MenuItem[], p: Profile | undefined, mode: "demo" | "live", limit = 6) {
  const ranked = rankPersonal(menu.filter(d => !p?.disliked.has(d.id)), p, mode), selected: MenuItem[] = [];
  const add = (d: MenuItem) => { if (selected.length < limit && !selected.some(x => x.id === d.id) && selected.filter(x => storeId(x, mode) === storeId(d, mode)).length < 3) selected.push(d); };
  for (const d of ranked) { if (selected.length >= Math.max(1, limit - 2)) break; add(d); }
  for (const d of [...ranked].sort((a, b) => affinity(a, p, mode) - affinity(b, p, mode))) add(d);
  return selected;
}
