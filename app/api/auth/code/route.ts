import { NextResponse } from "next/server";
import { z } from "zod";
import { sameOrigin, rateLimit, clientKey } from "@/lib/auth";
import {
  sendEmailCode,
  encryptUserData,
  OTP_COOKIE,
  userCookieOptions,
  sessionHash,
  maskEmail,
} from "@/lib/user-auth";
import { AppError, apiError } from "@/lib/errors";
import { emailInput, authIntent } from "@/lib/auth-input";
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const { email, intent } = z
      .object({ email: emailInput, intent: authIntent.default("login") })
      .strict()
      .parse(await request.json());
    rateLimit(`email-code:${clientKey(request)}`, 8, 3600000);
    rateLimit(`email:${sessionHash(email.toLowerCase())}`, 1, 60000);
    const challenge = await sendEmailCode(email, intent);
    const response = NextResponse.json(
      { sent: true, email: maskEmail(email), retryAfter: 60 },
      { headers: { "Cache-Control": "no-store" } },
    );
    response.cookies.set(OTP_COOKIE, encryptUserData(challenge, "otp"), {
      ...userCookieOptions,
      maxAge: 600,
    });
    return response;
  } catch (e) {
    if (e instanceof z.ZodError) return apiError(new AppError(400, "请输入有效的邮箱地址，并选择登录、注册或设置密码入口。"));
    return apiError(e);
  }
}
