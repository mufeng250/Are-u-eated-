import { loadEnvConfig } from "@next/env";
import { readFile } from "node:fs/promises";
import { pgSql, pgMode } from "../lib/cloudbase-pg";
import { cloudError } from "../lib/cloudbase";
loadEnvConfig(process.cwd());
async function main() {
  if (!pgMode()) throw new Error("PostgreSQL required");
  const sql = await readFile("cloudbase/feedback.sql", "utf8");
  for (const statement of sql.split("-- statement-break"))
    if (statement.trim()) await pgSql(statement);
  console.log(
    "Feedback tables, preset tags, user-session storage and private permissions initialized.",
  );
}
main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.log(cloudError(error).message);
    console.log(
      "Migration code:",
      typeof error?.code === "string" ? error.code : "unknown",
    );
    console.log(
      "Migration diagnostic:",
      String(error?.message || "")
        .replace(/eyJ[\w.-]+/g, "[redacted]")
        .slice(0, 240),
    );
    process.exit(1);
  });
