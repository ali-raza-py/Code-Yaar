import type { Env } from "../../types";

export interface SandboxExecutionResult {
  status: "success" | "error" | "timeout" | "unavailable";
  output: string;
  error: string;
  execution_time_ms: number;
}

export interface SandboxTestCase {
  input?: string;
  stdin?: string;
  expected_output?: string;
}

export interface SandboxTestResult {
  test: number;
  status: "passed" | "failed" | "error" | "pending";
  message: string;
  expected: string;
  actual: string;
}

function validateRunnerUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl);
    const isLocal = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    if (url.protocol !== "https:" && !(isLocal && url.protocol === "http:")) {
      return null;
    }
    if (url.username || url.password || url.search || url.hash) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

export async function executeInSandbox(
  env: Env,
  params: {
    code: string;
    language: string;
    stdin?: string;
    timeout_seconds?: number;
  },
): Promise<SandboxExecutionResult> {
  const origin = validateRunnerUrl(env.SANDBOX_RUNNER_URL);
  if (!origin) {
    return {
      status: "unavailable",
      output: "",
      error: "Code execution sandbox is not configured on this server.",
      execution_time_ms: 0,
    };
  }

  const requestedLanguage = params.language.trim().toLowerCase();
  if (!["python", "py", "cpp", "c++"].includes(requestedLanguage)) {
    return { status: "unavailable", output: "", error: `Execution for ${params.language} is not supported by the configured sandbox.`, execution_time_ms: 0 };
  }
  const language = requestedLanguage === "cpp" || requestedLanguage === "c++" ? "cpp" : "python";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (env.SANDBOX_RUNNER_TOKEN) {
    headers.Authorization = `Bearer ${env.SANDBOX_RUNNER_TOKEN}`;
  }

  const started = Date.now();
  try {
    const res = await fetch(`${origin}/run`, {
      method: "POST",
      headers,
      redirect: "error",
      body: JSON.stringify({
        code: params.code,
        language,
        stdin: params.stdin ?? "",
        timeout_seconds: params.timeout_seconds ?? 10,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const elapsed = Number(data.execution_time_ms ?? Date.now() - started);
    if (!res.ok) {
      return {
        status: res.status === 408 ? "timeout" : "error",
        output: String(data.output ?? ""),
        error: String(data.error ?? data.detail ?? `Runner failed (${res.status})`),
        execution_time_ms: Number.isFinite(elapsed) ? elapsed : 0,
      };
    }

    return {
      status:
        data.status === "timeout"
          ? "timeout"
          : data.status === "error"
            ? "error"
            : "success",
      output: String(data.output ?? data.stdout ?? ""),
      error: String(data.error ?? data.stderr ?? ""),
      execution_time_ms: Number.isFinite(elapsed) ? elapsed : 0,
    };
  } catch (err) {
    return {
      status: "unavailable",
      output: "",
      error: err instanceof Error ? err.message : "Sandbox runner unreachable.",
      execution_time_ms: Date.now() - started,
    };
  }
}

export async function runChallengeTestCases(
  env: Env,
  code: string,
  language: string,
  testCases: SandboxTestCase[],
): Promise<SandboxTestResult[]> {
  if (testCases.length === 0) return [];
  const results: SandboxTestResult[] = [];
  for (let i = 0; i < testCases.length; i += 1) {
    const tc = testCases[i]!;
    const stdin = String(tc.stdin ?? tc.input ?? "");
    const expected = String(tc.expected_output ?? "").trim();
    const res = await executeInSandbox(env, { code, language, stdin });
    if (res.status === "unavailable") {
      results.push({
        test: i + 1,
        status: "pending",
        message: res.error,
        expected,
        actual: "",
      });
      continue;
    }
    const actual = res.output.trim();
    if (res.status !== "success") {
      results.push({
        test: i + 1,
        status: "error",
        message: res.error || "Execution error",
        expected,
        actual,
      });
      continue;
    }
    const passed = actual === expected;
    results.push({
      test: i + 1,
      status: passed ? "passed" : "failed",
      message: passed ? "Passed" : "Output did not match expected.",
      expected,
      actual,
    });
  }
  return results;
}
