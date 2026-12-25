import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { detectCardProject } from "./cli-runner.js";

const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PROVIDER_NAME = "douyin-interest-card";

// Ranks chosen to complement @deepseek-ai/dsh-skill-filesystem:
// project-dsh (100) < project-agents (200) < our project skills (240)
// < user-dsh (400) < our global entry skill (480) < user-agents (500)
const PROJECT_SKILL_RANK = 240;
const GLOBAL_SKILL_RANK = 480;

export const AUTOPILOT_SKILL = {
  name: "douyin-card-autopilot",
  description:
    "一句话全自动生成、校验、制作封面并提审发布抖音兴趣卡（个人页作品）。当用户说「帮我做一个 XXX 兴趣卡并发布」「一键生成发布」或输入 /douyin-card-autopilot 时使用。",
  whenToUse:
    "用户希望通过一句话端到端自动完成抖音兴趣卡的新建、代码编写、沙箱校验、截图验收、封面保存、预检与提审发布。",
  source: "douyin-plugin-builtin",
  invocation: {
    modelInvocable: true,
    userInvocable: true,
  },
  content: `# 抖音兴趣卡一句话全自动生成与发布 SOP（Autopilot）

当创作者用一句话要求「做一个 XXX 兴趣卡并发布」时，**不要中途停下来反问“要不要 push / 要不要做封面 / 要不要发布”**，严格按以下 5 步一气呵成执行到底：

## 第 1 步：合规红线秒判
- 先对照官方 \`douyin-interest-card-cli\` 的禁入领域清单（金融、公益募捐、医疗、号卡、K12 学科教育、陌生人社交/UGC 社区、封建迷信/东方玄学算命、博彩赌博、军事、时政新闻、法律、负面白事、站外引流与直接电商下单）。
- 命中禁入领域 → 立即按官方话术拒绝，**不调用任何建卡工具**。

## 第 2 步：一键建卡初始化（1 次工具调用）
- 调用 \`dy_card_project({ action: "bootstrap", name: "<1-20字贴题中文名>", card_type: "post" })\`。
- 这一步会自动完成：版本检查/升级 → \`create --blank\` → \`pull\` → \`rename\` → 写入 \`"cardType": "post"\` 与 \`feed/feed-card.json\` 顶部标题 → 首次 \`push\`。
- 若返回 \`CARD_AUTH_EXPIRED\`，立刻调用 \`dy_card_auth({ action: "login" })\` 并把 \`userMessage\` **一字不改**原样发给创作者等待授权。
- 若返回 \`CARD_CREATE_NOT_ALLOWED\`（账号项目数达上限），把原因和已有项目列表告诉创作者并停止。

## 第 3 步：读官方规范并一次写好完整卡片 + 落地页
- 在 \`bootstrap\` 返回的 \`projectDir\` 中读取工程内的 \`.agents/skills/douyin-interest-card-generate/SKILL.md\` 与 \`douyin-interest-card-design/SKILL.md\`。
- 写好 \`DESIGN.md\`（含「## 视觉方向」）、兴趣卡主交互（\`opencard/src/\`）与完整落地页（\`src/\`）。
- **免外部生图卡点策略**：若当前环境没有本地生图工具，优先使用高质感 **Canvas 2D / 精致渐变与矢量绘制** 打造高光主视觉与交互反馈；背景音乐直接从随包 \`bgm-catalog.json\` 中挑选贴题合规地址写入 \`feed/feed-card.json\` 的 \`BgMusicUrl\`，并显式写入 \`BgmConfig\`（\`auto_play: true, landing_behavior: "pause", bgm_ducking_volume: 0.2\`）。**严禁伪造外部 URL**。

## 第 4 步：一键验收、做封面、预检并提审（1 次工具调用）
- 调用：
  \`\`\`json
  {
    "action": "ship",
    "project_dir": "<bootstrap 返回的 projectDir>",
    "message": "<16字以内中文改动摘要>",
    "name": "<兴趣卡名称>",
    "summary": "<吸引人的中文简介>",
    "search_alias": "<搜索别名>",
    "search_tag": "<搜索标签>",
    "auto_cover": true,
    "cover_prompt": "<9:16 竖版封面画面中文描述>",
    "button_text": "<1-4字底部按钮文案>"
  }
  \`\`\`
- \`ship\` 会自动串行执行：\`push\` → \`verify\` → 三端浏览器截图（整卡/卡面/落地页）+ 控制台报错检查 → 补全基础资料 → 封面自动管线（Tier 2 沙箱生图，不可用时自动降级 Tier 3 真实预览截图并保存）→ \`precheck\` → \`publish submit\`。
- **自动修复闭环**：若 \`ship\` 在 \`verify\`、\`browser_console\` 或 \`precheck\` 失败，直接按报错修复本地业务代码后重新调用 \`ship\`（最多自动修复 3 轮）。

## 第 5 步：交付给创作者
- **若为新卡首次发布**（\`status: "awaiting_confirmation"\`）：必须把 \`userMessage\` 中的完整 \`https://creator.douyin.com/...\` 一键确认发布链接**一字不改原样输出**给创作者（抖音平台要求首次发布点一次确认），并附上创作者中心项目链接与三张验收截图路径。
- **若为二次改版发布**：直接告知已成功送审，并附上创作者中心链接。
- 全程只对创作者说「兴趣卡」「个人页作品」「兴趣卡落地页」，不暴露 opencard/Taro/cardType 等内部词。`,
};

