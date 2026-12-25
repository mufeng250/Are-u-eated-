import { z } from "zod";
import { pgSql } from "./cloudbase-pg";
import { buildProfile, type Signal, type Profile, type PersonalStatus } from "./personalization-engine";
import type { MenuItem } from "./types";
export const eventSchema = z.object({ id: z.string().uuid(), mode: z.enum(["demo", "live"]), dishId: z.string().min(1).max(80), kind: z.enum(["view", "cart"]) }).strict();
export async function personalSettings(user: string) {
  const rows = await pgSql("select enabled,reset_at from public.personal_settings where user_id=$1", [user]);
  return { enabled: rows[0]?.enabled ?? true };
}
export async function setPersonalSettings(user: string, enabled: boolean) {
  await pgSql("with locked as materialized(select pg_advisory_xact_lock(hashtextextended($1,17))) insert into public.personal_settings(user_id,enabled) select $1,$2 from locked where true on conflict(user_id) do update set enabled=excluded.enabled", [user, enabled]);
}
export async function resetPersonal(user: string) {
  // Same lock as event recording: no half-reset or late insert can reintroduce old events.
  await pgSql("select public.reset_personal_history($1)", [user]);
}
export async function recordEvent(user: string, value: unknown) {
  const e = eventSchema.parse(value);
  return pgSql("select public.record_personal_event($1,$2::uuid,$3,$4,$5) as recorded", [user, e.id, e.mode, e.dishId, e.kind]);
}
export type PersonalContext = { profile?: Profile; status: PersonalStatus };
export async function loadPersonal(user: string | null, menu: MenuItem[], mode: "demo" | "live"): Promise<PersonalContext> {
  if (!user) return { status: { active: false, signalCount: 0, reason: "登录后根据历史浏览、加购、订单和评价推荐" } };
  try {
    if (!(await personalSettings(user)).enabled) return { status: { active: false, signalCount: 0, reason: "个性化推荐已关闭" } };
    const signals = await readPersonalSignals(user,mode);
    const profile = buildProfile(menu, signals, mode);
    return { profile, status: { active: profile.count > 0, signalCount: profile.count, reason: profile.count ? "已参考你的历史行为；当前条件优先" : "先逛逛，推荐会逐渐更懂你" } };
  } catch {
    return { status: { active: false, signalCount: 0, reason: "个人记录暂不可用，本次使用通用推荐" } };
  }
}

export async function readPersonalSignals(user:string,mode:"live"|"demo"):Promise<Signal[]> {
  return await pgSql(`with baseline as(select coalesce((select reset_at from public.personal_settings where user_id=$1),'-infinity'::timestamptz) as since)
      select e.dish_id as "dishId",e.kind,e.created_at as at from public.personal_events e,baseline b where e.user_id=$1 and e.mode=$2 and e.created_at>b.since and e.created_at>=now()-interval '180 days'
      union all select i.dish_id,'order',o.paid_at from public.campus_orders o join public.campus_order_items i on i.order_id=o.id,baseline b where o.user_id=$1 and o.mode=$2 and o.status='paid_demo' and o.paid_at>b.since and o.paid_at>=now()-interval '180 days'
      union all select f.dish_id,case when f.reaction=1 then 'like' else 'dislike' end,f.updated_at from public.dish_feedback f join public.menu_items m on m.id=f.dish_id,baseline b where f.user_id=$1 and m.data->>'dataset'=$2 and f.reaction<>0 and f.updated_at>b.since and f.updated_at>=now()-interval '180 days'`, [user, mode]) as Signal[];
}
