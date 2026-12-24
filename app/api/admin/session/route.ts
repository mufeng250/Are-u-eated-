import { NextResponse } from "next/server";
import { z } from "zod";
import {
  COOKIE,
  authConfigured,
  equal,
  isAdmin,
  makeToken,
  sameOrigin,
  clientKey,
  rateLimit,
} from "@/lib/auth";
import { AppError, apiError } from "@/lib/errors";
export async function GET() {
  return NextResponse.json(
    { authenticated: await isAdmin(), configured: authConfigured() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    rateLimit(`login:${clientKey(request)}`, 5, 15 * 60000);
    if (!authConfigured())
      throw new AppError(
        503,
        "维护入口未配置。请在服务端设置至少 32 位的管理员口令和独立会话密钥。",
      );
    const { password } = z
      .object({ password: z.string().max(256) })
      .parse(await request.json());
    if (!equal(password, process.env.ADMIN_PASSWORD!))
      throw new AppError(401, "口令不正确。");
    const response = NextResponse.json({ ok: true });
    response.cookies.set(COOKIE, makeToken(), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: 8 * 60 * 60,
    });
    return response;
  } catch (error) {
    return apiError(error);
  }
}
export async function DELETE(request: Request) {
  try {
    sameOrigin(request);
    const response = NextResponse.json({ ok: true });
    response.cookies.set(COOKIE, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: 0,
    });
    return response;
  } catch (error) {
    return apiError(error);
  }
}
