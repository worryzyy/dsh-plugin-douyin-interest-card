import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  detectCardProject,
  enqueueTransferSlot,
  extractCliWarnings,
  parseCliJson,
  resolveCliBinary,
} from "../src/cli-runner.js";
import { apply, inject, name } from "../src/index.js";
import { loadDefineTool } from "../src/host-tools.js";
import { AUTOPILOT_SKILL, createDouyinSkillProvider, parseSkillFrontmatter } from "../src/skills-bridge.js";
import { makeProjectFolderSlug, splitFeedTitle } from "../src/tools/project.js";

const SAMPLE_CARD_DIR = resolve(
  "e:/WL_Project/赛事合集/2026/抖音兴趣卡/xiangqi-endgame-card",
);

function createMockContext(cwd = SAMPLE_CARD_DIR) {
  const registeredTools = new Map();
  const registeredSkillProviders = [];
  const registeredRuntimeSkills = [];
  const promptSections = [];
  const promptContexts = [];

  const services = {
    workingDirectory: {
      get: () => cwd,
    },
    skills: {
      registerProvider: (factory) => {
        const controller = new AbortController();
        const provider = factory({ signal: controller.signal, invalidate: () => {} });
        registeredSkillProviders.push(provider);
        return () => controller.abort();
      },
      register: (skill) => {
        registeredRuntimeSkills.push(skill);
        return () => {};
      },
    },
    systemPrompt: {
      section: (s) => {
        promptSections.push(s);
        return () => {};
      },
      context: (c) => {
        promptContexts.push(c);
        return () => {};
      },
    },
    tools: {
      register: (tool) => {
        registeredTools.set(tool.name, tool);
        return () => registeredTools.delete(tool.name);
      },
    },
  };

  const ctx = {
    tools: services.tools,
    skills: services.skills,
    systemPrompt: services.systemPrompt,
    get: (key) => services[key],
    inject: (deps, cb) => {
      if (deps.every((d) => services[d] !== undefined)) {
        cb(ctx);
      }
    },
  };

  return {
    ctx,
    registeredTools,
    registeredSkillProviders,
    registeredRuntimeSkills,
    promptSections,
    promptContexts,
  };
}

test("resolves real @deepseek-ai/dsh-tools defineTool from local DSH Desktop", () => {
  const defineTool = loadDefineTool();
  assert.equal(typeof defineTool, "function");
});

test("plugin exports valid Cordis metadata and registers all 6 tools, skills, and prompt", () => {
  assert.equal(name, "douyin-interest-card");
  assert.deepEqual(inject, ["tools"]);

  const mock = createMockContext();
  apply(mock.ctx, { enabled: true });

  const expectedTools = [
    "dy_card_auth",
    "dy_card_project",
    "dy_card_sync",
    "dy_card_media",
    "dy_card_preview",
    "dy_card_publish",
  ];
  assert.deepEqual([...mock.registeredTools.keys()], expectedTools);

  for (const toolName of expectedTools) {
    const tool = mock.registeredTools.get(toolName);
    assert.equal(typeof tool.execute, "function");
    assert.equal(typeof tool.output.render, "function");
    assert.equal(tool.parameters.type, "object");
  }

  assert.equal(mock.registeredSkillProviders.length, 1);
  assert.equal(mock.registeredSkillProviders[0].name, "douyin-interest-card");
  assert.equal(mock.registeredRuntimeSkills.length, 1);
  assert.equal(mock.registeredRuntimeSkills[0].name, AUTOPILOT_SKILL.name);
  assert.equal(mock.registeredRuntimeSkills[0].invocation.userInvocable, true);
  assert.equal(mock.promptSections.length, 1);
  assert.equal(mock.promptSections[0].interpolate, false);
  assert.match(mock.promptSections[0].text, /Autopilot/);
  assert.equal(mock.promptContexts.length, 1);

  const projectTool = mock.registeredTools.get("dy_card_project");
  assert.ok(projectTool.parameters.properties.action.enum.includes("bootstrap"));
  const publishTool = mock.registeredTools.get("dy_card_publish");
  assert.ok(publishTool.parameters.properties.action.enum.includes("ship"));

  if (existsSync(SAMPLE_CARD_DIR)) {
    const ctxText = mock.promptContexts[0].text({ agent: { session: { id: "s1" } } });
    assert.match(ctxText, /Active Douyin Interest Card project detected/);
    assert.match(ctxText, /card_7723163488029477641_ext/);
  }
});

