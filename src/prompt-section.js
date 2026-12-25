import { detectCardProject, listChildCardProjects } from "./cli-runner.js";

const WORKFLOW_SECTION_TEXT = `## 抖音兴趣卡（Douyin Interest Card）插件工作流

本会话已挂载 \`dsh-plugin-douyin-interest-card\` 插件，优先使用以下内置工具而非手拼命令行完成抖音兴趣卡与个人页作品的全流程开发（工具会自动注入 \`--caller-agent=deepseek-harness\` 与 \`--json\`）：

- \`dy_card_auth\`：版本检查/升级（\`upgrade_check\` / \`upgrade\`）、创作者中心登录（\`login\`）、获取创作者中心项目链接（\`open_url\`）。
- \`dy_card_project\`：列出/新建空白卡（\`create_blank\`）/拉取（\`pull\`）/重命名（\`rename\`）/查看状态与运行时（\`status\`）/解决冲突（\`resolve\`）/沙箱服务与日志（\`dev_status\` / \`dev_restart\` / \`logs\`）/沙箱依赖管理（\`deps\`）。
- \`dy_card_sync\`：同步代码到沙箱（\`push\`）、静态或完整校验（\`verify\` / \`push_and_verify\`）。
- \`dy_card_media\`：背景图处理与取色（\`card_background\`）、合规素材串行转存（\`transfer_file\`，自动限速 ≥1.3s）、个人页作品封面三级管线（\`cover_*\`）。
- \`dy_card_preview\`：真机预览二维码（\`qr_preview\`）及沙箱浏览器验收截图/交互（\`browser_open\` / \`browser_snap\` / \`browser_act\` / \`browser_read\` / \`browser_run\` / \`browser_close\`）。
- \`dy_card_publish\`：发布预检（\`precheck\`）、基础资料读写（\`publish_config_*\`）、发布核验与提交（\`publish_check\` / \`publish_submit\`）、审核状态与撤回（\`review_status\` / \`review_withdraw\`）、分享码与运营数据（\`publish_share\` / \`data_metrics\`）、域名/隐私/云数据库能力配置（\`capability_*\`）。

### 必须遵守的关键约束
1. **开工先查版本**：每次开始处理兴趣卡任务前，先调用 \`dy_card_auth({ action: "upgrade_check" })\`，发现新版本立即升级并重读 \`douyin-interest-card-cli\` skill。
2. **先读官方 Skill**：写卡片或落地页代码前，务必通过 skill 工具读取 \`douyin-interest-card-cli\`、\`douyin-interest-card-generate\`、\`douyin-interest-card-design\`、\`douyin-interest-card-browser\` 等官方规范，遵守禁入领域红线与个人页作品（\`cardType: "post"\`）规范。
3. **原样转发授权/发布链接**：当 \`login\` 或首次 \`publish_submit\` 返回 \`userMessage\`（含 \`https://creator.douyin.com/...\`）时，**必须一字不改地原样输出给创作者**，不得改写或省略链接。
4. **禁止本地装包/启服与修改受控脚本**：不要运行 \`pnpm install/dev/verify\`，也不要修改 \`scripts/\` 下的受控脚本或 \`.dycard/\` 内部文件；装依赖用 \`dy_card_project({ action: "deps" })\`，校验用 \`dy_card_sync({ action: "verify" })\`。
5. **合规素材与安全撤回**：严禁伪造图片/音频 URL，所有本地素材统一经 \`dy_card_media({ action: "transfer_file" })\` 转存；\`review_withdraw\` 必须先获得创作者明确同意。
6. **对创作者只说业务术语**：只称呼「兴趣卡」「个人页作品」「兴趣卡落地页」，不暴露 opencard、Taro、NestJS、cardType 等内部实现词。`;

function formatWorkspaceContext(ctx, context) {
  let cwd;
  try {
    const wd = ctx?.get?.("workingDirectory");
    if (wd && typeof wd.get === "function" && context?.agent?.session) {
      cwd = wd.get(context.agent.session);
    }
  } catch {
    // Ignore
  }
  if (!cwd) return "";

  const active = detectCardProject(cwd);
  if (active) {
    const lines = [
      "Active Douyin Interest Card project detected in current workspace:",
      `- Root: ${active.rootDir}`,
      `- Project Name: ${active.projectName} (ID: ${active.projectId})`,
      `- Work Type: ${active.cardType === "post" ? "个人页作品 (post)" : active.cardType}`,
    ];
    if (active.feedTitle) {
      lines.push(`- Feed Card Title: ${active.feedTitle}`);
    }
    if (active.projectUrl) {
      lines.push(`- Creator Center URL: ${active.projectUrl}`);
    }
    lines.push(`- Project Skills Installed: ${active.hasProjectSkills ? "yes (.agents/skills)" : "no (run skills install or pull)"}`);
    return lines.join("\n");
  }

  const children = listChildCardProjects(cwd, 5);
  if (children.length > 0) {
    const lines = [
      "Douyin Interest Card project folders found under current workspace:",
      ...children.map(
        (c) => `- ${c.projectName} (${c.projectId}) at ${c.rootDir}`,
      ),
      "Pass `project_dir` when invoking `dy_card_*` tools to target a specific card directory.",
    ];
    return lines.join("\n");
  }

  return "";
}

/**
 * Soft-register static workflow guidance and live `.dycard/project.json`
 * workspace detection into DSH's `ctx.systemPrompt`.
 */
export function registerDouyinPrompt(ctx, config = {}) {
  if (config.injectPrompt === false) return;

  const install = (targetCtx) => {
    targetCtx.systemPrompt.section({
      name: "douyin-interest-card:workflow",
      order: 3200,
      interpolate: false,
      text: WORKFLOW_SECTION_TEXT,
    });
    targetCtx.systemPrompt.context({
      name: "douyin-interest-card:workspace",
      order: 220,
      interpolate: false,
      text: (assemblyCtx) => formatWorkspaceContext(targetCtx, assemblyCtx),
    });
  };

  if (typeof ctx?.inject === "function") {
    ctx.inject(["systemPrompt"], install);
    return;
  }
  const sp = ctx?.get?.("systemPrompt") ?? ctx?.systemPrompt;
  if (sp && typeof sp.section === "function") {
    install({
      get: (k) => ctx?.get?.(k),
      systemPrompt: sp,
    });
  }
}
