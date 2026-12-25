import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { runInterestCardCli } from "../cli-runner.js";
import {
  CARD_TOOL_OUTPUT_SCHEMA,
  defineCardTool,
  renderCardToolResult,
  resolveCallerModel,
  resolveSessionCwd,
} from "../host-tools.js";

/**
 * Derive a safe 4-10 char feed title split into prefix (2-4) + suffix (2-6),
 * containing only Chinese characters, ASCII letters, and digits per feed schema.
 */
export function splitFeedTitle(name, explicitPrefix, explicitSuffix) {
  const clean = (s) => String(s || "").replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, "");
  if (explicitPrefix && explicitSuffix) {
    const p = clean(explicitPrefix).slice(0, 4);
    const s = clean(explicitSuffix).slice(0, 6);
    if (p.length >= 2 && s.length >= 2 && p.length + s.length <= 10) {
      return { prefix: p, suffix: s };
    }
  }
  const base = clean(name) || "创意互动卡";
  const clamped = base.length > 10 ? base.slice(0, 10) : base;
  if (clamped.length < 4) {
    const padded = `${clamped}互动卡`.slice(0, 6);
    return { prefix: padded.slice(0, 2), suffix: padded.slice(2) };
  }
  const splitAt = Math.min(4, Math.max(2, Math.floor(clamped.length / 2)));
  return {
    prefix: clamped.slice(0, splitAt),
    suffix: clamped.slice(splitAt, splitAt + 6),
  };
}

/**
 * Safely sanitize a folder slug for `pull` when caller didn't pass `target_dir`.
 */
export function makeProjectFolderSlug(name, projectId) {
  const ascii = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const suffix = String(projectId || "")
    .replace(/[^a-z0-9]/gi, "")
    .slice(-6) || String(Date.now()).slice(-6);
  return ascii ? `dycard-${ascii.slice(0, 24)}-${suffix}` : `dycard-${suffix}`;
}

function patchPostRoutingAndFeed(projectDir, name, feedPrefix, feedSuffix, cardType) {
  const patched = {};

  // 1. config/card-routing.json -> cardType: "post" (preserving all other keys)
  const routingPath = join(projectDir, "config", "card-routing.json");
  if (cardType === "post" && existsSync(routingPath)) {
    const routing = JSON.parse(readFileSync(routingPath, "utf8"));
    if (routing.cardType !== "post") {
      routing.cardType = "post";
      delete routing.isCardTypeUpdating;
      writeFileSync(routingPath, `${JSON.stringify(routing, null, 2)}\n`, "utf8");
      patched.cardRouting = true;
    }
  }

  // 2. feed/feed-card.json -> RecommendReasonPrefix / Suffix / PlanName
  const feedPath = join(projectDir, "feed", "feed-card.json");
  if (existsSync(feedPath)) {
    const feed = JSON.parse(readFileSync(feedPath, "utf8"));
    const { prefix, suffix } = splitFeedTitle(name, feedPrefix, feedSuffix);
    feed.RecommendReasonPrefix = prefix;
    feed.RecommendReasonSuffix = suffix;
    feed.PlanName = name;
    writeFileSync(feedPath, `${JSON.stringify(feed, null, 2)}\n`, "utf8");
    patched.feedTitle = `${prefix}${suffix}`;
  }

  return patched;
}