test("skills provider discovers global and project Douyin Interest Card skills", async () => {
  const provider = createDouyinSkillProvider();
  const cwd = existsSync(SAMPLE_CARD_DIR) ? SAMPLE_CARD_DIR : process.cwd();
  const candidates = await provider.list({ cwd });

  const names = candidates.map((c) => c.name);
  assert.ok(names.includes("douyin-interest-card-cli"), `Expected douyin-interest-card-cli in [${names.join(", ")}]`);

  const entry = candidates.find((c) => c.name === "douyin-interest-card-cli");
  assert.equal(entry.provider, "douyin-interest-card");
  assert.equal(entry.invocation.modelInvocable, true);

  const loaded = await provider.get(entry, {});
  assert.ok(loaded);
  assert.equal(loaded.name, "douyin-interest-card-cli");
  assert.ok(loaded.content.length > 500);
  assert.equal(loaded.resourceBase.kind, "directory");

  if (existsSync(join(SAMPLE_CARD_DIR, ".agents", "skills"))) {
    assert.ok(names.includes("douyin-interest-card-generate"));
    assert.ok(names.includes("douyin-interest-card-design"));
    assert.ok(names.includes("douyin-interest-card-browser"));
  }
});

test("review_withdraw enforces explicit confirm_user_approved safety gate", async () => {
  const mock = createMockContext();
  apply(mock.ctx);
  const publishTool = mock.registeredTools.get("dy_card_publish");

  const blocked = await publishTool.execute(
    { action: "review_withdraw" },
    { agent: { session: { id: "s1" } } },
  );
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error.code, "WITHDRAW_REQUIRES_USER_APPROVAL");

  const rendered = publishTool.output.render({ action: "review_withdraw" }, blocked);
  assert.equal(rendered[0].type, "text");
  assert.match(rendered[0].text, /安全拦截/);
});

test("transfer-file queue enforces >= 1.25s serial spacing", async () => {
  const timestamps = [];
  await Promise.all([
    enqueueTransferSlot(undefined, async () => {
      timestamps.push(Date.now());
      return "first";
    }),
    enqueueTransferSlot(undefined, async () => {
      timestamps.push(Date.now());
      return "second";
    }),
  ]);
  assert.equal(timestamps.length, 2);
  const delta = timestamps[1] - timestamps[0];
  assert.ok(delta >= 1250, `Expected >= 1250ms spacing, got ${delta}ms`);
});

test("CLI parser, warning extractor, binary resolver, and frontmatter parser work", () => {
  const parsed = parseCliJson("warning line\n{\"ok\":true,\"data\":{\"version\":\"0.1.23\"}}\n");
  assert.deepEqual(parsed, { ok: true, data: { version: "0.1.23" } });

  const warnings = extractCliWarnings("[interest-card-cli] global skills refreshed from 0.1.22 to 0.1.23");
  assert.equal(warnings.length, 1);

  const fm = parseSkillFrontmatter("---\nname: test-skill\ndescription: Hello\n---\n# Body\n");
  assert.equal(fm.meta.name, "test-skill");
  assert.equal(fm.meta.description, "Hello");
  assert.match(fm.body, /# Body/);

  const bin = resolveCliBinary();
  assert.ok(bin.command);

  if (existsSync(SAMPLE_CARD_DIR)) {
    const info = detectCardProject(SAMPLE_CARD_DIR);
    assert.ok(info);
    assert.equal(info.cardType, "post");
  }
});

test("bootstrap helpers split feed titles and sanitize folder slugs", () => {
  const t1 = splitFeedTitle("冬日敲冰寻宝");
  assert.equal(t1.prefix.length >= 2 && t1.prefix.length <= 4, true);
  assert.equal(t1.suffix.length >= 2 && t1.suffix.length <= 6, true);
  assert.equal(t1.prefix + t1.suffix, "冬日敲冰寻宝");

  const t2 = splitFeedTitle("象棋", "挑战", "残局大师");
  assert.deepEqual(t2, { prefix: "挑战", suffix: "残局大师" });

  const slug = makeProjectFolderSlug("Dopamine Squishy!", "card_7723163488029477641_ext");
  assert.match(slug, /^dycard-dopamine-squishy-[a-z0-9]+$/i);
});

test("live read-only smoke test: dy_card_auth(upgrade_check) executes real interest-card-cli", async () => {
  const mock = createMockContext();
  apply(mock.ctx);
  const authTool = mock.registeredTools.get("dy_card_auth");

  const res = await authTool.execute(
    { action: "upgrade_check" },
    { agent: { session: { id: "s1" } } },
  );
  assert.equal(typeof res.ok, "boolean");
  assert.match(res.command, /interest-card-cli upgrade --check --json/);

  const blocks = authTool.output.render({ action: "upgrade_check" }, res);
  assert.ok(blocks.length >= 1);
  assert.equal(blocks[0].type, "text");
});
