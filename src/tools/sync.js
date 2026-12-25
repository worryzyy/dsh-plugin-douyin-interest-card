import { runInterestCardCli } from "../cli-runner.js";
import {
  CARD_TOOL_OUTPUT_SCHEMA,
  defineCardTool,
  renderCardToolResult,
  resolveCallerModel,
  resolveSessionCwd,
} from "../host-tools.js";

export function createSyncTool(ctx, config = {}) {
  return defineCardTool({
    name: "dy_card_sync",
    description:
      "将本地兴趣卡代码同步到平台沙箱并执行官方校验：push（自动附加 --caller-agent=deepseek-harness）、verify（静态/完整构建校验）或 push_and_verify（一键同步并校验）。",
    parameters: {
      action: {
        type: "string",
        required: true,
        enum: ["push", "verify", "push_and_verify"],
        description: "操作类型：push、verify 或 push_and_verify。",
      },
      project_dir: {
        type: "string",
        description: "可选：兴趣卡工程目录路径（默认使用当前会话工作目录）。",
      },
      message: {
        type: "string",
        description: "16字以内中文改动摘要（不要写「CLI」前缀；push 与 push_and_verify 必填）。",
      },
      full: {
        type: "boolean",
        description: "是否执行完整校验（verify --full；默认 false 执行静态校验）。",
      },
    },
    output: {
      schema: CARD_TOOL_OUTPUT_SCHEMA,
      render: (_args, value) => renderCardToolResult(value),
    },
    isConcurrencySafe: () => false,
    presentCall: (args) => ({
      card: "generic",
      title: `抖音兴趣卡同步 · ${args.action}`,
      kind: "execute",
    }),
    async execute(args, exec) {
      const cwd = resolveSessionCwd(ctx, exec, args.project_dir);
      const callerModel = resolveCallerModel(exec);
      const commonOpts = {
        cwd,
        signal: exec?.signal,
        callerAgent: config.callerAgent || "deepseek-harness",
        callerModel,
        cliBin: config.cliBin,
      };

      if (args.action === "push") {
        if (!args.message || !args.message.trim()) {
          throw new Error("action='push' 需要传入 16 字以内的中文改动摘要 message");
        }
        const res = await runInterestCardCli(["push", "--message", args.message.trim()], {
          ...commonOpts,
          timeoutMs: 180_000,
        });
        const notes = [];
        if (res.data?.feedTitleWarning) notes.push(`feedTitleWarning: ${res.data.feedTitleWarning}`);
        if (res.data?.committed === false && res.data?.commitError) {
          notes.push(`commitError: ${res.data.commitError}`);
        }
        const summary = res.ok
          ? `代码已同步到沙箱${notes.length ? `（注意：${notes.join("；")}）` : "。"}`
          : `push 失败: ${res.error?.code || "ERROR"} - ${res.error?.message || "未知错误"}`;
        return {
          ok: res.ok,
          command: res.command,
          cwd,
          summary,
          ...(res.data !== undefined ? { data: res.data } : {}),
          ...(res.error !== undefined ? { error: res.error } : {}),
          ...(res.warnings.length > 0 ? { warnings: res.warnings } : {}),
        };
      }

      if (args.action === "verify") {
        const cliArgs = ["verify"];
        if (args.full) cliArgs.push("--full");
        const res = await runInterestCardCli(cliArgs, {
          ...commonOpts,
          timeoutMs: args.full ? 300_000 : 180_000,
        });
        const summary = res.ok
          ? `沙箱校验通过 (${args.full ? "full" : "static"})。`
          : `沙箱校验失败: ${res.error?.code || "ERROR"} - ${res.error?.message || "请检查 error.details.stdout / stderr"}`;
        return {
          ok: res.ok,
          command: res.command,
          cwd,
          summary,
          ...(res.data !== undefined ? { data: res.data } : {}),
          ...(res.error !== undefined ? { error: res.error } : {}),
          ...(res.warnings.length > 0 ? { warnings: res.warnings } : {}),
        };
      }

      // push_and_verify
      if (!args.message || !args.message.trim()) {
        throw new Error("action='push_and_verify' 需要传入 16 字以内的中文改动摘要 message");
      }
      const pushRes = await runInterestCardCli(["push", "--message", args.message.trim()], {
        ...commonOpts,
        timeoutMs: 180_000,
      });
      if (!pushRes.ok) {
        return {
          ok: false,
          command: pushRes.command,
          cwd,
          summary: `push 阶段失败，已中止 verify: ${pushRes.error?.code || "ERROR"} - ${pushRes.error?.message || "未知错误"}`,
          ...(pushRes.data !== undefined ? { data: { push: pushRes.data } } : {}),
          ...(pushRes.error !== undefined ? { error: pushRes.error } : {}),
          ...(pushRes.warnings.length > 0 ? { warnings: pushRes.warnings } : {}),
        };
      }

      const verifyArgs = ["verify"];
      if (args.full) verifyArgs.push("--full");
      const verifyRes = await runInterestCardCli(verifyArgs, {
        ...commonOpts,
        timeoutMs: args.full ? 300_000 : 180_000,
      });

      const warnings = [...pushRes.warnings, ...verifyRes.warnings];
      const summary = verifyRes.ok
        ? `push 与 verify (${args.full ? "full" : "static"}) 全部通过。`
        : `push 成功，但 verify 失败: ${verifyRes.error?.code || "ERROR"} - ${verifyRes.error?.message || "请查看报错并修复"}`;

      return {
        ok: verifyRes.ok,
        command: `${pushRes.command} && ${verifyRes.command}`,
        cwd,
        summary,
        data: {
          push: pushRes.data,
          verify: verifyRes.data,
        },
        ...(verifyRes.error !== undefined ? { error: verifyRes.error } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    },
  });
}
