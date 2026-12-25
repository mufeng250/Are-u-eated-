import { z } from "zod";

export const emailInput = z.string().trim().email().max(254).transform((x) => x.toLowerCase());
export const authIntent = z.enum(["login", "register", "reset"]);
export type AuthIntent = z.infer<typeof authIntent>;
export const newPassword = z.string().min(8).max(64)
  .regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9\s])\S+$/, "密码需包含大小写字母、数字及特殊字符，且不能含空格。");
export const verificationInput = z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("login"), code: z.string().regex(/^\d{6}$/) }).strict(),
  z.object({ intent: z.literal("register"), code: z.string().regex(/^\d{6}$/), password: newPassword }).strict(),
  z.object({ intent: z.literal("reset"), code: z.string().regex(/^\d{6}$/), password: newPassword }).strict(),
]);
