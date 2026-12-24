import { NextResponse } from "next/server";
import { ZodError } from "zod";
export class AppError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function apiError(error: unknown) {
  if (error instanceof AppError)
    return NextResponse.json(
      { error: error.message },
      { status: error.status },
    );
  if (error instanceof ZodError)
    return NextResponse.json(
      { error: "输入格式有误，请检查菜名、价格或筛选条件。" },
      { status: 400 },
    );
  if (error instanceof SyntaxError)
    return NextResponse.json(
      { error: "请求内容不是有效的 JSON。" },
      { status: 400 },
    );
  // Do not expose upstream responses, URLs, credentials, or database internals.
  console.error(
    "[campus-bites]",
    error instanceof Error ? error.name : "UnknownError",
  );
  return NextResponse.json(
    { error: "服务暂时不可用，请稍后重试。" },
    { status: 503 },
  );
}
