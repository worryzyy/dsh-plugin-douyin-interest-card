# DeepSeek Harness 抖音兴趣卡插件 (`dsh-plugin-douyin-interest-card`)

**DeepSeek Harness（DSH）抖音兴趣卡 CLI 插件** —— 基于官方 `@open-dy/interest-card-cli`，在 DeepSeek Harness（Desktop / Web / Headless `0.2.1-rc.2+`）中一站式完成 **抖音兴趣卡 / 抖音个人页作品** 的创建、编辑、沙箱校验、真机扫码预览、浏览器截图验收、封面制作与送审发布。

> 关键词：DeepSeek Harness 插件 / DSH 插件 / 抖音兴趣卡 / 抖音个人页作品 / `@open-dy/interest-card-cli` / Cordis 插件 / DSH 自定义插件市场 Discover

## 核心能力

1. **一句话全自动生成并发布（`v0.2.0` Autopilot 模式）**
   - 内置 `douyin-card-autopilot` 技能与自动驾驶工作流：直接对 DeepSeek Harness 说 **「帮我做一个 XXX 兴趣卡并直接发布」** 或输入 `/douyin-card-autopilot XXX`，模型自动一路跑到提审，不再中途反复停下询问。
   - **`dy_card_project(action="bootstrap")` 一键建卡**：1 次调用自动串完版本检查/升级 → `create --blank` → `pull` → `rename` → 写入个人页作品 `cardType: "post"` 与卡面顶部标题 → 首次 `push`。
   - **`dy_card_publish(action="ship")` 一键验收提审**：1 次调用自动串完 `push` → `verify` → 三端浏览器截图与控制台检查 → 补全基础资料 → 封面自动管线（沙箱生图 Tier 2 / 预览截图兜底 Tier 3）→ `precheck` → `publish submit`。新卡首次发布直接返回抖音一键确认链接，二次改版全程纯终端直发过审。

2. **6 个强类型工具（`defineTool`）覆盖全生命周期**
   - `dy_card_auth`：版本检查/升级（`upgrade_check` / `upgrade`）、创作者中心登录（`login`，原样保留 `userMessage` 授权链接或二维码）、获取创作者中心项目链接（`open_url`）。
   - `dy_card_project`：项目列表（`list`）、新建空白卡（`create_blank`）、查询创建状态（`create_status`）、拉取（`pull`）、重命名（`rename`）、同步/运行时状态（`status`）、解决冲突（`resolve`）、沙箱服务（`dev_status` / `dev_restart`）、日志（`logs`）、沙箱依赖（`deps`）。
   - `dy_card_sync`：推送代码（`push`）、静态/完整校验（`verify`）、一键同步并校验（`push_and_verify`）。
   - `dy_card_media`：卡面背景取色与上传（`card_background`）、素材串行转存（`transfer_file`，内置 ≥1.3s 串行限流防 429）、个人页作品封面三级管线（`cover_inspect` / `cover_anchor` / `cover_outpaint_guide` / `cover_inspect_candidate` / `cover_save` / `cover_generate_sandbox` / `cover_fallback_screenshot`）。
   - `dy_card_preview`：真机预览二维码（`qr_preview`）与沙箱无头浏览器全套验收（`browser_open` / `browser_shot` / `browser_snap` / `browser_act` / `browser_read` / `browser_run` / `browser_close`）。
   - `dy_card_publish`：预检（`precheck`）、基础资料读写（`publish_config_get/set`）、发布检查与提交（`publish_check` / `publish_submit`）、线上分享码（`publish_share`）、审核进度与安全撤回（`review_status` / `review_withdraw`，强制 `confirm_user_approved: true`）、运营数据（`data_metrics`）及域名/隐私/云数据库/分享链接能力（`capability_*`）。

2. **自动适配 DSH `0.2.1-rc.2` 特性**
   - **自动注入统计标识**：在 `create`、`pull`、`push` 上自动附带 `--caller-agent=deepseek-harness`（并在可知时附带 `--caller-model`）及 `--json`。
   - **多模态图片与二维码直出**：在挂载 `attachments` 且当前路由模型支持图片输入时，自动把预览二维码、浏览器截图与封面审图网格 `_grid.png` 存为 DSH 图片附件块返回；在纯文本模型（如 `deepseek-flash`）下自动降级为纯文本 + 本地绝对路径，绝不报错。
   - **Skill 自动桥接（`ctx.skills`）**：注册 `douyin-interest-card` skill provider，自动发现全局 `~/.agents/skills/douyin-interest-card-cli/SKILL.md` 及当前工程 `.agents/skills/douyin-interest-card-*`（8 份官方规范）。
   - **动态工作区感知（`ctx.systemPrompt`）**：自动识别当前目录或子目录中的 `.dycard/project.json`，把项目 ID、名称、作品形态（`post`）与卡面标题注入当前上下文。
   - **严格 Schema 兼容**：自动为所有对象 Schema 显式补齐 `additionalProperties`，并动态定位宿主 `@deepseek-ai/dsh-tools`。

## 前置条件

1. 已安装 DeepSeek Harness（Desktop / Web / Headless `0.2.1-rc.2+`）。
2. 已全局安装官方 CLI：
   ```powershell
   npx -y @open-dy/interest-card-cli@beta install --json
   ```

## 安装方式

### 方式 1：通过 DSH「自定义插件市场（Discover）」一键安装

1. 打开 DeepSeek Harness 侧边栏 **Plugins → Experimental plugins → More**，开启 **Custom plugin markets**。
2. 切换到 **Discover** 页签，添加市场索引 URL：
   ```text
   https://raw.githubusercontent.com/worryzyy/dsh-plugin-douyin-interest-card/main/market-index.json
   ```
3. 搜索 `douyin` 或 `抖音兴趣卡`，点击安装并重启即可。

### 方式 2：通过 DSH Plugins 页面直接按 GitHub 或 npm 安装

- **GitHub 直装**：在 DSH **Plugins** 页面输入：
  ```text
  git+https://github.com/worryzyy/dsh-plugin-douyin-interest-card.git
  ```
- **npm 安装**（发布至 npm 后）：在 DSH **Plugins** 页面直接输入包名：
  ```text
  dsh-plugin-douyin-interest-card
  ```

### 方式 3：本地源码挂载（开发调试）

```powershell
# 预演改动（默认 --dry-run，不改写文件）
npm run install:dsh:dry

# 正式挂载（自动备份 cordis.patch.yml 并创建目录联接）
npm run install:dsh

# 卸载回滚
node scripts/install-to-dsh.mjs --uninstall --apply
```

## 本地验证

```powershell
npm test
npm run validate:market
```
