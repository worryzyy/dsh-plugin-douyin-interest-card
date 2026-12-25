#!/usr/bin/env node
/**
 * Safe installer/uninstaller for mounting `dsh-plugin-douyin-interest-card`
 * into a local DeepSeek Harness profile (default: ~/.dsh/profiles/desktop).
 *
 * Defaults to --dry-run (prints exact changes without modifying anything).
 * Pass --apply to create timestamped backups and link + patch cordis.patch.yml.
 * Pass --uninstall --apply to cleanly remove the link and patch block.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(__dirname, "..");
const PLUGIN_NAME = "dsh-plugin-douyin-interest-card";
const MARKER_START = "# >>> dsh-plugin-douyin-interest-card >>>";
const MARKER_END = "# <<< dsh-plugin-douyin-interest-card <<<";

const PATCH_SNIPPET = `${MARKER_START}
- insert:
    - id: douyin-interest-card
      name: ${PLUGIN_NAME}
      config:
        enabled: true
        callerAgent: deepseek-harness
        injectPrompt: true
        registerSkills: true
${MARKER_END}`;

function parseArgs(argv) {
  const opts = {
    apply: false,
    uninstall: false,
    profile: "desktop",
    dshHome: process.env.DSH_HOME || join(homedir(), ".dsh"),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--apply") opts.apply = true;
    else if (a === "--dry-run") opts.apply = false;
    else if (a === "--uninstall") opts.uninstall = true;
    else if (a === "--profile" && argv[i + 1]) opts.profile = argv[++i];
    else if (a === "--dsh-home" && argv[i + 1]) opts.dshHome = argv[++i];
  }
  return opts;
}

function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function removeManagedBlock(content) {
  const escapedStart = MARKER_START.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedEnd = MARKER_END.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`\\r?\\n?${escapedStart}[\\s\\S]*?${escapedEnd}\\r?\\n?`, "g");
  return content.replace(re, "\n").trimEnd() + "\n";
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const profileDir = join(opts.dshHome, "profiles", opts.profile);
  const patchPath = join(profileDir, "cordis.patch.yml");
  const nodeModulesDir = join(profileDir, "node_modules");
  const linkPath = join(nodeModulesDir, PLUGIN_NAME);

  console.log(`Plugin root : ${PLUGIN_ROOT}`);
  console.log(`DSH profile : ${profileDir}`);
  console.log(`Mode        : ${opts.uninstall ? "uninstall" : "install"} (${opts.apply ? "APPLY" : "DRY-RUN"})`);

  if (!existsSync(profileDir)) {
    console.error(`Error: profile directory does not exist: ${profileDir}`);
    process.exit(1);
  }

  const currentPatch = existsSync(patchPath) ? readFileSync(patchPath, "utf8") : "";

  if (opts.uninstall) {
    const nextPatch = removeManagedBlock(currentPatch);
    if (!opts.apply) {
      console.log(`\n[dry-run] Would remove link: ${linkPath}`);
      console.log(`[dry-run] Would strip managed block from: ${patchPath}`);
      return;
    }
    if (existsSync(patchPath)) {
      const bak = `${patchPath}.bak-${timestamp()}`;
      copyFileSync(patchPath, bak);
      console.log(`Backup saved: ${bak}`);
      writeFileSync(patchPath, nextPatch, "utf8");
      console.log(`Updated     : ${patchPath}`);
    }
    if (existsSync(linkPath)) {
      rmSync(linkPath, { recursive: true, force: true });
      console.log(`Removed     : ${linkPath}`);
    }
    console.log("Uninstall complete. Restart DeepSeek Harness to apply.");
    return;
  }

  const alreadyInserted =
    currentPatch.includes(MARKER_START) ||
    currentPatch.includes(`name: ${PLUGIN_NAME}`) ||
    currentPatch.includes(`name: "${PLUGIN_NAME}"`) ||
    currentPatch.includes(`name: '${PLUGIN_NAME}'`);

  const nextPatch = alreadyInserted
    ? currentPatch
    : `${currentPatch.trimEnd()}\n\n${PATCH_SNIPPET}\n`;

  if (!opts.apply) {
    console.log(`\n[dry-run] Would link: ${linkPath} -> ${PLUGIN_ROOT}`);
    console.log(
      alreadyInserted
        ? `[dry-run] ${patchPath} already contains ${PLUGIN_NAME}; no patch edit needed.`
        : `[dry-run] Would back up and append to ${patchPath}:\n\n${PATCH_SNIPPET}\n`,
    );
    console.log("Run with --apply to perform these changes.");
    return;
  }

  mkdirSync(nodeModulesDir, { recursive: true });
  if (existsSync(linkPath)) {
    const stat = lstatSync(linkPath);
    if (stat.isSymbolicLink()) {
      rmSync(linkPath, { force: true });
    } else {
      rmSync(linkPath, { recursive: true, force: true });
    }
  }
  symlinkSync(PLUGIN_ROOT, linkPath, process.platform === "win32" ? "junction" : "dir");
  console.log(`Linked      : ${linkPath} -> ${PLUGIN_ROOT}`);

  if (!alreadyInserted) {
    if (existsSync(patchPath)) {
      const bak = `${patchPath}.bak-${timestamp()}`;
      copyFileSync(patchPath, bak);
      console.log(`Backup saved: ${bak}`);
    }
    writeFileSync(patchPath, nextPatch, "utf8");
    console.log(`Updated     : ${patchPath}`);
  } else {
    console.log(`Skipped     : ${patchPath} already references ${PLUGIN_NAME}`);
  }

  console.log("\nDone! Restart DeepSeek Harness Desktop to load the plugin.");
}

main();
