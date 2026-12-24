import { NextResponse } from "next/server";
import { z } from "zod";
import { clientKey, rateLimit, sameOrigin } from "@/lib/auth";
import { emailInput } from "@/lib/auth-input";
import { passwordLogin, sessionHash, USER_COOKIE, userCookieOptions, OTP_COOKIE } from "@/lib/user-auth";
import { USER_SESSION_SECONDS } from "@/lib/session-policy";
import { AppError, apiError } from "@/lib/errors";

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    rateLimit(`password-ip:${clientKey(request)}`, 20, 600000);
    const { email, password } = z.object({
      email: emailInput,
      password: z.string().min(1).max(128),
    }).strict().parse(await request.json());
    rateLimit(`password-account:${sessionHash(email)}`, 10, 600000);
    const result = await passwordLogin(email, password);
    const response = NextResponse.json({ user: result.user }, { headers: { "Cache-Control": "no-store" } });
    response.cookies.set(USER_COOKIE, result.token, { ...userCookieOptions, maxAge: USER_SESSION_SECONDS });
    response.cookies.set(OTP_COOKIE, "", { ...userCookieOptions, maxAge: 0 });
    return response;
  } catch (error) {
    if (error instanceof z.ZodError) return apiError(new AppError(400, "请输入有效的邮箱地址和密码。"));
    return apiError(error);
  }
}