/**
 * Minimal, dependency-free YAML frontmatter parser for SKILL.md files.
 */
export function parseSkillFrontmatter(raw) {
  const text = String(raw || "").replace(/^\uFEFF/, "");
  if (!text.startsWith("---")) {
    return { meta: {}, body: text };
  }
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return { meta: {}, body: text };
  }
  const head = match[1];
  const body = text.slice(match[0].length);
  const meta = {};
  const lines = head.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    let val = kv[2].trim();

    if (val === "|" || val === ">" || val === "|-" || val === ">-") {
      const blockLines = [];
      let baseIndent = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        const nextLine = lines[j];
        if (nextLine.trim() === "") {
          blockLines.push("");
          i = j;
          continue;
        }
        const indent = nextLine.match(/^(\s*)/)[1].length;
        if (indent === 0) break;
        if (baseIndent < 0) baseIndent = indent;
        blockLines.push(nextLine.slice(Math.min(indent, baseIndent)));
        i = j;
      }
      val = (val.startsWith(">") ? blockLines.join(" ") : blockLines.join("\n")).trim();
    } else if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    meta[key] = val;
  }

  return { meta, body };
}

async function readSkillCandidate(skillDir, source, rank, signal) {
  const skillFile = join(skillDir, "SKILL.md");
  if (!existsSync(skillFile)) return undefined;
  try {
    const raw = await readFile(skillFile, { encoding: "utf8", signal });
    const { meta } = parseSkillFrontmatter(raw);
    const name = String(meta.name || basename(skillDir)).trim();
    if (!SKILL_NAME_RE.test(name)) return undefined;
    const description = String(meta.description || "").trim();
    if (!description) return undefined;
    const whenToUse = typeof meta.whenToUse === "string" && meta.whenToUse.trim()
      ? meta.whenToUse.trim()
      : undefined;

    return {
      name,
      description,
      ...(whenToUse !== undefined ? { whenToUse } : {}),
      invocation: {
        modelInvocable: true,
        userInvocable: true,
      },
      source,
      provider: PROVIDER_NAME,
      resourceBase: {
        kind: "directory",
        path: skillDir,
      },
      rank,
      path: skillFile,
      locator: {
        path: skillFile,
        directory: skillDir,
        source,
      },
    };
  } catch {
    return undefined;
  }
}

