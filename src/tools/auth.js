import { runInterestCardCli } from "../cli-runner.js";
import {
  attachLocalImages,
  CARD_TOOL_OUTPUT_SCHEMA,
  defineCardTool,
  renderCardToolResult,
  resolveSessionCwd,
} from "../host-tools.js";

export function createAuthTool(ctx, config = {}) {
  return defineCardTool({
    name: "dy_card_auth",
    description:
      "抖音兴趣卡 CLI 认证、版本检查/升级与打开创作者中心链接。开工前请先执行 action='upgrade_check'；遇到 CARD_AUTH_EXPIRED 时执行 action='login' 并将返回的 userMessage 原样发给创作者。",
    parameters: {
      action: {
        type: "string",
        required: true,
        enum: ["upgrade_check", "upgrade", "login", "open_url"],
        description:
          "操作类型：upgrade_check（检查 CLI 与 skill 版本）、upgrade（升级 CLI 与 skill）、login（创作者中心授权登录）、open_url（获取当前工程创作者中心链接）。",
      },
      project_dir: {
        type: "string",
        description: "可选：兴趣卡工程目录路径（默认使用当前会话工作目录）。",
      },
      qr: {
        type: "boolean",
        description: "仅 action='login' 有效：创作者明确要求手机扫码登录时设为 true（默认走链接授权）。",
      },
      browser_headed: {
        type: "boolean",
        description: "仅 action='login' 有效：在本机弹出可见浏览器窗口完成登录。",
      },
    },
    output: {
      schema: CARD_TOOL_OUTPUT_SCHEMA,
      render: (_args, value) => renderCardToolResult(value),
    },
    isConcurrencySafe: (args) => args.action === "upgrade_check" || args.action === "open_url",
    presentCall: (args) => ({
      card: "generic",
      title: `抖音兴趣卡 · ${args.action}`,
      kind: args.action === "upgrade_check" || args.action === "open_url" ? "read" : "execute",
    }),
    async execute(args, exec) {
      const cwd = resolveSessionCwd(ctx, exec, args.project_dir);
      let cliArgs;
      let timeoutMs = 120_000;

      switch (args.action) {
        case "upgrade_check":
          cliArgs = ["upgrade", "--check"];
          timeoutMs = 60_000;
          break;
        case "upgrade":
          cliArgs = ["upgrade"];
          timeoutMs = 180_000;
          break;
        case "login":
          cliArgs = ["login", "--platform", "creator"];
          if (args.qr) cliArgs.push("--qr");
          if (args.browser_headed) cliArgs.push("--browser-headed");
          timeoutMs = 90_000;
          break;
        case "open_url":
          cliArgs = ["open", "--print-only"];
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

      const data = res.data;
      const userMessage =
        typeof data?.userMessage === "string" && data.userMessage.trim()
          ? data.userMessage
          : undefined;

      const imageEntries = [];
      if (typeof data?.qrImagePath === "string" && data.qrImagePath) {
        imageEntries.push({ label: "登录二维码", path: data.qrImagePath });
      }
      const attachedImages = await attachLocalImages(ctx, exec, imageEntries);

      let summary;
      if (!res.ok) {
        summary = `执行失败 (${res.command}): ${res.error?.code || "ERROR"} - ${res.error?.message || "未知错误"}`;
      } else if (args.action === "upgrade_check") {
        summary = data?.updateAvailable
          ? `发现新版 interest-card-cli (${data.latestVersion || "latest"})，当前 ${data.currentVersion || "unknown"}，请立即执行 action='upgrade'。`
          : `interest-card-cli 已是最新 (${data?.currentVersion || "ok"})。`;
      } else if (args.action === "login") {
        summary = `登录状态: ${data?.status || "ok"}${data?.expiresAtText ? `（有效期至 ${data.expiresAtText}）` : ""}`;
      } else if (args.action === "open_url") {
        summary = `创作者中心链接: ${data?.url || "(未返回)"}`;
      } else {
        summary = `升级完成 (updatedCli=${String(data?.updatedCli ?? true)})。`;
      }

      return {
        ok: res.ok,
        command: res.command,
        cwd,
        summary,
        ...(userMessage ? { userMessage } : {}),
        ...(data !== undefined ? { data } : {}),
        ...(res.error !== undefined ? { error: res.error } : {}),
        ...(res.warnings.length > 0 ? { warnings: res.warnings } : {}),
        ...(imageEntries.length > 0 ? { imagePaths: imageEntries.map((e) => e.path) } : {}),
        ...(attachedImages.length > 0 ? { attachedImages } : {}),
      };
    },
  });
}
