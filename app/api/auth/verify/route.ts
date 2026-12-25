import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { verificationInput } from "@/lib/auth-input";
import { ZodError } from "zod";
import { sameOrigin, rateLimit, clientKey } from "@/lib/auth";
import {
  verifyEmailCode,
  decryptUserData,
  OTP_COOKIE,
  USER_COOKIE,
  userCookieOptions,
} from "@/lib/user-auth";
import { AppError, apiError } from "@/lib/errors";
import { USER_SESSION_SECONDS } from "@/lib/session-policy";
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    rateLimit(`email-verify:${clientKey(request)}`, 10, 600000);
    const input = verificationInput.parse(await request.json());
    const value = (await cookies()).get(OTP_COOKIE)?.value;
    if (!value) throw new AppError(401, "请先获取邮箱验证码。");
    const challenge = decryptUserData<Parameters<typeof verifyEmailCode>[0]>(
      value,
      "otp",
    );
    const result = await verifyEmailCode(challenge, input.code, input.intent, "password" in input ? input.password : undefined);
    const response = NextResponse.json(
      { user: result.user },
      { headers: { "Cache-Control": "no-store" } },
    );
    response.cookies.set(USER_COOKIE, result.token, {
      ...userCookieOptions,
      maxAge: USER_SESSION_SECONDS,
    });
    response.cookies.set(OTP_COOKIE, "", { ...userCookieOptions, maxAge: 0 });
    return response;
  } catch (e) {
    if (e instanceof ZodError) return apiError(new AppError(400, "请检查6位验证码及密码；注册和设置密码需8～64位大小写字母、数字及特殊字符。"));
    return apiError(e);
  }
}
