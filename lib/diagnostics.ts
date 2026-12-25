import sharp from "sharp";
import { pgMode, pgRead } from "./cloudbase-pg";
import { checkAi, aiConfigured } from "./ai";
import {
  cloudConfigured,
  getCloud,
  COLLECTIONS,
  cloudError,
} from "./cloudbase";
export async function aiDiagnostics(visionOnly = false) {
  const glyphs = [
    ["101", "101", "111", "001", "001"],
    ["111", "101", "111", "101", "111"],
    ["111", "001", "111", "100", "111"],
    ["111", "001", "010", "010", "010"],
  ];
  const pixels = glyphs
    .flatMap((glyph, index) =>
      glyph.flatMap((row, y) =>
        [...row].flatMap((pixel, x) =>
          pixel === "1"
            ? [
                `<rect x="${25 + index * 70 + x * 16}" y="${20 + y * 16}" width="16" height="16" fill="black"/>`,
              ]
            : [],
        ),
      ),
    )
    .join("");
  const image = await sharp(
    Buffer.from(
      `<svg width="320" height="120" xmlns="http://www.w3.org/2000/svg"><rect width="320" height="120" fill="white"/>${pixels}</svg>`,
    ),
  )
    .png()
    .toBuffer();
  return checkAi(
    `data:image/png;base64,${image.toString("base64")}`,
    visionOnly,
  );
}
export async function databaseDiagnostics() {
  if (!cloudConfigured())
    return {
      configured: false,
      ok: false,
      message: "CloudBase 环境 ID 和凭据尚未填写。",
    };
  try {
    if (pgMode()) {
      await pgRead("menu_items", { limit: "1" });
      await pgRead("menu_imports", { limit: "1" });
      return {
        configured: true,
        ok: true,
        message:
          "CloudBase PostgreSQL 菜单与导入表连接成功。完整读写和私有存储验证请运行 cloudbase:check。",
      };
    }
    const db = getCloud().database();
    await db.collection(COLLECTIONS.imports).limit(1).get();
    await db.collection(COLLECTIONS.menus).limit(1).get();
    return {
      configured: true,
      ok: true,
      message:
        "两个菜单集合均可读取。完整写入和私有存储验证请运行 npm run cloudbase:check。",
    };
  } catch (error) {
    return { configured: true, ok: false, message: cloudError(error).message };
  }
}
