import { loadEnvConfig } from "@next/env";
import { readFile } from "node:fs/promises";
import { pgMode,pgSql } from "../lib/cloudbase-pg";
loadEnvConfig(process.cwd());
async function main(){
  if(!pgMode())throw new Error("PostgreSQL required");
  for(const sql of (await readFile("cloudbase/personalization.sql","utf8")).split("-- statement-break"))if(sql.trim())await pgSql(sql);
  console.log("Personalization migration complete. Private tables and functions ready; existing menus, orders and feedback preserved.");
}
main().catch((e)=>{let reason=String(e?.message||"Unknown error");for(const v of Object.values(process.env))if(v&&v.length>=12)reason=reason.split(v).join("[redacted]");console.error("Personalization migration failed:",reason.slice(0,300));process.exitCode=1;});
