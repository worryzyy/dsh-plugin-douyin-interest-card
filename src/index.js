import { registerDouyinPrompt } from "./prompt-section.js";
import { registerDouyinSkills } from "./skills-bridge.js";
import { createAuthTool } from "./tools/auth.js";
import { createMediaTool } from "./tools/media.js";
import { createPreviewTool } from "./tools/preview.js";
import { createProjectTool } from "./tools/project.js";
import { createPublishTool } from "./tools/publish.js";
import { createSyncTool } from "./tools/sync.js";

/** Cordis plugin name for DeepSeek Harness (dsh). */
export const name = "douyin-interest-card";

/**
 * Only require `tools` as a hard Cordis service dependency; `skills`,
 * `systemPrompt`, `workingDirectory`, and `attachments` are consumed softly
 * via `ctx.inject` / `ctx.get` so the plugin boots cleanly across Desktop,
 * Web, and Headless profiles.
 */
export const inject = ["tools"];

const DEFAULT_CONFIG = {
  enabled: true,
  callerAgent: "deepseek-harness",
  injectPrompt: true,
  registerSkills: true,
};

/**
 * Register Douyin Interest Card typed tools, official skill provider, and
 * workspace-aware workflow prompt/context into DeepSeek Harness.
 */
export function apply(ctx, rawConfig = {}) {
  const config = { ...DEFAULT_CONFIG, ...(rawConfig || {}) };
  if (config.enabled === false) return;

  const tools = [
    createAuthTool(ctx, config),
    createProjectTool(ctx, config),
    createSyncTool(ctx, config),
    createMediaTool(ctx, config),
    createPreviewTool(ctx, config),
    createPublishTool(ctx, config),
  ];

  for (const tool of tools) {
    ctx.tools.register(tool);
  }

  if (config.registerSkills !== false) {
    registerDouyinSkills(ctx, config);
  }

  if (config.injectPrompt !== false) {
    registerDouyinPrompt(ctx, config);
  }
}

export default { name, inject, apply };
