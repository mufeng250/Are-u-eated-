import { aiJson, type AiConfig } from "../ai";
import { AppError } from "../errors";
import type { ModelCall } from "./types";

function abortableDelay(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason ?? new DOMException("Aborted", "AbortError")); return; }
    const timer = setTimeout(resolve, ms);
    const onAbort = () => { clearTimeout(timer); reject(signal?.reason ?? new DOMException("Aborted", "AbortError")); };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Model adapter for the multi-step Agent. A single upstream hiccup (malformed
 * JSON event stream, an idle timeout) should not kill a planning run, so these
 * two transient classes are retried once. Auth/quota/validation errors and
 * caller cancellations are never retried.
 */
export function createAgentModel(
  config: AiConfig,
  options: { timeoutMs?: number; maxAttempts?: number; onAttempt?: (info: { attempt: number; ms: number; error?: string }) => void } = {},
): ModelCall {
  const timeoutMs = options.timeoutMs ?? 55000;
  const maxAttempts = Math.max(1, Math.min(4, options.maxAttempts ?? 2));
  return async (system, user, signal) => {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const started = Date.now();
      try {
        const value = await aiJson(system, user, undefined, signal, config, timeoutMs);
        options.onAttempt?.({ attempt, ms: Date.now() - started });
        return value;
      } catch (error) {
        lastError = error;
        options.onAttempt?.({ attempt, ms: Date.now() - started, error: error instanceof Error ? error.message : "unknown" });
        if (signal?.aborted) throw error;
        const retryable = error instanceof AppError && error.status === 502
          ? /格式异常|输出未完成|协议不可用/.test(error.message)
          : error instanceof AppError && error.status === 504 && /超时|连接失败/.test(error.message);
        if (!retryable || attempt >= maxAttempts) throw error;
        await abortableDelay(350, signal);
      }
    }
    throw lastError instanceof Error ? lastError : new AppError(502, "AI 暂时不可用，请稍后重试。");
  };
}
