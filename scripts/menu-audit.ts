import { loadEnvConfig } from "@next/env";
import { mkdir,readFile,writeFile } from "node:fs/promises";
import { getMenu,menuKey } from "../lib/db";
import { sampleMenu } from "../lib/sample-menu";
import { reviewMetadata } from "../lib/menu-metadata";
import { pgSql } from "../lib/cloudbase-pg";
import type { MenuItem } from "../lib/types";
loadEnvConfig(process.cwd());
async function main(){
  if(process.argv.includes("--apply")){
    const rows=JSON.parse(await readFile("docs/menu-audit.json","utf8"));
    const changes=await pgSql(`update public.menu_items m set data=m.data || (x->'metadata') from jsonb_array_elements($1::jsonb) x where m.id=x->>'id' and m.data->>'name'=x->>'name' and m.data->>'dataset'=x->>'mode' and coalesce(m.data->>'location','')=coalesce(x->>'location','') and m.data->>'verified_at'=x->>'verifiedAt' returning m.id`,[JSON.stringify(rows)]);
    console.log(`Applied reviewed metadata to ${changes.length} matching records. Prices, IDs, ingredients and source verification timestamps unchanged.`);return;
  }
  let live:MenuItem[],demo:MenuItem[];
  if(process.argv.includes("--online")){[live,demo]=await Promise.all([getMenu("live"),getMenu("demo")]);}
  else{try{await readFile("backups/live-2026-10-29.json");}catch{const existing=JSON.parse(await readFile("docs/menu-audit.json","utf8"));console.log(`Existing reviewed audit manifest: ${existing.length} records. Use --online to refresh from configured database.`);return;}const backup=JSON.parse(await readFile("backups/live-2026-10-29.json","utf8"));live=backup.items.map((r:{data:MenuItem})=>r.data);demo=sampleMenu.map(d=>({...d,id:menuKey(d,"demo")}));}
  const report=[...live.map(d=>({d,mode:"live"})),...demo.map(d=>({d,mode:"demo"}))].map(({d,mode})=>{
    const {reviewNote,...metadata}=reviewMetadata(d);
    return {id:d.id,mode,name:d.name,location:d.location,verifiedAt:d.verified_at,source:d.source_label,sourceUrl:d.source_url,sourceDate:d.source_date,oldCategory:d.category,metadata,reviewNote};
  });
  await mkdir("docs",{recursive:true});await writeFile("docs/menu-audit.json",JSON.stringify(report,null,2));
  console.log(`Audit: ${report.length} records; ${report.filter(r=>r.metadata.category_verified).length} text-supported classifications; ${report.filter(r=>r.metadata.combo_verified).length} explicit combo composition; ${report.filter(r=>!r.metadata.category_verified).length} require further review. No database writes. Manifest: docs/menu-audit.json`);
}
main().catch(()=>{console.error("Menu audit failed; check menu access or audit file. No credentials printed.");process.exitCode=1;});
