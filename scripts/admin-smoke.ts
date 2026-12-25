import { loadEnvConfig } from "@next/env";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
loadEnvConfig(process.cwd());
async function main() {
  const origin =
    process.env.TEST_URL || process.env.SITE_URL || "http://127.0.0.1:3000";
  const session = await fetch(origin + "/api/admin/session", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
  });
  assert.equal(session.status, 200, "admin login");
  const cookie = session.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  const healthResponse = await fetch(origin + "/api/admin/health", {
    headers: { Cookie: cookie },
  });
  assert.equal(healthResponse.status, 200);
  const health = await healthResponse.json();
  assert.equal(typeof health.database.configured, "boolean");
  console.log("PASS authenticated connection status (no credentials exposed)");
  for (const format of ["xlsx", "csv"]) {
    const response: Response = await fetch(
      origin + "/api/admin/imports/template?format=" + format,
      { headers: { Cookie: cookie } },
    );
    assert.equal(response.status, 200);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (format === "xlsx") {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(
        buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
      );
      assert.equal(workbook.worksheets[0].getCell("A1").value, "菜名");
      assert.equal(workbook.worksheets[0].getCell("H1").value, "资料日期");
      assert.equal(workbook.worksheets.length, 2);
    } else {
      assert.ok(buffer.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])));
      assert.match(buffer.toString("utf8"), /菜名.*食堂.*价格/);
    }
    console.log(`PASS authenticated ${format.toUpperCase()} template download`);
  }
  const logout = await fetch(origin + "/api/admin/session", {
    method: "DELETE",
    headers: { Origin: origin, Cookie: cookie },
  });
  assert.equal(logout.status, 200);
  console.log("PASS logout");
}
main().catch(() => {
  console.error(
    "Admin HTTP checks failed; inspect local configuration and server status. No credentials were logged.",
  );
  process.exitCode = 1;
});
