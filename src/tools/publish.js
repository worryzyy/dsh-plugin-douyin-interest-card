import { runInterestCardCli } from "../cli-runner.js";
import {
  attachLocalImages,
  CARD_TOOL_OUTPUT_SCHEMA,
  defineCardTool,
  renderCardToolResult,
  resolveCallerModel,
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

function collectArtifacts(res) {
  const images = [];
  const data = res?.data;
  if (typeof data?.qrImagePath === "string" && data.qrImagePath.trim()) {
    images.push({ label: "二维码", path: data.qrImagePath.trim() });
  }
  if (typeof data?.inspectImagePath === "string" && data.inspectImagePath.trim()) {
    images.push({ label: "封面审图网格", path: data.inspectImagePath.trim() });
  }
  if (Array.isArray(data?.artifacts)) {
    for (const art of data.artifacts) {
      if (typeof art?.path === "string" && art.path.trim()) {
        images.push({ label: art.name || art.kind || "截图", path: art.path.trim() });
      }
    }
  }
  return images;
}

export function createPublishTool(ctx, config = {}) {
  return defineCardTool({
    name: "dy_card_publish",
    description:
      "抖音兴趣卡发布、审核、运营数据与平台能力配置。支持一键交付提审（ship：自动串行完成 push → verify → 三端浏览器截图与控制台检查 → 补全基础资料 → 自动封面管线 → precheck → publish submit），以及单独执行 precheck / publish_config_get / publish_config_set / publish_check / publish_submit / publish_share / review_status / review_withdraw / data_metrics / capability_*。注意：review_withdraw 必须获得创作者明确同意后传 confirm_user_approved=true。",
    parameters: {
      action: {
        type: "string",
        required: true,
        enum: [
          "ship",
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
        description: "操作类型。写完卡片代码准备一键验收提审时直接用 action='ship'。",
      },
      project_dir: {
        type: "string",
        description: "可选：兴趣卡工程目录路径（默认使用当前会话工作目录）。",
      },
      message: {
        type: "string",
        description: "仅 action='ship' 可选：16字以内中文改动摘要（用于 push，默认「更新兴趣卡并提审」）。",
      },
      verify_full: {
        type: "boolean",
        description: "仅 action='ship' 可选：是否跑 verify --full（默认 false 跑静态校验）。",
      },
      auto_cover: {
        type: "boolean",
        description: "仅 action='ship' 可选：封面缺失且可编辑时是否自动执行沙箱生图/截图兜底并保存封面（默认 true）。",
      },
      cover_prompt: {
        type: "string",
        description: "仅 action='ship' 可选：沙箱自动生成封面时使用的中文画面描述词。",
      },
      button_text: {
        type: "string",
        description: "仅 action='ship' 可选：封面截图兜底时的 1-4 字底部按钮文案（如「立即挑战」）。",
      },
      skip_screenshots: {
        type: "boolean",
        description: "仅 action='ship' 可选：跳过浏览器三端截图（默认 false，建议保留）。",
      },
      dry_run: {
        type: "boolean",
        description: "仅 action='ship' 可选：为 true 时只跑到 precheck 预检通过，不执行最终 publish submit。",
      },
      name: {
        type: "string",
        description: "publish_config_set / ship 可选：兴趣卡名称（--name）。",
      },
      summary: {
        type: "string",
        description: "publish_config_set / ship 可选：兴趣卡简介（--summary）。",
      },
      icon: {
        type: "string",
        description: "publish_config_set / ship 可选：经 transfer_file 转存后的方形图标 URL（--icon）。",
      },
      search_alias: {
        type: "string",
        description: "publish_config_set / ship 可选：搜索别名（--search-alias）。",
      },
      search_tag: {
        type: "string",
        description: "publish_config_set / ship 可选：搜索标签（--search-tag）。",
      },
      skip_check: {
        type: "boolean",
        description: "publish_submit / ship 可选：已核对云端数据库迁移待核对项后跳过检查（--skip-check）。",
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
      title: args.action === "ship" ? "一键验收并提审发布兴趣卡" : `抖音兴趣卡发布 · ${args.action}`,
      kind: READ_ONLY_ACTIONS.has(args.action) ? "read" : "execute",
    }),
    async execute(args, exec) {
      const cwd = resolveSessionCwd(ctx, exec, args.project_dir);
      const callerModel = resolveCallerModel(exec);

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

      if (args.action === "ship") {
        return runShipPipeline(ctx, exec, args, cwd, {
          signal: exec?.signal,
          callerAgent: config.callerAgent || "deepseek-harness",
          callerModel,
          cliBin: config.cliBin,
        });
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

      const imageEntries = collectArtifacts(res);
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

async function runShipPipeline(ctx, exec, args, cwd, commonOpts) {
  const steps = [];
  const warnings = [];
  const imageEntries = [];

  const fail = async (stage, res) => {
    const attachedImages = await attachLocalImages(ctx, exec, imageEntries);
    return {
      ok: false,
      command: res.command || `ship:${stage}`,
      cwd,
      summary: `一键交付在阶段 [${stage}] 失败: ${res.error?.code || "ERROR"} - ${res.error?.message || "请按报错修复代码后重新调用 ship"}`,
      ...(typeof res.data?.userMessage === "string" ? { userMessage: res.data.userMessage } : {}),
      data: { failedStage: stage, steps, stageData: res.data },
      error: res.error,
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(imageEntries.length > 0 ? { imagePaths: imageEntries.map((e) => e.path) } : {}),
      ...(attachedImages.length > 0 ? { attachedImages } : {}),
    };
  };

  // 1. push
  const pushMsg = (args.message || "更新兴趣卡并提审").trim().slice(0, 16);
  const pushRes = await runInterestCardCli(["push", "--message", pushMsg], {
    ...commonOpts,
    cwd,
    timeoutMs: 180_000,
  });
  warnings.push(...pushRes.warnings);
  steps.push({ stage: "push", ok: pushRes.ok, committed: pushRes.data?.committed, feedTitleWarning: pushRes.data?.feedTitleWarning });
  if (!pushRes.ok) return fail("push", pushRes);

  // 2. verify
  const verifyArgs = ["verify"];
  if (args.verify_full) verifyArgs.push("--full");
  const verifyRes = await runInterestCardCli(verifyArgs, {
    ...commonOpts,
    cwd,
    timeoutMs: args.verify_full ? 300_000 : 180_000,
  });
  warnings.push(...verifyRes.warnings);
  steps.push({ stage: "verify", ok: verifyRes.ok, mode: args.verify_full ? "full" : "static" });
  if (!verifyRes.ok) return fail("verify", verifyRes);

  // 3. Three-view browser screenshots + console error check
  let consoleErrors = [];
  if (args.skip_screenshots !== true) {
    const snaps = [
      { label: "card", cmd: ["browser", "snap", "--name", "card"] },
      { label: "face", cmd: ["browser", "snap", "--area", "face", "--name", "face"] },
      { label: "landing", cmd: ["browser", "snap", "--page", "landing", "--full", "--name", "landing"] },
    ];
    for (const s of snaps) {
      const snapRes = await runInterestCardCli(s.cmd, { ...commonOpts, cwd, timeoutMs: 180_000 });
      warnings.push(...snapRes.warnings);
      const arts = collectArtifacts(snapRes);
      imageEntries.push(...arts);
      steps.push({ stage: `snap_${s.label}`, ok: snapRes.ok, artifacts: arts.map((a) => a.path) });
    }
    const consoleRes = await runInterestCardCli(["browser", "read", "console", "--level", "error"], {
      ...commonOpts,
      cwd,
      timeoutMs: 60_000,
    });
    warnings.push(...consoleRes.warnings);
    if (Array.isArray(consoleRes.data?.entries)) {
      consoleErrors = consoleRes.data.entries;
    } else if (Array.isArray(consoleRes.data?.errors)) {
      consoleErrors = consoleRes.data.errors;
    }
    steps.push({ stage: "browser_console", ok: consoleRes.ok, errorCount: consoleErrors.length });
  }

  // 4. Read & update publish config
  let cfgRes = await runInterestCardCli(["publish", "config"], { ...commonOpts, cwd, timeoutMs: 60_000 });
  warnings.push(...cfgRes.warnings);
  steps.push({
    stage: "publish_config_get",
    ok: cfgRes.ok,
    appName: cfgRes.data?.appName,
    coverEditable: cfgRes.data?.coverEditable,
    hasCover: Boolean(cfgRes.data?.coverUrl),
  });
  if (!cfgRes.ok) return fail("publish_config_get", cfgRes);

  const setArgs = ["publish", "config"];
  if (args.name) setArgs.push("--name", args.name);
  if (args.summary) setArgs.push("--summary", args.summary);
  if (args.icon) setArgs.push("--icon", args.icon);
  if (args.search_alias) setArgs.push("--search-alias", args.search_alias);
  if (args.search_tag) setArgs.push("--search-tag", args.search_tag);
  if (setArgs.length > 2) {
    const setRes = await runInterestCardCli(setArgs, { ...commonOpts, cwd, timeoutMs: 60_000 });
    warnings.push(...setRes.warnings);
    steps.push({ stage: "publish_config_set", ok: setRes.ok });
    if (!setRes.ok) return fail("publish_config_set", setRes);
    cfgRes = await runInterestCardCli(["publish", "config"], { ...commonOpts, cwd, timeoutMs: 60_000 });
    warnings.push(...cfgRes.warnings);
  }

  // 5. Auto-cover pipeline (Tier 2 sandbox MixGo -> Tier 3 fallback screenshot) when needed
  const needsCover = cfgRes.data?.coverEditable === true && !cfgRes.data?.coverUrl;
  if (needsCover && args.auto_cover !== false) {
    let coverSaved = false;
    const prompt =
      args.cover_prompt ||
      `抖音个人页作品9:16竖版海报封面，主题「${args.name || cfgRes.data?.appName || "趣味互动卡"}」，视觉主体居中突出、质感精致、底部留出清晰胶囊按钮区域，无乱码、无手机边框。`;

    // Tier 2: sandbox MixGo
    const genRes = await runInterestCardCli(["cover", "generate", "--sandbox", "--prompt", prompt], {
      ...commonOpts,
      cwd,
      timeoutMs: 240_000,
    });
    warnings.push(...genRes.warnings);
    imageEntries.push(...collectArtifacts(genRes));
    const remoteCandidate = genRes.data?.remoteCandidateJson || genRes.data?.candidatePath || genRes.data?.candidate;
    if (genRes.ok && remoteCandidate) {
      const saveRes = await runInterestCardCli(
        [
          "cover",
          "save",
          "--sandbox",
          "--candidate",
          String(remoteCandidate),
          "--review",
          "已通过沙箱封面管线生成并校验安全区与文字布局",
        ],
        { ...commonOpts, cwd, timeoutMs: 180_000 },
      );
      warnings.push(...saveRes.warnings);
      steps.push({ stage: "cover_tier2_sandbox", ok: saveRes.ok, coverUrl: saveRes.data?.coverUrl });
      if (saveRes.ok) coverSaved = true;
    } else {
      steps.push({ stage: "cover_tier2_sandbox", ok: false, reason: genRes.error?.code || "UNAVAILABLE" });
    }

    // Tier 3: fallback screenshot
    if (!coverSaved) {
      const fbArgs = ["cover", "fallback-screenshot"];
      if (args.button_text && args.button_text.trim().length <= 4) {
        fbArgs.push("--button-text", args.button_text.trim());
      }
      const fbRes = await runInterestCardCli(fbArgs, { ...commonOpts, cwd, timeoutMs: 180_000 });
      warnings.push(...fbRes.warnings);
      imageEntries.push(...collectArtifacts(fbRes));
      const remoteInput = fbRes.data?.remoteInputPath || fbRes.data?.inputPath || fbRes.data?.remoteImagePath;
      if (fbRes.ok && remoteInput) {
        const saveFb = await runInterestCardCli(
          [
            "cover",
            "save",
            "--sandbox",
            "--input",
            String(remoteInput),
            "--review",
            "已采用真实预览截图作为个人页作品封面",
            "--fallback-reason",
            "无本地生图工具且沙箱生图暂不可用",
          ],
          { ...commonOpts, cwd, timeoutMs: 180_000 },
        );
        warnings.push(...saveFb.warnings);
        steps.push({ stage: "cover_tier3_fallback", ok: saveFb.ok, coverUrl: saveFb.data?.coverUrl });
        if (!saveFb.ok) return fail("cover_save", saveFb);
      } else {
        return fail("cover_fallback_screenshot", fbRes);
      }
    }
  }

  // 6. precheck (auto-recover once if CARD_PRECHECK_DIRTY_SANDBOX)
  let preRes = await runInterestCardCli(["precheck"], { ...commonOpts, cwd, timeoutMs: 240_000 });
  warnings.push(...preRes.warnings);
  if (!preRes.ok && preRes.error?.code === "CARD_PRECHECK_DIRTY_SANDBOX") {
    const syncPush = await runInterestCardCli(["push", "--message", "落定沙箱提交"], {
      ...commonOpts,
      cwd,
      timeoutMs: 180_000,
    });
    warnings.push(...syncPush.warnings);
    steps.push({ stage: "precheck_dirty_recovery_push", ok: syncPush.ok });
    if (syncPush.ok) {
      preRes = await runInterestCardCli(["precheck"], { ...commonOpts, cwd, timeoutMs: 240_000 });
      warnings.push(...preRes.warnings);
    }
  }
  steps.push({ stage: "precheck", ok: preRes.ok, directEligible: preRes.data?.directEligible });
  if (!preRes.ok) return fail("precheck", preRes);

  // Fetch Creator Center URL for final delivery
  const openRes = await runInterestCardCli(["open", "--print-only"], { ...commonOpts, cwd, timeoutMs: 30_000 });
  const creatorUrl = openRes.ok ? openRes.data?.url : undefined;

  if (args.dry_run === true) {
    const attachedImages = await attachLocalImages(ctx, exec, imageEntries);
    return {
      ok: true,
      command: "ship (dry_run)",
      cwd,
      summary: `一键验收预检全部通过（dry_run=true，未送审）。创作者中心链接: ${creatorUrl || "(未知)"}`,
      data: { creatorUrl, consoleErrors, precheck: preRes.data, steps },
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(imageEntries.length > 0 ? { imagePaths: imageEntries.map((e) => e.path) } : {}),
      ...(attachedImages.length > 0 ? { attachedImages } : {}),
    };
  }

  // 7. publish submit
  const submitArgs = ["publish", "submit"];
  if (args.skip_check) submitArgs.push("--skip-check");
  const submitRes = await runInterestCardCli(submitArgs, { ...commonOpts, cwd, timeoutMs: 120_000 });
  warnings.push(...submitRes.warnings);
  steps.push({ stage: "publish_submit", ok: submitRes.ok, status: submitRes.data?.status });
  if (!submitRes.ok) return fail("publish_submit", submitRes);

  const userMessage =
    typeof submitRes.data?.userMessage === "string" && submitRes.data.userMessage.trim()
      ? submitRes.data.userMessage
      : undefined;
  const attachedImages = await attachLocalImages(ctx, exec, imageEntries);

  const statusText =
    submitRes.data?.status === "awaiting_confirmation"
      ? "全流程验收与预检已通过！因本卡为首次发布，请将下方 userMessage 中的抖音确认发布链接原样发给创作者点一次「确认发布」即完成送审。"
      : `全流程验收与发布送审已完成（status=${submitRes.data?.status || "submitted"}）！`;

  return {
    ok: true,
    command: "ship (push -> verify -> snap -> cover -> precheck -> publish submit)",
    cwd,
    summary: `${statusText}${creatorUrl ? ` 创作者中心链接: ${creatorUrl}` : ""}`,
    ...(userMessage ? { userMessage } : {}),
    data: {
      creatorUrl,
      consoleErrors,
      submit: submitRes.data,
      steps,
    },
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(imageEntries.length > 0 ? { imagePaths: imageEntries.map((e) => e.path) } : {}),
    ...(attachedImages.length > 0 ? { attachedImages } : {}),
  };
}
