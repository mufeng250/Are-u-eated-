import { loadEnvConfig } from "@next/env";
import { readFile } from "node:fs/promises";
import { pgSql, pgMode } from "../lib/cloudbase-pg";
loadEnvConfig(process.cwd());
async function main() {
    if (!pgMode())
        throw new Error("PostgreSQL required");
    for (const sql of (await readFile("cloudbase/orders.sql", "utf8")).split("-- statement-break"))
        if (sql.trim())
            await pgSql(sql);
    console.log("Demo order tables, atomic creation function and private permissions initialized.");
}
main().catch(() => { console.error("Order migration failed. Check CloudBase connection and service-role permission."); process.exitCode = 1; });
