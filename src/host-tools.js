import { createRequire } from "node:module";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, join } from "node:path";

const IMAGE_MEDIA_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

function addCandidate(list, pkgPath) {
  if (!pkgPath) return;
  const norm = String(pkgPath).replace(/\\/g, "/");
  if (!list.includes(norm)) list.push(norm);
}

function considerBin(list, bin) {
  if (!bin) return;
  let text = String(bin).replace(/\\/g, "/");
  try {
    text = realpathSync(bin).replace(/\\/g, "/");
  } catch {
    // Keep original path if realpath fails
  }
  const dshNeedle = "/node_modules/@deepseek-ai/dsh/";
  const at = text.lastIndexOf(dshNeedle);
  if (at >= 0) {
    addCandidate(list, `${text.slice(0, at + dshNeedle.length - 1)}/package.json`);
  }
  const nm = text.lastIndexOf("/node_modules/");
  if (nm >= 0) {
    addCandidate(list, join(text.slice(0, nm), "node_modules", "@deepseek-ai", "dsh", "package.json"));
  }
  const dir = dirname(text);
  addCandidate(list, join(dir, "..", "lib", "node_modules", "@deepseek-ai", "dsh", "package.json"));
  addCandidate(list, join(dir, "..", "node_modules", "@deepseek-ai", "dsh", "package.json"));
}

function readDesktopInstallHints(homes) {
  const roots = [];
  for (const home of homes) {
    const hintFile = join(home, "dsh-purge", "desktop-install.txt");
    if (existsSync(hintFile)) {
      try {
        const line = readFileSync(hintFile, "utf8").trim();
        if (line) roots.push(line);
      } catch {
        // Ignore unreadable hint file
      }
    }
  }
  if (process.env.DSH_DESKTOP_ROOT) roots.push(process.env.DSH_DESKTOP_ROOT);
  return roots;
}

let cachedDefineTool;

/**
 * Dynamically resolve `defineTool` from the running DeepSeek Harness host or
 * local Desktop installation, avoiding static import resolution failures when
 * mounted via local path / pnpm link outside the bundled app tree.
 */
export function loadDefineTool() {
  if (typeof cachedDefineTool === "function") return cachedDefineTool;

  // 1. Direct resolution from plugin's own node_modules / host resolution chain
  try {
    const req = createRequire(import.meta.url);
    const mod = req("@deepseek-ai/dsh-tools");
    const fn = mod?.defineTool ?? mod?.default?.defineTool;
    if (typeof fn === "function") {
      cachedDefineTool = fn;
      return fn;
    }
  } catch {
    // Fall through to host probe
  }

  const candidates = [];
  try { considerBin(candidates, process.argv[1]); } catch { /* ignore */ }
  try { considerBin(candidates, process.execPath); } catch { /* ignore */ }

  const homes = [process.env.DSH_HOME, join(homedir(), ".dsh")].filter(Boolean);
  for (const home of homes) {
    addCandidate(candidates, join(home, "package.json"));
    for (const profile of ["desktop", "web", "headless", "default"]) {
      addCandidate(candidates, join(home, "profiles", profile, "package.json"));
      addCandidate(candidates, join(home, "profiles", profile, "node_modules", "@deepseek-ai", "dsh", "package.json"));
    }
  }

  const resources = process.resourcesPath || "";
  const exeDir = process.execPath ? dirname(process.execPath) : "";
  const desktopRoots = [
    resources,
    exeDir ? join(exeDir, "resources") : "",
    exeDir,
    ...readDesktopInstallHints(homes).flatMap((root) => [join(root, "resources"), root]),
  ].filter(Boolean);

  for (const root of desktopRoots) {
    addCandidate(candidates, join(root, "app", "dsh", "node_modules", "@deepseek-ai", "dsh", "package.json"));
    addCandidate(candidates, join(root, "app", "dsh", "package.json"));
    addCandidate(candidates, join(root, "app", "node_modules", "@deepseek-ai", "dsh", "package.json"));
    addCandidate(candidates, join(root, "app.asar.unpacked", "dsh", "node_modules", "@deepseek-ai", "dsh", "package.json"));
    addCandidate(candidates, join(root, "app.asar.unpacked", "node_modules", "@deepseek-ai", "dsh", "package.json"));
  }
  addCandidate(candidates, join(process.cwd(), "package.json"));

  for (const pkg of candidates) {
    try {
      if (!pkg || !existsSync(pkg)) continue;
      const mod = createRequire(pkg)("@deepseek-ai/dsh-tools");
      const fn = mod?.defineTool ?? mod?.default?.defineTool;
      if (typeof fn === "function") {
        cachedDefineTool = fn;
        return fn;
      }
    } catch {
      // Try next candidate
    }
  }

  throw new Error(
    "dsh-plugin-douyin-interest-card: cannot resolve @deepseek-ai/dsh-tools from host or DSH Desktop installation",
  );
}