export function createProjectTool(ctx, config = {}) {
  return defineCardTool({
    name: "dy_card_project",
    description:
      "管理抖音兴趣卡工程生命周期：支持一键建卡初始化（bootstrap：自动串行完成版本检查 → create --blank → pull → rename → 设为个人页作品 post 并改卡面标题 → 首次 push），以及单独执行 list / create_blank / create_status / pull / rename / status / resolve / dev_status / dev_restart / logs / deps。自动附加 --caller-agent=deepseek-harness。",
    parameters: {
      action: {
        type: "string",
        required: true,
        enum: [
          "bootstrap",
          "list",
          "create_blank",
          "create_status",
          "pull",
          "rename",
          "status",
          "resolve",
          "dev_status",
          "dev_restart",
          "logs",
          "deps",
        ],
        description:
          "操作类型。新建一张兴趣卡推荐直接用 bootstrap（1步完成建空卡+拉取+改名+设个人页作品+首次push）。",
      },
      project_dir: {
        type: "string",
        description: "可选：工作目录或兴趣卡工程目录路径（默认使用当前会话工作目录）。",
      },
      project: {
        type: "string",
        description: "项目 ID 或创作者中心链接（pull、create_status 或未绑定目录操作时必填）。",
      },
      target_dir: {
        type: "string",
        description: "pull / bootstrap 可选：拉取到本地的目标目录名或绝对路径（bootstrap 省略时自动生成安全目录名）。",
      },
      name: {
        type: "string",
        description: "兴趣卡中文名称（1-20字，bootstrap 与 rename 必填，create_blank 可选）。",
      },
      feed_prefix: {
        type: "string",
        description: "仅 bootstrap 可选：卡面顶部标题前缀（2-4字，省略时自动从 name 拆分）。",
      },
      feed_suffix: {
        type: "string",
        description: "仅 bootstrap 可选：卡面顶部标题后缀（2-6字，省略时自动从 name 拆分）。",
      },
      card_type: {
        type: "string",
        enum: ["post", "card"],
        description: "仅 bootstrap 可选：作品形态，默认 post（个人页作品）。",
      },
      resume: {
        type: "string",
        description: "create_blank / bootstrap 可选：续跑指定空项目 ID（--resume <projectId>）。",
      },
      timeout_seconds: {
        type: "integer",
        description: "可选：create_blank / bootstrap 的 --timeout 秒数（默认 300）。",
      },
      runtime: {
        type: "boolean",
        description: "仅 action='status' 使用：为 true 时附加 --runtime 查看 deployPolicy、数据库与沙箱就绪状态。",
      },
      file: {
        type: "string",
        description: "仅 action='resolve' 必填：存在冲突的相对文件路径。",
      },
      keep: {
        type: "string",
        enum: ["local", "remote"],
        description: "仅 action='resolve' 使用：保留版本（默认 local）。",
      },
      errors_only: {
        type: "boolean",
        description: "仅 action='logs' 使用：为 true 时仅看报错日志（--errors，默认 true）。",
      },
      deps_action: {
        type: "string",
        enum: ["add", "remove", "install"],
        description: "仅 action='deps' 必填：add / remove / install。",
      },
      packages: {
        type: "array",
        items: { type: "string" },
        description: "仅 action='deps' 且 deps_action 为 add/remove 时必填：包名列表（如 ['@open-dy/threejs@latest']）。",
      },
      target: {
        type: "string",
        enum: ["root", "opencard", "server"],
        description: "仅 action='deps' 使用：依赖目标（默认 root 落地页；兴趣卡用 opencard；后端用 server）。",
      },
      dev: {
        type: "boolean",
        description: "仅 action='deps' 且 deps_action='add' 使用：作为 devDependency 安装。",
      },
    },
    output: {
      schema: CARD_TOOL_OUTPUT_SCHEMA,
      render: (_args, value) => renderCardToolResult(value),
    },
    isConcurrencySafe: (args) =>
      args.action === "list" ||
      args.action === "status" ||
      args.action === "dev_status" ||
      args.action === "logs",
    presentCall: (args) => ({
      card: "generic",
      title: args.action === "bootstrap" ? `一键初始化兴趣卡 · ${args.name || ""}` : `抖音兴趣卡工程 · ${args.action}`,
      kind:
        args.action === "list" ||
        args.action === "status" ||
        args.action === "dev_status" ||
        args.action === "logs"
          ? "read"
          : "execute",
    }),
    async execute(args, exec) {
      const cwd = resolveSessionCwd(ctx, exec, args.project_dir);
      const callerModel = resolveCallerModel(exec);
      const commonOpts = {
        signal: exec?.signal,
        callerAgent: config.callerAgent || "deepseek-harness",
        callerModel,
        cliBin: config.cliBin,
      };

      if (args.action === "bootstrap") {
        return runBootstrapPipeline(args, cwd, commonOpts);
      }

      let cliArgs = [];
      let timeoutMs = 180_000;

      switch (args.action) {
        case "list":
          cliArgs = ["list"];
          timeoutMs = 60_000;
          break;
        case "create_blank":
          cliArgs = ["create", "--blank"];
          if (args.name) cliArgs.push("--name", args.name);
          if (args.resume) cliArgs.push("--resume", args.resume);
          if (typeof args.timeout_seconds === "number" && args.timeout_seconds > 0) {
            cliArgs.push("--timeout", String(args.timeout_seconds));
            timeoutMs = Math.max(timeoutMs, (args.timeout_seconds + 30) * 1000);
          } else {
            timeoutMs = 330_000;
          }
          break;
        case "create_status":
          if (!args.project) throw new Error("action='create_status' 需要传入 project（项目 ID）");
          cliArgs = ["create", "status", "--project", args.project, "--wait"];
          timeoutMs = 330_000;
          break;
        case "pull":
          if (!args.project) throw new Error("action='pull' 需要传入 project（项目 ID 或链接）");
          cliArgs = ["pull", args.project];
          if (args.target_dir) cliArgs.push(args.target_dir);
          timeoutMs = 180_000;
          break;
        case "rename":
          if (!args.name) throw new Error("action='rename' 需要传入 name（1-20字中文名称）");
          cliArgs = ["rename", "--name", args.name];
          timeoutMs = 60_000;
          break;
        case "status":
          cliArgs = ["status"];
          if (args.runtime) cliArgs.push("--runtime");
          timeoutMs = 60_000;
          break;
        case "resolve":
          if (!args.file) throw new Error("action='resolve' 需要传入 file（冲突文件路径）");
          cliArgs = ["resolve", args.file, "--keep", args.keep || "local"];
          timeoutMs = 60_000;
          break;
        case "dev_status":
          cliArgs = ["dev", "status"];
          if (args.project) cliArgs.push("--project", args.project);
          timeoutMs = 60_000;
          break;
        case "dev_restart":
          cliArgs = ["dev", "restart"];
          if (args.project) cliArgs.push("--project", args.project);
          timeoutMs = 180_000;
          break;
        case "logs":
          cliArgs = ["logs"];
          if (args.errors_only !== false) cliArgs.push("--errors");
          timeoutMs = 60_000;
          break;
        case "deps": {
          const da = args.deps_action;
          if (!da) throw new Error("action='deps' 需要传入 deps_action (add|remove|install)");
          cliArgs = ["deps", da];
          if (da === "add" || da === "remove") {
            if (!Array.isArray(args.packages) || args.packages.length === 0) {
              throw new Error(`deps_action='${da}' 需要传入非空的 packages 数组`);
            }
            cliArgs.push(...args.packages);
          }
          if (args.target && args.target !== "root") {
            cliArgs.push("--target", args.target);
          }
          if (da === "add" && args.dev) cliArgs.push("--dev");
          if (args.project) cliArgs.push("--project", args.project);
          timeoutMs = 240_000;
          break;
        }
      }

      const res = await runInterestCardCli(cliArgs, {
        ...commonOpts,
        cwd,
        timeoutMs,
      });

      const summary = res.ok
        ? `dy_card_project(${args.action}) 执行成功。`
        : `dy_card_project(${args.action}) 执行失败: ${res.error?.code || "ERROR"} - ${res.error?.message || "未知错误"}`;

      return {
        ok: res.ok,
        command: res.command,
        cwd,
        summary,
        ...(res.data !== undefined ? { data: res.data } : {}),
        ...(res.error !== undefined ? { error: res.error } : {}),
        ...(res.warnings.length > 0 ? { warnings: res.warnings } : {}),
      };
    },
  });
}

