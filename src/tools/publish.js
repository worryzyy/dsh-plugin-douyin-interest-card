import { runInterestCardCli } from "../cli-runner.js";
import {
  attachLocalImages,
  CARD_TOOL_OUTPUT_SCHEMA,
  defineCardTool,
  renderCardToolResult,
  resolveSessionCwd,
} from "../host-tools.js";

const READ_ONLY_ACTIONS = new Set([
  "publish_config_get",
  "publish_check",
  "publish_share",
  "review_status",
  "data_metrics",
  "capability_share_link",
  "capability_domain_list",
  "capability_privacy_get",
  "capability_privacy_items",
  "capability_cloud_status",
  "capability_db_status",
  "capability_db_preflight",
]);

export function createPublishTool(ctx, config = {}) {
  return defineCardTool({
    name: "dy_card_publish",
    description:
      "抖音兴趣卡发布、审核、运营数据与平台能力配置：预检（precheck）、基础资料读写（publish_config_get/set）、发布校验与送审（publish_check/publish_submit）、线上分享码（publish_share）、审核状态与撤回（review_status/review_withdraw）、运营数据（data_metrics）及域名/隐私/云数据库/分享链接能力（capability_*）。注意：review_withdraw 必须获得创作者明确同意后传 confirm_user_approved=true。",
    parameters: {
      action: {
        type: "string",
        required: true,
        enum: [
          "precheck",
          "publish_config_get",
          "publish_config_set",
          "publish_check",
          "publish_submit",
          "publish_share",
          "review_status",
          "review_withdraw",
          "data_metrics",
          "capability_share_link",
          "capability_domain_list",
          "capability_domain_add",
          "capability_privacy_get",
          "capability_privacy_items",
          "capability_privacy_add",
          "capability_cloud_status",
          "capability_cloud_init",
          "capability_db_status",
          "capability_db_init",
          "capability_db_preflight",
        ],
        description: "发布、审核或能力配置操作类型。",
      },
      project_dir: {
        type: "string",
        description: "可选：兴趣卡工程目录路径（默认使用当前会话工作目录）。",
      },
      name: {
        type: "string",
        description: "publish_config_set 可选：兴趣卡名称（--name）。",
      },
      summary: {
        type: "string",
        description: "publish_config_set 可选：兴趣卡简介（--summary）。",
      },
      icon: {
        type: "string",
        description: "publish_config_set 可选：经 transfer_file 转存后的方形图标 URL（--icon）。",
      },
      search_alias: {
        type: "string",
        description: "publish_config_set 可选：搜索别名（--search-alias）。",
      },
      search_tag: {
        type: "string",
        description: "publish_config_set 可选：搜索标签（--search-tag）。",
      },
      skip_check: {
        type: "boolean",
        description: "publish_submit 可选：已自行核对云端数据库迁移待核对项后跳过检查（--skip-check）。",
      },
      confirm_id: {
        type: "string",
        description: "publish_submit 可选：首次发布确认单 ID（--confirm-id）。",
      },
      wait: {
        type: "boolean",
        description: "publish_submit(带 confirm_id) 或 review_status 可选：等待状态完成（--wait / --watch）。",
      },
      confirm_user_approved: {
        type: "boolean",
        description: "仅 review_withdraw 必填且必须为 true：确认创作者已明确同意撤回在审版本。",
      },
      domains: {
        type: "array",
        items: { type: "string" },
        description: "仅 capability_domain_add 必填：要添加的合规域名列表。",
      },
      privacy_ids: {
        type: "string",
        description: "仅 capability_privacy_add 必填：隐私声明项 ID（逗号分隔）。",
      },
      apply_desc: {
        type: "string",
        description: "仅 capability_privacy_add 必填：隐私项实际用途说明（--apply-desc）。",
      },
      env: {
        type: "string",
        enum: ["DEV", "PROD", "BOTH"],
        description: "仅 capability_db_preflight 可选：检查环境（默认 BOTH）。",
      },
    },
    output: {
      schema: CARD_TOOL_OUTPUT_SCHEMA,
      render: (_args, value) => renderCardToolResult(value),
    },
    isConcurrencySafe: (args) => READ_ONLY_ACTIONS.has(args.action),
    presentCall: (args) => ({
      card: "generic",
      title: `抖音兴趣卡发布 · ${args.action}`,
      kind: READ_ONLY_ACTIONS.has(args.action) ? "read" : "execute",
    }),
    async execute(args, exec) {
      const cwd = resolveSessionCwd(ctx, exec, args.project_dir);

      // Hard safety gate matching official Douyin CLI skill rules
      if (args.action === "review_withdraw" && args.confirm_user_approved !== true) {
        return {
          ok: false,
          command: "interest-card-cli review withdraw (blocked by safety gate)",
          cwd,
          summary:
            "安全拦截：review withdraw 必须先征得创作者明确同意，确认后再传 confirm_user_approved=true 执行。",
          error: {
            code: "WITHDRAW_REQUIRES_USER_APPROVAL",
            message: "请先向创作者确认是否撤回当前在审版本，不要擅自撤回。",
          },
        };
      }

      let cliArgs = [];
      let timeoutMs = 120_000;

      switch (args.action) {
        case "precheck":
          cliArgs = ["precheck"];
          timeoutMs = 240_000;
          break;
        case "publish_config_get":
          cliArgs = ["publish", "config"];
          break;
        case "publish_config_set":
          cliArgs = ["publish", "config"];
          if (args.name) cliArgs.push("--name", args.name);
          if (args.summary) cliArgs.push("--summary", args.summary);
          if (args.icon) cliArgs.push("--icon", args.icon);
          if (args.search_alias) cliArgs.push("--search-alias", args.search_alias);
          if (args.search_tag) cliArgs.push("--search-tag", args.search_tag);
          if (cliArgs.length === 2) {
            throw new Error("publish_config_set 至少需要传入 name / summary / icon / search_alias / search_tag 之一");
          }
          break;
        case "publish_check":
          cliArgs = ["publish", "check"];
          timeoutMs = 120_000;
          break;
        case "publish_submit":
          cliArgs = ["publish", "submit"];
          if (args.skip_check) cliArgs.push("--skip-check");
          if (args.confirm_id) cliArgs.push("--confirm-id", args.confirm_id);
          if (args.wait) cliArgs.push("--wait");
          timeoutMs = args.wait ? 620_000 : 120_000;
          break;
        case "publish_share":
          cliArgs = ["publish", "share"];
          break;
        case "review_status":
          cliArgs = ["review", "status"];
          if (args.wait) cliArgs.push("--watch");
          timeoutMs = args.wait ? 300_000 : 60_000;
          break;
        case "review_withdraw":
          cliArgs = ["review", "withdraw"];
          break;
        case "data_metrics":
          cliArgs = ["data", "metrics"];
          break;
        case "capability_share_link":
          cliArgs = ["capability", "share-link"];
          break;
        case "capability_domain_list":
          cliArgs = ["capability", "domain", "list"];
          break;
        case "capability_domain_add":
          if (!Array.isArray(args.domains) || args.domains.length === 0) {
            throw new Error("capability_domain_add 需要传入非空的 domains 数组");
          }
          cliArgs = ["capability", "domain", "add", ...args.domains];
          break;
        case "capability_privacy_get":
          cliArgs = ["capability", "privacy", "get"];
          break;
        case "capability_privacy_items":
          cliArgs = ["capability", "privacy", "items"];
          break;
        case "capability_privacy_add":
          if (!args.privacy_ids || !args.apply_desc) {
            throw new Error("capability_privacy_add 需要传入 privacy_ids 与 apply_desc");
          }
          cliArgs = ["capability", "privacy", "add", "--ids", args.privacy_ids, "--apply-desc", args.apply_desc];
          break;
        case "capability_cloud_status":
          cliArgs = ["capability", "cloud", "status"];
          break;
        case "capability_cloud_init":
          cliArgs = ["capability", "cloud", "init"];
          timeoutMs = 180_000;
          break;
        case "capability_db_status":
          cliArgs = ["capability", "db", "status"];
          break;
        case "capability_db_init":
          cliArgs = ["capability", "db", "init"];
          timeoutMs = 240_000;
          break;
        case "capability_db_preflight":
          cliArgs = ["capability", "db", "preflight", "--env", args.env || "BOTH"];
          timeoutMs = 120_000;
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
      if (typeof data?.qrImagePath === "string" && data.qrImagePath.trim()) {
        imageEntries.push({ label: "线上分享二维码", path: data.qrImagePath.trim() });
      }
      const attachedImages = await attachLocalImages(ctx, exec, imageEntries);

      const summary = res.ok
        ? `dy_card_publish(${args.action}) 执行成功${data?.status ? `（status=${data.status}）` : ""}。`
        : `dy_card_publish(${args.action}) 失败: ${res.error?.code || "ERROR"} - ${res.error?.message || "未知错误"}`;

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