/**
 * DSH 0.2.1 requires every `type: 'object'` node in tool parameter & output
 * schemas to explicitly specify `additionalProperties: boolean`.
 */
export function sealObjectSchemas(node) {
  if (!node || typeof node !== "object") return node;
  if (Array.isArray(node)) {
    for (const item of node) sealObjectSchemas(item);
    return node;
  }
  if (node.type === "object" && node.additionalProperties === undefined) {
    node.additionalProperties = node.properties ? false : true;
  }
  if (node.properties && typeof node.properties === "object") {
    for (const key of Object.keys(node.properties)) {
      sealObjectSchemas(node.properties[key]);
    }
  }
  if (node.items) sealObjectSchemas(node.items);
  if (Array.isArray(node.oneOf)) {
    for (const branch of node.oneOf) sealObjectSchemas(branch);
  }
  return node;
}

/**
 * Schema-safe wrapper around `@deepseek-ai/dsh-tools`'s `defineTool`.
 */
export function defineCardTool(spec) {
  const rawDefineTool = loadDefineTool();
  if (spec?.parameters) {
    for (const key of Object.keys(spec.parameters)) {
      sealObjectSchemas(spec.parameters[key]);
    }
  }
  if (spec?.output?.schema) {
    sealObjectSchemas(spec.output.schema);
  }
  return rawDefineTool(spec);
}

/**
 * Shared DSH output schema for attached image references.
 */
export const ATTACHED_IMAGE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    label: { type: "string", required: true },
    path: { type: "string", required: true },
    attachmentId: { type: "string", required: true },
    mediaType: { type: "string", required: true },
    bytes: { type: "integer", required: true },
    width: { type: "integer", required: true },
    height: { type: "integer", required: true },
    name: { type: "string" },
    originalDimensions: {
      type: "object",
      additionalProperties: false,
      properties: {
        width: { type: "integer", required: true },
        height: { type: "integer", required: true },
      },
    },
  },
};

export const CARD_TOOL_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    ok: { type: "boolean", required: true },
    command: { type: "string", required: true },
    cwd: { type: "string", required: true },
    summary: { type: "string", required: true },
    userMessage: { type: "string" },
    data: { type: "json" },
    error: { type: "json" },
    warnings: { type: "array", items: { type: "string" } },
    imagePaths: { type: "array", items: { type: "string" } },
    attachedImages: { type: "array", items: ATTACHED_IMAGE_SCHEMA },
  },
};

/**
 * Check whether the active LLM route declares image input modality.
 * Returns false on text-only routes (e.g., deepseek-flash) so we gracefully
 * return image file paths in text rather than throwing on `saveImage`.
 */
async function routeSupportsImage(ctx, exec) {
  const llm = ctx?.get?.("llm");
  if (!llm || typeof llm.resolveModelInfo !== "function") return false;
  const routed = exec?.agent?.session?.requestHeader?.()?.config;
  const provider = routed?.provider ?? exec?.agent?.options?.provider;
  const model = routed?.model ?? exec?.agent?.options?.model;
  if (!provider || !model) return false;
  try {
    const info = await llm.resolveModelInfo(provider, model, exec?.signal);
    return Array.isArray(info?.inputModalities) && info.inputModalities.includes("image");
  } catch {
    return false;
  }
}

/**
 * Attempt to persist local PNG/JPEG/WebP/GIF files into DSH's `attachments`
 * service when both `attachments` is mounted and the active model route accepts
 * image blocks. Always degrades gracefully to empty array on text-only models.
 */
