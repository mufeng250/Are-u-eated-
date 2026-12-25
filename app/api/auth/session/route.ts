import { NextResponse } from "next/server";
import {
  currentUser,
  logoutUser,
  USER_COOKIE,
  OTP_COOKIE,
  userCookieOptions,
} from "@/lib/user-auth";
import { sameOrigin } from "@/lib/auth";
import { apiError, AppError } from "@/lib/errors";
import { cookies } from "next/headers";
import { USER_SESSION_SECONDS } from "@/lib/session-policy";
export async function GET() {
  try {
    const user = await currentUser();
    const response = NextResponse.json(
      { user },
      { headers: { "Cache-Control": "no-store" } },
    );
    if (user) {
      const token = (await cookies()).get(USER_COOKIE)?.value;
      if (token)
        response.cookies.set(USER_COOKIE, token, {
          ...userCookieOptions,
          maxAge: USER_SESSION_SECONDS,
        });
    }
    return response;
  } catch (e) {
    if (e instanceof AppError && e.status === 401)
      return NextResponse.json(
        { user: null },
        { headers: { "Cache-Control": "no-store" } },
      );
    return apiError(e);
  }
}
export async function DELETE(request: Request) {
  try {
    sameOrigin(request);
    await logoutUser();
    const response = NextResponse.json({ ok: true });
    for (const name of [USER_COOKIE, OTP_COOKIE])
      response.cookies.set(name, "", { ...userCookieOptions, maxAge: 0 });
    return response;
  } catch (e) {
    return apiError(e);
  }
}
