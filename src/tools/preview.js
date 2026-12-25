import { runInterestCardCli } from "../cli-runner.js";
import {
  attachLocalImages,
  CARD_TOOL_OUTPUT_SCHEMA,
  defineCardTool,
  renderCardToolResult,
  resolveSessionCwd,
} from "../host-tools.js";

function collectPreviewImages(data) {
  const images = [];
  if (typeof data?.qrImagePath === "string" && data.qrImagePath.trim()) {
    images.push({ label: "真机预览二维码", path: data.qrImagePath.trim() });
  }
  if (Array.isArray(data?.artifacts)) {
    for (const art of data.artifacts) {
      if (typeof art?.path === "string" && art.path.trim()) {
        images.push({ label: art.name || art.kind || "浏览器截图", path: art.path.trim() });
      }
    }
  }
  if (typeof data?.screenshotPath === "string" && data.screenshotPath.trim()) {
    images.push({ label: "浏览器截图", path: data.screenshotPath.trim() });
  }
  return images;
}

export function createPreviewTool(ctx, config = {}) {
  return defineCardTool({
    name: "dy_card_preview",
    description:
      "抖音兴趣卡真机预览与沙箱浏览器可视化验收：生成抖音 App 扫码预览二维码（qr_preview），以及控制沙箱无头浏览器打开/截图/交互/读控制台（browser_open / browser_shot / browser_snap / browser_act / browser_read / browser_run / browser_close）。在多模态模型下自动将二维码与截图作为图片块挂载，同时始终输出本地绝对路径。",
    parameters: {
      action: {
        type: "string",
        required: true,
        enum: [
          "qr_preview",
          "browser_open",
          "browser_shot",
          "browser_snap",
          "browser_act",
          "browser_read",
          "browser_run",
          "browser_close",
        ],
        description: "预览或沙箱浏览器操作类型。",
      },
      project_dir: {
        type: "string",
        description: "可选：兴趣卡工程目录路径（默认使用当前会话工作目录）。",
      },
      no_vconsole: {
        type: "boolean",
        description: "仅 qr_preview 使用：关闭 vConsole 调试面板。",
      },
      timeout_seconds: {
        type: "integer",
        description: "仅 qr_preview 可选：预览构建超时秒数。",
      },
      page: {
        type: "string",
        enum: ["card", "landing"],
        description: "browser_open / browser_snap 页面类型：card（默认）或 landing（落地页）。",
      },
      area: {
        type: "string",
        enum: ["card", "face"],
        description: "browser_shot / browser_snap 截图区域：face（仅卡面 343x436）或 card（整页）。",
      },
      full: {
        type: "boolean",
        description: "browser_shot / browser_snap 是否截取整页长图（含内部滚动内容）。",
      },
      name: {
        type: "string",
        description: "截图文件名称（如 card、face、landing、after）。",
      },
      shot: {
        type: "string",
        description: "browser_open / browser_act 附带的截图名称（--shot <name>）。",
      },
      viewport: {
        type: "string",
        description: "可选手机视口尺寸（如 375x812、390x844）。",
      },
      click: {
        type: "string",
        description: "仅 browser_snap 可选：截图前点击目标（如 text:出牌 或 xy:180,620）。",
      },
      wait: {
        type: "string",
        description: "仅 browser_snap 可选：等待条件（如 stable）。",
      },
      verb: {
        type: "string",
        description: "仅 browser_act 必填：动作动词（如 click、input、scroll）。",
      },
      target: {
        type: "string",
        description: "仅 browser_act 使用：目标定位（如 text:开始挑战 或 xy:180,500）。",
      },
      in_host: {
        type: "boolean",
        description: "仅 browser_act 使用：目标在宿主壳上时设为 true（--in host）。",
      },
      expect: {
        type: "string",
        description: "仅 browser_act 可选：动作后等待条件（如 stable）。",
      },
      read_target: {
        type: "string",
        enum: ["console", "map", "state"],
        description: "仅 browser_read 必填：console（控制台日志）、map（可点目标坐标图）或 state。",
      },
      level: {
        type: "string",
        enum: ["error", "warn", "info"],
        description: "仅 browser_read(console) 可选：日志级别（默认 error）。",
      },
      steps_file: {
        type: "string",
        description: "仅 browser_run 必填：步骤 JSON 文件路径（--steps <path>）。",
      },
    },
    output: {
      schema: CARD_TOOL_OUTPUT_SCHEMA,
      render: (_args, value) => renderCardToolResult(value),
    },
    isConcurrencySafe: () => false,
    presentCall: (args) => ({
      card: "generic",
      title: `抖音兴趣卡预览 · ${args.action}`,
      kind: args.action === "browser_read" ? "read" : "execute",
    }),
    async execute(args, exec) {
      const cwd = resolveSessionCwd(ctx, exec, args.project_dir);
      let cliArgs = [];
      let timeoutMs = 180_000;

      switch (args.action) {
        case "qr_preview":
          cliArgs = ["preview"];
          if (args.no_vconsole) cliArgs.push("--no-vconsole");
          if (typeof args.timeout_seconds === "number" && args.timeout_seconds > 0) {
            cliArgs.push("--timeout", String(args.timeout_seconds));
            timeoutMs = Math.max(timeoutMs, (args.timeout_seconds + 30) * 1000);
          }
          break;
        case "browser_open":
          cliArgs = ["browser", "open"];
          if (args.page === "landing") cliArgs.push("--page", "landing");
          if (args.shot || args.name) cliArgs.push("--shot", args.shot || args.name);
          if (args.viewport) cliArgs.push("--viewport", args.viewport);
          break;
        case "browser_shot":
          cliArgs = ["browser", "shot"];
          if (args.area) cliArgs.push("--area", args.area);
          if (args.full) cliArgs.push("--full");
          if (args.name || args.shot) cliArgs.push("--name", args.name || args.shot);
          break;
        case "browser_snap":
          cliArgs = ["browser", "snap"];
          if (args.page === "landing") cliArgs.push("--page", "landing");
          if (args.area) cliArgs.push("--area", args.area);
          if (args.full) cliArgs.push("--full");
          if (args.click) cliArgs.push("--click", args.click);
          if (args.wait) cliArgs.push("--wait", args.wait);
          if (args.viewport) cliArgs.push("--viewport", args.viewport);
          if (args.name || args.shot) cliArgs.push("--name", args.name || args.shot);
          break;
        case "browser_act":
          if (!args.verb) throw new Error("action='browser_act' 需要传入 verb（如 click）");
          cliArgs = ["browser", "act", args.verb];
          if (args.target) cliArgs.push("--target", args.target);
          if (args.in_host) cliArgs.push("--in", "host");
          if (args.expect) cliArgs.push("--expect", args.expect);
          if (args.shot || args.name) cliArgs.push("--shot", args.shot || args.name);
          break;
        case "browser_read":
          if (!args.read_target) throw new Error("action='browser_read' 需要传入 read_target (console|map|state)");
          cliArgs = ["browser", "read", args.read_target];
          if (args.read_target === "console") {
            cliArgs.push("--level", args.level || "error");
          }
          timeoutMs = 60_000;
          break;
        case "browser_run":
          if (!args.steps_file) throw new Error("action='browser_run' 需要传入 steps_file");
          cliArgs = ["browser", "run", "--steps", args.steps_file];
          timeoutMs = 240_000;
          break;
        case "browser_close":
          cliArgs = ["browser", "close"];
          timeoutMs = 30_000;
          break;
      }

      const res = await runInterestCardCli(cliArgs, {
        cwd,
        signal: exec?.signal,
        timeoutMs,
        callerAgent: config.callerAgent || "deepseek-harness",
        cliBin: config.cliBin,
      });

      const imageEntries = collectPreviewImages(res.data);
      const attachedImages = await attachLocalImages(ctx, exec, imageEntries);

      let summary;
      if (!res.ok) {
        summary = `dy_card_preview(${args.action}) 失败: ${res.error?.code || "ERROR"} - ${res.error?.message || "未知错误"}`;
      } else if (args.action === "qr_preview") {
        summary = `真机预览二维码已生成${res.data?.expiresAtText ? `（有效期至 ${res.data.expiresAtText}）` : ""}。请将二维码图片原样展示给创作者用抖音 App 扫码。`;
      } else if (imageEntries.length > 0) {
        summary = `dy_card_preview(${args.action}) 完成，已产出 ${imageEntries.length} 张截图（请务必实际审阅截图后再交付）。`;
      } else {
        summary = `dy_card_preview(${args.action}) 执行成功。`;
      }

      return {
        ok: res.ok,
        command: res.command,
        cwd,
        summary,
        ...(res.data !== undefined ? { data: res.data } : {}),
        ...(res.error !== undefined ? { error: res.error } : {}),
        ...(res.warnings.length > 0 ? { warnings: res.warnings } : {}),
        ...(imageEntries.length > 0 ? { imagePaths: imageEntries.map((e) => e.path) } : {}),
        ...(attachedImages.length > 0 ? { attachedImages } : {}),
      };
    },
  });
}