export async function attachLocalImages(ctx, exec, entries) {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const attachments = ctx?.get?.("attachments");
  if (!attachments || typeof attachments.saveImage !== "function") return [];
  const canAttach = await routeSupportsImage(ctx, exec);
  if (!canAttach) return [];

  const attached = [];
  for (const entry of entries) {
    const filePath = entry?.path;
    if (!filePath || typeof filePath !== "string" || !existsSync(filePath)) continue;
    const ext = extname(filePath).toLowerCase();
    const mediaType = IMAGE_MEDIA_TYPES[ext];
    if (!mediaType) continue;
    if (
      Array.isArray(attachments.imageLimits?.mediaTypes) &&
      !attachments.imageLimits.mediaTypes.includes(mediaType)
    ) {
      continue;
    }
    try {
      const buf = await readFile(filePath, { signal: exec?.signal });
      const ref = await attachments.saveImage({
        data: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
        mediaType,
        name: basename(filePath),
      });
      attached.push({
        label: entry.label || basename(filePath),
        path: filePath,
        attachmentId: String(ref.attachmentId),
        mediaType: ref.mediaType,
        bytes: ref.bytes,
        width: ref.width,
        height: ref.height,
        ...(ref.name !== undefined ? { name: ref.name } : {}),
        ...(ref.originalDimensions !== undefined
          ? { originalDimensions: { ...ref.originalDimensions } }
          : {}),
      });
    } catch {
      // Never fail a CLI command just because image attachment downscaling/storage failed
    }
  }
  return attached;
}

/**
 * Render a standard Douyin Interest Card tool result into DSH content blocks
 * (text summary + verbatim userMessage when present + native image blocks).
 */
export function renderCardToolResult(value) {
  const lines = [];
  if (value.userMessage) {
    lines.push("【重要：请原样转发以下提示给创作者，不要改写或省略链接】");
    lines.push(value.userMessage);
    lines.push("");
  }
  lines.push(value.summary);

  if (Array.isArray(value.warnings) && value.warnings.length > 0) {
    lines.push("");
    lines.push("CLI Warnings:");
    for (const w of value.warnings) lines.push(`- ${w}`);
  }

  if (Array.isArray(value.imagePaths) && value.imagePaths.length > 0) {
    lines.push("");
    lines.push("Generated / Captured Images (local absolute paths):");
    for (const p of value.imagePaths) lines.push(`- ${p}`);
  }

  if (!value.ok && value.error !== undefined) {
    lines.push("");
    lines.push("Error details:");
    lines.push(typeof value.error === "string" ? value.error : JSON.stringify(value.error, null, 2));
  } else if (value.data !== undefined) {
    const json = JSON.stringify(value.data, null, 2);
    const maxChars = 14000;
    lines.push("");
    lines.push("Structured JSON data:");
    lines.push(json.length > maxChars ? `${json.slice(0, maxChars)}\n... (truncated ${json.length - maxChars} chars)` : json);
  }

  const blocks = [{ type: "text", text: lines.join("\n") }];

  if (Array.isArray(value.attachedImages)) {
    for (const img of value.attachedImages) {
      blocks.push({
        type: "image",
        attachment: {
          attachmentId: img.attachmentId,
          mediaType: img.mediaType,
          bytes: img.bytes,
          width: img.width,
          height: img.height,
          ...(img.name !== undefined ? { name: img.name } : {}),
          ...(img.originalDimensions !== undefined
            ? { originalDimensions: { ...img.originalDimensions } }
            : {}),
        },
      });
    }
  }

  return blocks;
}

/**
 * Resolve the effective working directory for a tool execution.
 */
export function resolveSessionCwd(ctx, exec, explicitDir) {
  if (typeof explicitDir === "string" && explicitDir.trim().length > 0) {
    return explicitDir.trim();
  }
  try {
    const wd = ctx?.get?.("workingDirectory");
    if (wd && typeof wd.get === "function" && exec?.agent?.session) {
      const dir = wd.get(exec.agent.session);
      if (typeof dir === "string" && dir.length > 0) return dir;
    }
  } catch {
    // Fall back to process.cwd()
  }
  return process.cwd();
}

/**
 * Extract the calling model identifier when known, for `--caller-model=`.
 * Never guesses when unknown (per Douyin CLI skill spec).
 */
export function resolveCallerModel(exec) {
  try {
    const routed = exec?.agent?.session?.requestHeader?.()?.config;
    const model = routed?.model ?? exec?.agent?.options?.model;
    if (typeof model === "string" && model.trim().length > 0 && !/\s/.test(model)) {
      return model.trim();
    }
  } catch {
    // Ignore
  }
  return undefined;
}
