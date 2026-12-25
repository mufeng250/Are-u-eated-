import { loadEnvConfig } from "@next/env";
import { readFile } from "node:fs/promises";
import { pgMode,pgSql } from "../lib/cloudbase-pg";
loadEnvConfig(process.cwd());
async function main(){if(!pgMode())throw Error("PostgreSQL required");for(const sql of (await readFile("cloudbase/ai-settings.sql","utf8")).split("-- statement-break"))if(sql.trim())await pgSql(sql);console.log("Private account API settings initialized. Existing records preserved; credentials not printed.");}
main().catch(()=>{console.error("API settings migration failed; check CloudBase PostgreSQL permissions and connectivity.");process.exitCode=1;});
