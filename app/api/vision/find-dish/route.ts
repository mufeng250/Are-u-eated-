import { NextResponse } from "next/server";
import sharp from "sharp";
import { requireUser } from "@/lib/user-auth";
import { requirePersonalAi } from "@/lib/ai-settings";
import { sameOrigin, rateLimit } from "@/lib/auth";
import { apiError, AppError } from "@/lib/errors";
import { getMenu, dbConfigured } from "@/lib/db";
import { withSpiceEvidence } from "@/lib/spice";
import { aiJson } from "@/lib/ai";
import { findSimilarDishes, type VisionModelCall } from "@/lib/vision-search/service";

export const runtime = "nodejs";
export const maxDuration = 180;

const MAX_BYTES = 8 * 1024 * 1024;
const ACCEPTED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    if (Number(request.headers.get("content-length") || 0) > 13 * 1024 * 1024) throw new AppError(413, "图片过大，请压缩到 8MB 以内再上传。");
    const user = await requireUser();
    rateLimit(`vision-dish:${user.id}`, 6);
    const personal = await requirePersonalAi(user.id);
    if (!dbConfigured()) throw new AppError(503, "真实校园菜单尚未就绪，暂时不能识图找菜。");

    let form: FormData;
    try { form = await request.formData(); } catch { throw new AppError(400, "没有收到图片文件，请重新选择。"); }
    if (String(form.get("mode") || "live") !== "live") throw new AppError(422, "历史示例的图片不是真实菜品参考照，识图找菜仅在校园真实菜单开放。");
    const file = form.get("image");
    if (!(file instanceof Blob)) throw new AppError(400, "请选择一张菜品图片（JPG / PNG / WebP）。");
    if (!ACCEPTED_TYPES.has(file.type)) throw new AppError(415, "暂不支持这种图片格式，请上传 JPG、PNG 或 WebP。");
    if (file.size <= 0) throw new AppError(422, "图片是空的，请重新选择。");
    if (file.size > MAX_BYTES) throw new AppError(413, "图片超过 8MB，请换一张更小的图或先压缩。");
    const original = Buffer.from(await file.arrayBuffer());
    let queryJpeg: Buffer;
    try {
      // Normalize orientation, strip metadata/EXIF/GPS, bound long edge to control latency & cost.
      queryJpeg = await sharp(original, { failOn: "error" }).rotate().resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 82 }).toBuffer();
    } catch {
      throw new AppError(422, "无法读取这张图片，可能文件损坏或格式不受支持。请换一张 JPG / PNG / WebP。");
    }

    const menu = (await getMenu("live")).map(withSpiceEvidence);
    if (!menu.length) throw new AppError(503, "真实校园菜单尚未就绪，可以先体验文字规划。");
    const model: VisionModelCall = (system, prompt, image, signal) => aiJson(system, prompt, image, signal, personal, 70000);
    const result = await findSimilarDishes({ menu, queryJpeg, model, signal: request.signal });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const response = apiError(error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