async function runBootstrapPipeline(args, cwd, commonOpts) {
  const cardName = String(args.name || "").trim();
  if (!cardName || cardName.length > 20) {
    throw new Error("action='bootstrap' 需要传入 1-20 字的中文兴趣卡名称 name");
  }

  const steps = [];
  const warnings = [];
  const fail = (stage, res) => ({
    ok: false,
    command: res.command || `bootstrap:${stage}`,
    cwd,
    summary: `bootstrap 在阶段 [${stage}] 失败: ${res.error?.code || "ERROR"} - ${res.error?.message || "未知错误"}`,
    ...(typeof res.data?.userMessage === "string" ? { userMessage: res.data.userMessage } : {}),
    data: { failedStage: stage, steps },
    error: res.error,
    ...(warnings.length > 0 ? { warnings } : {}),
  });

  // Step 1: upgrade --check (auto-upgrade if updateAvailable)
  const upCheck = await runInterestCardCli(["upgrade", "--check"], {
    ...commonOpts,
    cwd,
    timeoutMs: 60_000,
  });
  warnings.push(...upCheck.warnings);
  steps.push({ stage: "upgrade_check", ok: upCheck.ok, version: upCheck.data?.currentVersion, updateAvailable: upCheck.data?.updateAvailable });
  if (upCheck.ok && upCheck.data?.updateAvailable) {
    const up = await runInterestCardCli(["upgrade"], { ...commonOpts, cwd, timeoutMs: 180_000 });
    warnings.push(...up.warnings);
    steps.push({ stage: "upgrade", ok: up.ok, updatedCli: up.data?.updatedCli });
    if (!up.ok) return fail("upgrade", up);
  }

  // Step 2: create --blank
  const createArgs = ["create", "--blank"];
  if (args.resume) createArgs.push("--resume", args.resume);
  const timeoutSec = typeof args.timeout_seconds === "number" && args.timeout_seconds > 0 ? args.timeout_seconds : 300;
  createArgs.push("--timeout", String(timeoutSec));

  const createRes = await runInterestCardCli(createArgs, {
    ...commonOpts,
    cwd,
    timeoutMs: (timeoutSec + 30) * 1000,
  });
  warnings.push(...createRes.warnings);
  steps.push({ stage: "create_blank", ok: createRes.ok, status: createRes.data?.status, projectId: createRes.data?.projectId });
  if (!createRes.ok) return fail("create_blank", createRes);

  const projectId = createRes.data?.projectId;
  if (!projectId) {
    return fail("create_blank", {
      command: createRes.command,
      error: { code: "MISSING_PROJECT_ID", message: "create --blank 未返回 projectId" },
    });
  }

  // Handle running status automatically
  if (createRes.data?.status === "running") {
    const waitRes = await runInterestCardCli(["create", "status", "--project", projectId, "--wait"], {
      ...commonOpts,
      cwd,
      timeoutMs: 330_000,
    });
    warnings.push(...waitRes.warnings);
    steps.push({ stage: "create_status", ok: waitRes.ok, status: waitRes.data?.status });
    if (!waitRes.ok) return fail("create_status", waitRes);
  }

  // Step 3: pull
  const targetDirArg = args.target_dir?.trim() || makeProjectFolderSlug(cardName, projectId);
  const projectDir = resolve(cwd, targetDirArg);
  const pullRes = await runInterestCardCli(["pull", projectId, targetDirArg], {
    ...commonOpts,
    cwd,
    timeoutMs: 180_000,
  });
  warnings.push(...pullRes.warnings);
  steps.push({ stage: "pull", ok: pullRes.ok, projectDir, skillsCount: pullRes.data?.skills?.length ?? 0 });
  if (!pullRes.ok) return fail("pull", pullRes);

  // Step 4: rename
  const renameRes = await runInterestCardCli(["rename", "--name", cardName], {
    ...commonOpts,
    cwd: projectDir,
    timeoutMs: 60_000,
  });
  warnings.push(...renameRes.warnings);
  steps.push({ stage: "rename", ok: renameRes.ok, name: cardName });
  if (!renameRes.ok) return fail("rename", renameRes);

  // Step 5: set cardType: "post" & update feed/feed-card.json title
  const cardType = args.card_type || "post";
  const patched = patchPostRoutingAndFeed(projectDir, cardName, args.feed_prefix, args.feed_suffix, cardType);
  steps.push({ stage: "patch_post_and_feed", ok: true, cardType, ...patched });

  // Step 6: initial push
  const pushRes = await runInterestCardCli(["push", "--message", `初始化${cardName.slice(0, 12)}`], {
    ...commonOpts,
    cwd: projectDir,
    timeoutMs: 180_000,
  });
  warnings.push(...pushRes.warnings);
  steps.push({ stage: "initial_push", ok: pushRes.ok, committed: pushRes.data?.committed });
  if (!pushRes.ok) return fail("initial_push", pushRes);

  return {
    ok: true,
    command: `bootstrap(${cardName})`,
    cwd: projectDir,
    summary: `一键初始化完成！项目「${cardName}」(${projectId}) 已拉取到 ${projectDir}，已配置个人页作品形态(${cardType})与标题「${patched.feedTitle || cardName}」并完成首次 push。下一步请阅读官方 generate/design skill 并编写 opencard/src 与 src 代码，完成后调用 dy_card_publish({ action: "ship", project_dir: ${JSON.stringify(projectDir)}, ... }) 一键验收并提审！`,
    data: {
      projectId,
      projectName: cardName,
      projectDir,
      cardType,
      feedTitle: patched.feedTitle,
      skills: pullRes.data?.skills,
      devError: createRes.data?.devError,
      steps,
    },
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}
