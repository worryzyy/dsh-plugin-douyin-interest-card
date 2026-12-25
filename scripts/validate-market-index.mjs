#!/usr/bin/env node
/**
 * Validate `market-index.json` against DeepSeek Harness's official
 * `@deepseek-ai/dsh-plugin-market-index` format-1 parser.
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const INDEX_PATH = join(ROOT, "market-index.json");
const INDEX_URL =
  process.argv[2] ||
  "https://raw.githubusercontent.com/worryzyy/dsh-plugin-douyin-interest-card/main/market-index.json";

function loadMarketIndexValidator() {
  const candidates = [];
  const dshHome = process.env.DSH_HOME || join(homedir(), ".dsh");
  const hint = join(dshHome, "dsh-purge", "desktop-install.txt");
  if (existsSync(hint)) {
    const desktopRoot = readFileSync(hint, "utf8").trim();
    if (desktopRoot) {
      candidates.push(join(desktopRoot, "resources", "app", "dsh", "package.json"));
    }
  }
  candidates.push(
    join("E:", "application", "deepseek-dsh", "resources", "app", "dsh", "package.json"),
  );

  for (const pkg of candidates) {
    if (!existsSync(pkg)) continue;
    try {
      const mod = createRequire(pkg)("@deepseek-ai/dsh-plugin-market-index");
      if (typeof mod?.parseMarketIndex === "function") return mod;
    } catch {
      // try next
    }
  }
  throw new Error("Could not locate @deepseek-ai/dsh-plugin-market-index from local DSH installation");
}

const raw = JSON.parse(readFileSync(INDEX_PATH, "utf8"));
const { parseMarketIndex, marketInstallTarget } = loadMarketIndexValidator();
const parsed = parseMarketIndex(raw, INDEX_URL);

console.log(`Validated market-index.json (format ${parsed.format}): ${parsed.plugins.length} plugin(s)`);
for (const p of parsed.plugins) {
  for (const v of p.versions) {
    const target = marketInstallTarget(p.name, v);
    console.log(`  - ${p.name}@${v.version} -> ${JSON.stringify(target)}`);
  }
}
