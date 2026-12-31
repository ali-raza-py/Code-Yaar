import { describe, expect, it } from "vitest";
import { executeInSandbox, runChallengeTestCases } from "./client";
import type { Env } from "../../types";

const env = { SANDBOX_RUNNER_URL: "https://runner.example" } as Env;

describe("sandbox client", () => {
  it("does not silently execute unsupported languages as Python", async () => {
    const result = await executeInSandbox(env, { code: "console.log('hi')", language: "javascript" });
    expect(result.status).toBe("unavailable");
    expect(result.error).toContain("not supported");
  });

  it("keeps test cases pending when the runner is not configured", async () => {
    const result = await runChallengeTestCases({} as Env, "print(1)", "python", [{ stdin: "", expected_output: "1" }]);
    expect(result).toEqual([{ test: 1, status: "pending", message: "Code execution sandbox is not configured on this server.", expected: "1", actual: "" }]);
  });
});
