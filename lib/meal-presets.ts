import { pgSql,pgMode } from "./cloudbase-pg";
import { AppError } from "./errors";
import { presetInputSchema,compositionSchema,type MealPreset } from "./meal-types";
function configured(){if(!pgMode())throw new AppError(503,"套餐预设需要已初始化的 CloudBase PostgreSQL。");}
function failure(error:unknown):never{
  if(error instanceof AppError)throw error;
  const message=String((error as Error)?.message||"");
  if(message.includes("PRESET_LIMIT"))throw new AppError(409,"最多保存10个套餐预设，请先删除一个。");
  if(message.includes("PRESET_NOT_FOUND"))throw new AppError(404,"预设不存在或不属于当前账号。");
  throw new AppError(503,"套餐预设暂不可用，请稍后重试或检查数据库迁移。");
}
export async function listMealPresets(user:string):Promise<MealPreset[]>{
  configured();try{const rows=await pgSql("select id,name,composition,updated_at from public.campus_meal_presets where user_id=$1 order by updated_at desc",[user]);
    return rows.map((r:{id:string;name:string;composition:unknown;updated_at:string})=>({id:r.id,name:r.name,composition:compositionSchema.parse(r.composition),updatedAt:r.updated_at}));
  }catch(e){return failure(e);}
}
export async function saveMealPreset(user:string,raw:unknown,id?:string){
  configured();const parsed=presetInputSchema.safeParse(raw);
  if(!parsed.success)throw new AppError(400,"预设名称需为1～20字，套餐组成需为1～6份，不能附带身份字段。");
  const input=parsed.data;try{
    const rows=await pgSql("select public.save_campus_meal_preset($1,$2,$3::jsonb,$4::uuid) as id",[user,input.name,JSON.stringify(input.composition),id||null]);
    const saved=(await listMealPresets(user)).find(p=>p.id===rows[0].id);
    if(!saved)throw new AppError(409,"预设已在其他设备删除，请重新读取。");
    return saved;
  }catch(e){return failure(e);}
}
export async function deleteMealPreset(user:string,id:string){
  configured();try{const rows=await pgSql("delete from public.campus_meal_presets where id=$1::uuid and user_id=$2 returning id",[id,user]);if(!rows.length)throw new AppError(404,"预设不存在或不属于当前账号。");}catch(e){failure(e);}
}