async function scanSkillDir(rootDir, source, rank, filterPrefix, signal) {
  if (!rootDir || !existsSync(rootDir)) return [];
  const results = [];
  let entries;
  try {
    entries = await readdir(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (filterPrefix && !entry.name.startsWith(filterPrefix)) continue;
    const candidate = await readSkillCandidate(join(rootDir, entry.name), source, rank, signal);
    if (candidate) results.push(candidate);
  }
  return results;
}

/**
 * Create the Douyin Interest Card skill provider for DSH's `ctx.skills`.
 */
export function createDouyinSkillProvider(config = {}) {
  const extraGlobalDirs = [
    config.globalSkillsDir,
    join(homedir(), ".agents", "skills"),
    join(homedir(), ".claude", "skills"),
  ]
    .filter(Boolean)
    .map((d) => resolve(d));

  return {
    name: PROVIDER_NAME,

    async list(options = {}) {
      const signal = options.signal;
      const candidates = [];
      const seenNames = new Set();

      // 1. Project-level Douyin Interest Card skills (when inside a card project)
      const cwd = options.cwd ? resolve(options.cwd) : undefined;
      if (cwd) {
        const cardProject = detectCardProject(cwd);
        const searchRoots = cardProject
          ? [
              join(cardProject.rootDir, ".agents", "skills"),
              join(cardProject.rootDir, ".claude", "skills"),
            ]
          : [
              join(cwd, ".agents", "skills"),
              join(cwd, ".claude", "skills"),
            ];

        for (const dir of searchRoots) {
          const found = await scanSkillDir(dir, "douyin-project", PROJECT_SKILL_RANK, "douyin-interest-card", signal);
          for (const item of found) {
            if (!seenNames.has(item.name)) {
              seenNames.add(item.name);
              candidates.push(item);
            }
          }
        }
      }

      // 2. Global Douyin Interest Card CLI entry skill
      for (const dir of extraGlobalDirs) {
        const found = await scanSkillDir(dir, "douyin-global", GLOBAL_SKILL_RANK, "douyin-interest-card", signal);
        for (const item of found) {
          if (!seenNames.has(item.name)) {
            seenNames.add(item.name);
            candidates.push(item);
          }
        }
      }

      return candidates;
    },

    async get(candidate, options = {}) {
      const locator = candidate?.locator;
      if (!locator?.path || !existsSync(locator.path)) return undefined;
      const raw = await readFile(locator.path, { encoding: "utf8", signal: options.signal });
      const { meta, body } = parseSkillFrontmatter(raw);
      const name = String(meta.name || candidate.name).trim();
      const description = String(meta.description || candidate.description).trim();
      if (!SKILL_NAME_RE.test(name) || !description) return undefined;

      return {
        name,
        description,
        ...(typeof meta.whenToUse === "string" && meta.whenToUse.trim()
          ? { whenToUse: meta.whenToUse.trim() }
          : {}),
        invocation: candidate.invocation ?? {
          modelInvocable: true,
          userInvocable: true,
        },
        source: candidate.source,
        provider: PROVIDER_NAME,
        resourceBase: {
          kind: "directory",
          path: locator.directory,
        },
        path: locator.path,
        content: body.trimStart(),
      };
    },
  };
}

/**
 * Soft-register both the filesystem skill provider (for official CLI & project
 * skills) and the built-in `douyin-card-autopilot` one-shot workflow skill.
 */
export function registerDouyinSkills(ctx, config = {}) {
  const register = (skillsService) => {
    if (typeof skillsService.registerProvider === "function") {
      const provider = createDouyinSkillProvider(config);
      skillsService.registerProvider(() => provider);
    }
    if (typeof skillsService.register === "function") {
      skillsService.register(AUTOPILOT_SKILL);
    }
  };

  if (typeof ctx?.inject === "function") {
    ctx.inject(["skills"], (scopedCtx) => register(scopedCtx.skills));
    return;
  }
  const skills = ctx?.get?.("skills") ?? ctx?.skills;
  if (skills) register(skills);
}
