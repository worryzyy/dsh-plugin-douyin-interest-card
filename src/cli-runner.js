import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

const CALLER_TAG_COMMANDS = new Set(["create", "pull", "push"]);
const TRANSFER_MIN_INTERVAL_MS = 1300;
const DEFAULT_TIMEOUT_MS = 180_000;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

let transferQueue = Promise.resolve();
let lastTransferStartMs = 0;

/**
 * Enforce serial >= 1.3s spacing between `transfer-file` calls per official
 * Douyin CLI rate-limit rules (48 req / 60s across account).
 */
export function enqueueTransferSlot(signal, fn) {
  const run = transferQueue.then(async () => {
    if (signal?.aborted) throw signal.reason ?? new Error("aborted");
    const elapsed = Date.now() - lastTransferStartMs;
    const waitMs = Math.max(0, TRANSFER_MIN_INTERVAL_MS - elapsed);
    if (waitMs > 0) {
      await sleepWithAbort(waitMs, signal);
    }
    lastTransferStartMs = Date.now();
    return fn();
  });
  // Keep queue chain alive even if one transfer fails
  transferQueue = run.then(() => undefined, () => undefined);
  return run;
}

function sleepWithAbort(ms, signal) {
  return new Promise((resolveSleep, rejectSleep) => {
    if (signal?.aborted) {
      rejectSleep(signal.reason ?? new Error("aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolveSleep();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      rejectSleep(signal.reason ?? new Error("aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

let cachedResolution;

/**
 * Resolve how to execute `interest-card-cli` reliably on Windows & POSIX.
 * Prefers invoking `node <cli-entry.js>` directly when we can locate the npm
 * global package entrypoint — this avoids Windows `.cmd` quoting bugs with CJK
 * arguments and makes AbortSignal cancellation clean.
 */
export function resolveCliBinary(customBin) {
  if (customBin) {
    return { kind: "bin", command: customBin, prefixArgs: [] };
  }
  if (cachedResolution) return cachedResolution;

  const isWin = process.platform === "win32";
  const pathDirs = (process.env.PATH || "").split(isWin ? ";" : ":").filter(Boolean);

  // Check common npm-global locations + PATH entries for the actual JS entrypoint
  const searchDirs = [...pathDirs];
  if (process.env.APPDATA) searchDirs.push(join(process.env.APPDATA, "npm"));
  if (process.env.NVM_SYMLINK) searchDirs.push(process.env.NVM_SYMLINK);

  for (const dir of searchDirs) {
    const pkgDir = join(dir, "node_modules", "@open-dy", "interest-card-cli");
    const pkgJson = join(pkgDir, "package.json");
    if (existsSync(pkgJson)) {
      const entry = resolveBinEntryFromPackage(pkgDir, pkgJson);
      if (entry) {
        cachedResolution = { kind: "node-script", command: process.execPath, prefixArgs: [entry] };
        return cachedResolution;
      }
    }
    // Also check lib/node_modules (POSIX npm prefix)
    const posixPkgDir = join(dir, "..", "lib", "node_modules", "@open-dy", "interest-card-cli");
    const posixPkgJson = join(posixPkgDir, "package.json");
    if (existsSync(posixPkgJson)) {
      const entry = resolveBinEntryFromPackage(posixPkgDir, posixPkgJson);
      if (entry) {
        cachedResolution = { kind: "node-script", command: process.execPath, prefixArgs: [entry] };
        return cachedResolution;
      }
    }
  }

  // Fallback to `where` / `which`
  try {
    const probe = spawnSync(isWin ? "where.exe" : "which", ["interest-card-cli"], {
      encoding: "utf8",
      windowsHide: true,
    });
    if (probe.status === 0 && probe.stdout) {
      const lines = probe.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const hit of lines) {
        const hitDir = dirname(hit);
        const pkgDir = join(hitDir, "node_modules", "@open-dy", "interest-card-cli");
        const pkgJson = join(pkgDir, "package.json");
        if (existsSync(pkgJson)) {
          const entry = resolveBinEntryFromPackage(pkgDir, pkgJson);
          if (entry) {
            cachedResolution = { kind: "node-script", command: process.execPath, prefixArgs: [entry] };
            return cachedResolution;
          }
        }
      }
      const cmdHit = lines.find((l) => l.toLowerCase().endsWith(".cmd")) ?? lines[0];
      if (cmdHit) {
        cachedResolution = { kind: "bin", command: cmdHit, prefixArgs: [] };
        return cachedResolution;
      }
    }
  } catch {
    // Fall back to bare command name
  }

  cachedResolution = { kind: "bin", command: "interest-card-cli", prefixArgs: [] };
  return cachedResolution;
}

function resolveBinEntryFromPackage(pkgDir, pkgJsonPath) {
  try {
    const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
    let relBin;
    if (typeof pkg.bin === "string") {
      relBin = pkg.bin;
    } else if (pkg.bin && typeof pkg.bin === "object") {
      relBin = pkg.bin["interest-card-cli"] ?? Object.values(pkg.bin)[0];
    }
    if (typeof relBin === "string") {
      const full = resolve(pkgDir, relBin);
      if (existsSync(full)) return full;
    }
  } catch {
    // Ignore malformed package.json
  }
  return undefined;
}

/**
 * Parse stdout from `interest-card-cli ... --json` defensively.
 */
export function parseCliJson(stdout) {
  const trimmed = String(stdout || "").trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    // Sometimes pre-warnings or ANSI lines precede JSON; locate outermost JSON object
    const firstBrace = trimmed.indexOf("{");
    const lastBrace = trimmed.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
      } catch {
        // Ignore
      }
    }
    return undefined;
  }
}

/**
 * Extract actionable warnings from CLI stderr (upgrade notices, skill refresh notices).
 */
export function extractCliWarnings(stderr) {
  const warnings = [];
  const lines = String(stderr || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    if (
      line.includes("interest-card-cli") ||
      line.includes("skills refreshed") ||
      line.includes("out of sync") ||
      line.includes("available") ||
      line.includes("WARN") ||
      line.includes("Warning")
    ) {
      warnings.push(line);
    }
  }
  return warnings;
}

/**
 * Execute `interest-card-cli` with automatic `--json`, `--caller-agent=deepseek-harness`
 * (on `create`/`pull`/`push`), AbortSignal support, and bounded buffers.
 */
export async function runInterestCardCli(subArgs, options = {}) {
  const {
    cwd = process.cwd(),
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    callerAgent = "deepseek-harness",
    callerModel,
    cliBin,
    extraEnv,
    includeJsonFlag = true,
  } = options;

  const args = [...subArgs];
  const primaryCmd = args[0];

  if (CALLER_TAG_COMMANDS.has(primaryCmd)) {
    const hasAgent = args.some((a) => a.startsWith("--caller-agent="));
    if (!hasAgent && callerAgent) {
      args.push(`--caller-agent=${callerAgent}`);
    }
    const hasModel = args.some((a) => a.startsWith("--caller-model="));
    if (!hasModel && callerModel) {
      args.push(`--caller-model=${callerModel}`);
    }
  }

  if (includeJsonFlag && !args.includes("--json")) {
    args.push("--json");
  }

  const executeOnce = () =>
    spawnCliProcess(args, { cwd, signal, timeoutMs, cliBin, extraEnv });

  if (primaryCmd === "transfer-file") {
    return enqueueTransferSlot(signal, executeOnce);
  }
  return executeOnce();
}

function spawnCliProcess(args, { cwd, signal, timeoutMs, cliBin, extraEnv }) {
  return new Promise((resolveResult) => {
    if (signal?.aborted) {
      resolveResult({
        ok: false,
        exitCode: -1,
        command: `interest-card-cli ${args.join(" ")}`,
        cwd,
        stdout: "",
        stderr: "",
        parsed: undefined,
        warnings: [],
        error: { code: "ABORTED", message: "Command aborted before execution" },
      });
      return;
    }

    const resolved = resolveCliBinary(cliBin);
    const fullArgs = [...resolved.prefixArgs, ...args];
    const useShell = resolved.kind === "bin" && process.platform === "win32";

    let child;
    try {
      child = spawn(resolved.command, fullArgs, {
        cwd,
        shell: useShell,
        windowsHide: true,
        env: {
          ...process.env,
          ...(extraEnv || {}),
          NO_COLOR: "1",
          FORCE_COLOR: "0",
        },
      });
    } catch (err) {
      resolveResult({
        ok: false,
        exitCode: -1,
        command: `interest-card-cli ${args.join(" ")}`,
        cwd,
        stdout: "",
        stderr: String(err?.message || err),
        parsed: undefined,
        warnings: [],
        error: {
          code: err?.code === "ENOENT" ? "CLI_NOT_FOUND" : "SPAWN_FAILED",
          message:
            err?.code === "ENOENT"
              ? "未找到 interest-card-cli，请先执行：npx -y @open-dy/interest-card-cli@beta install --json"
              : String(err?.message || err),
        },
      });
      return;
    }

    const stdoutChunks = [];
    const stderrChunks = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let timedOut = false;

    const finish = (exitCode, spawnError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);

      const stdout = Buffer.concat(stdoutChunks).toString("utf8");
      const stderr = Buffer.concat(stderrChunks).toString("utf8");
      const parsed = parseCliJson(stdout);
      const warnings = extractCliWarnings(stderr);

      if (spawnError) {
        const notFound = spawnError.code === "ENOENT";
        resolveResult({
          ok: false,
          exitCode: -1,
          command: `interest-card-cli ${args.join(" ")}`,
          cwd,
          stdout,
          stderr,
          parsed,
          warnings,
          error: {
            code: notFound ? "CLI_NOT_FOUND" : "SPAWN_ERROR",
            message: notFound
              ? "未找到 interest-card-cli，请先执行：npx -y @open-dy/interest-card-cli@beta install --json"
              : String(spawnError.message || spawnError),
          },
        });
        return;
      }

      if (timedOut) {
        resolveResult({
          ok: false,
          exitCode: exitCode ?? -1,
          command: `interest-card-cli ${args.join(" ")}`,
          cwd,
          stdout,
          stderr,
          parsed,
          warnings,
          error: {
            code: "CLI_TIMEOUT",
            message: `interest-card-cli timed out after ${timeoutMs}ms`,
          },
        });
        return;
      }

      if (parsed && typeof parsed === "object" && typeof parsed.ok === "boolean") {
        resolveResult({
          ok: parsed.ok,
          exitCode: exitCode ?? (parsed.ok ? 0 : 1),
          command: `interest-card-cli ${args.join(" ")}`,
          cwd,
          stdout,
          stderr,
          parsed,
          data: parsed.data,
          error: parsed.ok ? undefined : parsed.error ?? { message: stderr || stdout || "CLI returned ok: false" },
          warnings,
        });
        return;
      }

      const ok = exitCode === 0;
      resolveResult({
        ok,
        exitCode: exitCode ?? 1,
        command: `interest-card-cli ${args.join(" ")}`,
        cwd,
        stdout,
        stderr,
        parsed,
        data: parsed ?? (ok ? { raw: stdout.trim() } : undefined),
        error: ok
          ? undefined
          : {
              code: "CLI_NON_ZERO_EXIT",
              exitCode,
              message: stderr.trim() || stdout.trim() || `Exit code ${exitCode}`,
            },
        warnings,
      });
    };

    const killChild = () => {
      try {
        if (child && !child.killed) {
          child.kill("SIGTERM");
          setTimeout(() => {
            try {
              if (child && !child.killed) child.kill("SIGKILL");
            } catch { /* ignore */ }
          }, 1500).unref?.();
        }
      } catch { /* ignore */ }
    };

    const onAbort = () => {
      killChild();
      finish(-1, new Error("Command aborted by caller signal"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      killChild();
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on("data", (chunk) => {
      if (stdoutBytes < MAX_OUTPUT_BYTES) {
        stdoutChunks.push(chunk);
        stdoutBytes += chunk.length;
      }
    });
    child.stderr?.on("data", (chunk) => {
      if (stderrBytes < MAX_OUTPUT_BYTES) {
        stderrChunks.push(chunk);
        stderrBytes += chunk.length;
      }
    });
    child.on("error", (err) => finish(-1, err));
    child.on("close", (code) => finish(code, undefined));
  });
}

/**
 * Inspect whether `dir` (or an ancestor) is a pulled Douyin Interest Card
 * project (`.dycard/project.json`). Purely read-only and synchronous/fast.
 */
export function detectCardProject(dir) {
  if (!dir || typeof dir !== "string") return undefined;
  let current = resolve(dir);
  for (let depth = 0; depth < 6; depth += 1) {
    const projectJsonPath = join(current, ".dycard", "project.json");
    if (existsSync(projectJsonPath)) {
      return readCardProjectInfo(current, projectJsonPath);
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

/**
 * List immediate child directories under `dir` that contain `.dycard/project.json`.
 */
export function listChildCardProjects(dir, limit = 5) {
  if (!dir || !existsSync(dir)) return [];
  const results = [];
  try {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const subDir = join(dir, entry.name);
      const projectJsonPath = join(subDir, ".dycard", "project.json");
      if (existsSync(projectJsonPath)) {
        const info = readCardProjectInfo(subDir, projectJsonPath);
        if (info) results.push(info);
        if (results.length >= limit) break;
      }
    }
  } catch {
    // Ignore unreadable directories
  }
  return results;
}

function readCardProjectInfo(rootDir, projectJsonPath) {
  try {
    const project = JSON.parse(readFileSync(projectJsonPath, "utf8"));
    let cardType = "unknown";
    const routingPath = join(rootDir, "config", "card-routing.json");
    if (existsSync(routingPath)) {
      try {
        const routing = JSON.parse(readFileSync(routingPath, "utf8"));
        if (typeof routing.cardType === "string") cardType = routing.cardType;
      } catch { /* ignore */ }
    }

    let feedTitle;
    const feedPath = join(rootDir, "feed", "feed-card.json");
    if (existsSync(feedPath)) {
      try {
        const feed = JSON.parse(readFileSync(feedPath, "utf8"));
        const prefix = typeof feed.RecommendReasonPrefix === "string" ? feed.RecommendReasonPrefix : "";
        const suffix = typeof feed.RecommendReasonSuffix === "string" ? feed.RecommendReasonSuffix : "";
        const joined = `${prefix}${suffix}`.trim();
        if (joined) feedTitle = joined;
      } catch { /* ignore */ }
    }

    const hasProjectSkills =
      existsSync(join(rootDir, ".agents", "skills")) ||
      existsSync(join(rootDir, ".claude", "skills"));

    return {
      rootDir,
      projectId: project.projectId || project.cardId || project.id || "unknown",
      projectName: project.projectName || project.name || "(未命名)",
      conversationId: project.conversationId,
      projectUrl: project.projectUrl || project.url,
      cardType,
      feedTitle,
      hasProjectSkills,
    };
  } catch {
    return undefined;
  }
}

/**
 * Helper to resolve a possibly relative path against `cwd` cleanly.
 */
export function resolveAgainstCwd(cwd, targetPath) {
  if (!targetPath) return undefined;
  return isAbsolute(targetPath) ? targetPath : resolve(cwd, targetPath);
}
