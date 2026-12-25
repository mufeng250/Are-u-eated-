import { loadEnvConfig } from "@next/env";
import { readFile } from "node:fs/promises";
import { pgMode,pgSql } from "../lib/cloudbase-pg";
import { menuKey } from "../lib/db";
import { sampleMenu } from "../lib/sample-menu";
loadEnvConfig(process.cwd());
async function main(){
  if(!pgMode())throw new Error("PostgreSQL required");
  for(const sql of (await readFile("cloudbase/meals.sql","utf8")).split("-- statement-break"))if(sql.trim())await pgSql(sql);
  const categories=sampleMenu.map(item=>({id:menuKey(item,"demo"),category:item.category}));
  const changed=await pgSql("update public.menu_items m set data=jsonb_set(m.data,'{category}',to_jsonb(x.category)) from jsonb_to_recordset($1::jsonb) as x(id text,category text) where m.id=x.id and m.data->>'dataset'='demo' and coalesce(m.data->>'category','unknown')='unknown' returning m.id",[JSON.stringify(categories)]);
  console.log(`Private meal presets initialized; categorized ${changed.length} existing demo records. Prices, IDs and campus data preserved.`);
}
main().catch(()=>{console.error("Meal migration failed. Check CloudBase PostgreSQL configuration and permissions.");process.exitCode=1;});
