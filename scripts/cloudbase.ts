import { loadEnvConfig } from "@next/env";
import { randomUUID } from "node:crypto";
import {
  getCloud,
  COLLECTIONS,
  cloudConfigured,
  cloudError,
} from "../lib/cloudbase";
import { sampleMenu } from "../lib/sample-menu";
import { menuKey } from "../lib/db";
import { pgMode } from "../lib/cloudbase-pg";
import { runPgSetup } from "./cloudbase-pg";
loadEnvConfig(process.cwd());
const action = process.argv[2] || "check";
async function main() {
  try {
    if (pgMode()) {
      await runPgSetup(action);
      return;
    }
    if (!cloudConfigured())
      throw new Error(
        "CloudBase 未配置：请在 .env.local 填写环境 ID 与服务端 API Key，或 CAM 密钥对。",
      );
    const app = getCloud(),
      db = app.database();
    if (action === "init") {
      for (const name of Object.values(COLLECTIONS)) {
        try {
          await db.collection(name).limit(1).get();
        } catch {
          await db.createCollection(name);
        }
        console.log(`${name}: ready`);
      }
      console.log(
        "Next: set both database collections and menu-sources storage to administrator-only access in CloudBase console.",
      );
    } else if (action === "seed") {
      const importedAt = new Date().toISOString();
      const sourceId = "00000000-0000-4000-8000-000000002022";
      for (const row of sampleMenu) {
        const id = menuKey(row, "demo");
        const old = await db.collection(COLLECTIONS.menus).doc(id).get();
        if (old.data.length) continue;
        await db
          .collection(COLLECTIONS.menus)
          .doc(id)
          .set({ ...row, id, source_id: sourceId, verified_at: importedAt });
      }
      await db.collection(COLLECTIONS.imports).doc(sourceId).set({
        id: sourceId,
        dataset: "demo",
        kind: "seed",
        status: "confirmed",
        items: sampleMenu,
        file_id: "",
        file_name: "公开价目表",
        mime: "text/html",
        warning: "历史资料，仅作演示。",
        created_at: importedAt,
      });
      console.log(
        `${sampleMenu.length} network sample items ready; live campus data was not modified.`,
      );
    } else if (action === "check") {
      const id = randomUUID();
      let fileID = "";
      try {
        await db.collection(COLLECTIONS.imports).doc(id).set({
          id,
          status: "diagnostic",
          created_at: new Date().toISOString(),
        });
        const result = await db.collection(COLLECTIONS.imports).doc(id).get();
        if (!result.data.length) throw new Error();
        await db.collection(COLLECTIONS.menus).limit(1).get();
        const uploaded = await app.uploadFile({
          cloudPath: `menu-sources/diagnostics/${id}.txt`,
          fileContent: Buffer.from("campus-bites connection check"),
        });
        fileID = uploaded.fileID;
        const downloaded = await app.downloadFile({ fileID });
        if (
          !downloaded.fileContent ||
          Buffer.from(downloaded.fileContent).toString() !==
            "campus-bites connection check"
        )
          throw new Error();
        console.log(
          "CloudBase database read/write and storage upload/download passed.",
        );
        console.log(
          "Console access rules and anonymous denial still need verification after configuring private rules.",
        );
      } finally {
        await db
          .collection(COLLECTIONS.imports)
          .doc(id)
          .remove()
          .catch(() => {});
        if (fileID)
          await app.deleteFile({ fileList: [fileID] }).catch(() => {});
      }
    } else throw new Error("Use init, seed, or check.");
  } catch (error) {
    console.log(
      cloudConfigured()
        ? cloudError(error).message
        : "CloudBase 尚未配置，请按 README 创建环境并填写 .env.local。",
    );
    process.exitCode = 1;
  }
}
// Let outstanding SDK handles close naturally on Windows instead of forcing
// process.exit while libuv is still releasing network resources.
void main();
