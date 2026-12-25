import { loadEnvConfig } from "@next/env";
import fs from "node:fs/promises";
import { aiDiagnostics } from "../lib/diagnostics";
import { AppError } from "../lib/errors";
loadEnvConfig(process.cwd());
async function main() {
  if (process.argv.includes("--diagnose")) process.env.AI_DIAGNOSTICS = "1";
  if (process.argv.includes("--chat-vision"))
    process.env.AI_VISION_PROTOCOL = "chat";
  try {
    const result = await aiDiagnostics(process.argv.includes("--vision-only"));
    console.log(JSON.stringify(result, null, 2));
    if (process.argv.includes("--save")) {
      const file = ".env.local";
      let text = await fs.readFile(file, "utf8");
      for (const [cap, choice] of [
        ["TEXT", result.text],
        ["VISION", result.vision],
      ] as const) {
        if (!choice) continue;
        for (const [name, value] of [
          [`AI_${cap}_MODEL`, choice.model],
          [`AI_${cap}_PROTOCOL`, choice.protocol],
        ]) {
          const line = `${name}=${JSON.stringify(value)}`;
          const regex = new RegExp(`^${name}=.*$`, "m");
          text = regex.test(text)
            ? text.replace(regex, line)
            : text.trimEnd() + "\n" + line + "\n";
        }
      }
      await fs.writeFile(file, text, { mode: 0o600 });
      console.log("Only models that passed capability tests were saved.");
    }
    if (!result.text || !result.vision) process.exitCode = 1;
  } catch (error) {
    console.log(
      error instanceof AppError
        ? error.message
        : "AI 检查失败，请检查配置或接口响应格式。",
    );
    process.exitCode = 1;
  }
}
void main();
