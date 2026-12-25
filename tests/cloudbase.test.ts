import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const sdk = vi.hoisted(() => ({ init: vi.fn(() => ({})) }));
vi.mock("@cloudbase/node-sdk", () => ({ default: sdk }));
beforeEach(() => {
  vi.resetModules();
  sdk.init.mockClear();
  for (const key of [
    "CLOUDBASE_ENV_ID",
    "CLOUDBASE_APIKEY",
    "CLOUDBASE_REGION",
    "TENCENTCLOUD_SECRETID",
    "TENCENTCLOUD_SECRETKEY",
  ])
    vi.stubEnv(key, "");
});
afterEach(() => vi.unstubAllEnvs());
describe("CloudBase server credentials", () => {
  it("requires an environment and complete credentials", async () => {
    const c = await import("../lib/cloudbase");
    vi.stubEnv("CLOUDBASE_ENV_ID", "test-env");
    vi.stubEnv("TENCENTCLOUD_SECRETID", "id");
    expect(c.cloudConfigured()).toBe(false);
    expect(() => c.getCloud()).toThrow("尚未配置");
  });
  it("uses an environment service API key without CAM keys", async () => {
    vi.stubEnv("CLOUDBASE_ENV_ID", "test-env");
    vi.stubEnv("CLOUDBASE_APIKEY", "test-service-key");
    vi.stubEnv("CLOUDBASE_REGION", "ap-shanghai");
    const c = await import("../lib/cloudbase");
    expect(c.cloudConfigured()).toBe(true);
    c.getCloud();
    expect(sdk.init).toHaveBeenCalledWith({
      env: "test-env",
      accessKey: "test-service-key",
      region: "ap-shanghai",
      timeout: 12000,
    });
  });
  it("retains CAM key pair compatibility", async () => {
    vi.stubEnv("CLOUDBASE_ENV_ID", "test-env");
    vi.stubEnv("TENCENTCLOUD_SECRETID", "test-id");
    vi.stubEnv("TENCENTCLOUD_SECRETKEY", "test-secret");
    const c = await import("../lib/cloudbase");
    expect(c.cloudConfigured()).toBe(true);
    c.getCloud();
    expect(sdk.init).toHaveBeenCalledWith({
      env: "test-env",
      secretId: "test-id",
      secretKey: "test-secret",
      timeout: 12000,
    });
  });
  it("reports invalid API keys without returning raw upstream data", async () => {
    const c = await import("../lib/cloudbase");
    const error = c.cloudError({
      code: "INVALID_ACCESS_TOKEN",
      message: "Unable to find a signing key private-server-detail",
    });
    expect(error.message).toContain("API Key 无效");
    expect(error.message).not.toContain("private-server-detail");
  });
});
