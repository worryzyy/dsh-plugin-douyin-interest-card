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
 * Discovers:
 *   1. Global entry skill (`~/.agents/skills/douyin-interest-card-cli/SKILL.md`
 *      or configured `globalSkillsDir`)
 *   2. Project-level skills (`<cardRoot>/.agents/skills/douyin-interest-card-*`
 *      and `.claude/skills/douyin-interest-card-*` fallback) whenever `cwd` is
 *      inside a pulled `.dycard/project.json` project.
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
 * Soft-register the Douyin Interest Card skill provider whenever `ctx.skills` is mounted.
 */
export function registerDouyinSkills(ctx, config = {}) {
  if (typeof ctx?.inject === "function") {
    ctx.inject(["skills"], (scopedCtx) => {
      const provider = createDouyinSkillProvider(config);
      scopedCtx.skills.registerProvider(() => provider);
    });
    return;
  }
  const skills = ctx?.get?.("skills") ?? ctx?.skills;
  if (skills && typeof skills.registerProvider === "function") {
    const provider = createDouyinSkillProvider(config);
    skills.registerProvider(() => provider);
  }
}
