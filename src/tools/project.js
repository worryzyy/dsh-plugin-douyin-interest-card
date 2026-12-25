import { runInterestCardCli } from "../cli-runner.js";
import {
  CARD_TOOL_OUTPUT_SCHEMA,
  defineCardTool,
  renderCardToolResult,
  resolveCallerModel,
  resolveSessionCwd,
} from "../host-tools.js";

export function createProjectTool(ctx, config = {}) {
  return defineCardTool({
    name: "dy_card_project",
    description:
      "管理抖音兴趣卡工程生命周期：列出已有兴趣卡（list）、新建空白卡（create_blank）、查询创建进度（create_status）、拉取到本地（pull）、重命名（rename）、查看同步与运行时状态（status）、解决冲突（resolve）、管理沙箱开发服务（dev_status/dev_restart）、查看沙箱日志（logs）与沙箱依赖（deps）。自动附加 --caller-agent=deepseek-harness。",
    parameters: {
      action: {
        type: "string",
        required: true,
        enum: [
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
        description: "工程管理操作类型。",
      },
      project_dir: {
        type: "string",
        description: "可选：兴趣卡工程目录路径（默认使用当前会话工作目录）。",
      },
      project: {
        type: "string",
        description: "项目 ID 或创作者中心链接（pull、create_status 或未绑定目录操作时必填）。",
      },
      target_dir: {
        type: "string",
        description: "仅 action='pull' 使用：拉取到本地的目标目录名或绝对路径。",
      },
      name: {
        type: "string",
        description: "兴趣卡中文名称（1-20字，action='rename' 必填，action='create_blank' 可选）。",
      },
      resume: {
        type: "string",
        description: "仅 action='create_blank' 使用：续跑指定空项目 ID（--resume <projectId>）。",
      },
      timeout_seconds: {
        type: "integer",
        description: "可选：传递给 create_blank 的 --timeout 秒数（默认 300）。",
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
      title: `抖音兴趣卡工程 · ${args.action}`,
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
        cwd,
        signal: exec?.signal,
        timeoutMs,
        callerAgent: config.callerAgent || "deepseek-harness",
        callerModel,
        cliBin: config.cliBin,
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
