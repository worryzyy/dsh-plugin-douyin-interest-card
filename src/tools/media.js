import { runInterestCardCli } from "../cli-runner.js";
import {
  attachLocalImages,
  CARD_TOOL_OUTPUT_SCHEMA,
  defineCardTool,
  renderCardToolResult,
  resolveSessionCwd,
} from "../host-tools.js";

function collectCoverImages(data) {
  const images = [];
  const pushIf = (label, path) => {
    if (typeof path === "string" && path.trim()) {
      images.push({ label, path: path.trim() });
    }
  };
  pushIf("布局锚定参考图", data?.recommendedReferencePath);
  pushIf("9:16 扩画引导图", data?.outpaintGuidePath);
  pushIf("封面审图辅助网格 (_grid.png)", data?.inspectImagePath);
  pushIf("预览截图封面", data?.localImagePath || data?.screenshotPath);
  return images;
}

export function createMediaTool(ctx, config = {}) {
  return defineCardTool({
    name: "dy_card_media",
    description:
      "抖音兴趣卡素材与个人页作品封面管线：卡面背景取色上传（card_background）、合规本地素材转存（transfer_file，内置 ≥1.3s 串行限流防 429）、以及个人页作品封面全流程（cover_inspect / cover_anchor / cover_outpaint_guide / cover_inspect_candidate / cover_save / cover_generate_sandbox / cover_fallback_screenshot）。严禁将 transfer_file 当作免费图床使用。",
    parameters: {
      action: {
        type: "string",
        required: true,
        enum: [
          "card_background",
          "transfer_file",
          "cover_inspect",
          "cover_anchor",
          "cover_outpaint_guide",
          "cover_inspect_candidate",
          "cover_save",
          "cover_generate_sandbox",
          "cover_fallback_screenshot",
        ],
        description: "素材或封面操作类型。",
      },
      project_dir: {
        type: "string",
        description: "可选：兴趣卡工程目录路径（默认使用当前会话工作目录）。",
      },
      file: {
        type: "string",
        description: "工程内相对路径（如 .tmp/hero.png；card_background、transfer_file、cover_outpaint_guide、cover_inspect_candidate 使用）。",
      },
      mode: {
        type: "string",
        enum: ["3x4", "9x16"],
        description: "仅 cover_anchor 使用：布局锚定模式（默认 3x4）。",
      },
      panel_style: {
        type: "string",
        description: "仅 cover_anchor 使用：画板风格（默认 poster）。",
      },
      background: {
        type: "string",
        description: "仅 cover_anchor 可选：背景参考图路径。",
      },
      subject_image: {
        type: "string",
        description: "仅 cover_anchor 可选：主体参考图路径。",
      },
      theme_color: {
        type: "string",
        description: "仅 cover_anchor 可选：主色十六进制 #RRGGBB。",
      },
      button_color: {
        type: "string",
        description: "仅 cover_anchor 可选：按钮色十六进制 #RRGGBB。",
      },
      candidate: {
        type: "string",
        description: "仅 cover_save 使用：candidate.json 路径（本地或沙箱远端路径）。",
      },
      input: {
        type: "string",
        description: "仅 cover_save 兜底截图模式使用：远端 input 图片路径。",
      },
      review: {
        type: "string",
        description: "仅 cover_save 必填：实际看图后的中文审图结论。",
      },
      sandbox: {
        type: "boolean",
        description: "仅 cover_save 使用：保存沙箱生图/截图封面时设为 true。",
      },
      fallback_reason: {
        type: "string",
        description: "仅 cover_save 兜底截图模式使用：降级原因说明。",
      },
      prompt: {
        type: "string",
        description: "仅 cover_generate_sandbox 必填：封面画面描述词。",
      },
      button_text: {
        type: "string",
        description: "仅 cover_fallback_screenshot 可选：1-4 字底部按钮文案。",
      },
    },
    output: {
      schema: CARD_TOOL_OUTPUT_SCHEMA,
      render: (_args, value) => renderCardToolResult(value),
    },
    isConcurrencySafe: (args) => args.action === "cover_inspect",
    presentCall: (args) => ({
      card: "generic",
      title: `抖音兴趣卡素材 · ${args.action}`,
      kind: args.action === "cover_inspect" ? "read" : "execute",
    }),
    async execute(args, exec) {
      const cwd = resolveSessionCwd(ctx, exec, args.project_dir);
      let cliArgs = [];
      let timeoutMs = 180_000;

      switch (args.action) {
        case "card_background":
          if (!args.file) throw new Error("action='card_background' 需要传入工程内图片路径 file");
          cliArgs = ["asset", "card-background", args.file];
          timeoutMs = 120_000;
          break;
        case "transfer_file":
          if (!args.file) throw new Error("action='transfer_file' 需要传入工程内素材路径 file");
          cliArgs = ["transfer-file", args.file];
          timeoutMs = 180_000;
          break;
        case "cover_inspect":
          cliArgs = ["cover", "inspect"];
          timeoutMs = 60_000;
          break;
        case "cover_anchor":
          cliArgs = ["cover", "anchor", "--mode", args.mode || "3x4", "--panel-style", args.panel_style || "poster"];
          if (args.background) cliArgs.push("--background", args.background);
          if (args.subject_image) cliArgs.push("--subject-image", args.subject_image);
          if (args.theme_color) cliArgs.push("--theme-color", args.theme_color);
          if (args.button_color) cliArgs.push("--button-color", args.button_color);
          timeoutMs = 120_000;
          break;
        case "cover_outpaint_guide":
          if (!args.file) throw new Error("action='cover_outpaint_guide' 需要传入 3:4 核心图路径 file");
          cliArgs = ["cover", "outpaint-guide", "--core", args.file];
          timeoutMs = 120_000;
          break;
        case "cover_inspect_candidate":
          if (!args.file) throw new Error("action='cover_inspect_candidate' 需要传入待审成图路径 file");
          cliArgs = ["cover", "inspect-candidate", "--image", args.file];
          timeoutMs = 120_000;
          break;
        case "cover_save":
          if (!args.review || !args.review.trim()) {
            throw new Error("action='cover_save' 必须先看图并传入审图结论 review");
          }
          cliArgs = ["cover", "save"];
          if (args.sandbox) cliArgs.push("--sandbox");
          if (args.candidate) cliArgs.push("--candidate", args.candidate);
          if (args.input) cliArgs.push("--input", args.input);
          cliArgs.push("--review", args.review.trim());
          if (args.fallback_reason) cliArgs.push("--fallback-reason", args.fallback_reason);
          timeoutMs = 180_000;
          break;
        case "cover_generate_sandbox":
          if (!args.prompt) throw new Error("action='cover_generate_sandbox' 需要传入 prompt");
          cliArgs = ["cover", "generate", "--sandbox", "--prompt", args.prompt];
          timeoutMs = 240_000;
          break;
        case "cover_fallback_screenshot":
          cliArgs = ["cover", "fallback-screenshot"];
          if (args.button_text) cliArgs.push("--button-text", args.button_text);
          timeoutMs = 180_000;
          break;
      }

      const res = await runInterestCardCli(cliArgs, {
        cwd,
        signal: exec?.signal,
        timeoutMs,
        callerAgent: config.callerAgent || "deepseek-harness",
        cliBin: config.cliBin,
      });

      const imageEntries = collectCoverImages(res.data);
      const attachedImages = await attachLocalImages(ctx, exec, imageEntries);

      const summary = res.ok
        ? `dy_card_media(${args.action}) 执行成功${res.data?.url ? `，URL: ${res.data.url}` : ""}${res.data?.baseColor ? `，主色: ${res.data.baseColor}` : ""}。`
        : `dy_card_media(${args.action}) 失败: ${res.error?.code || "ERROR"} - ${res.error?.message || "未知错误"}`;

      return {
        ok: res.ok,
        command: res.command,
        cwd,
        summary,
        ...(res.data !== undefined ? { data: res.data } : {}),
        ...(res.error !== undefined ? { error: res.error } : {}),
        ...(res.warnings.length > 0 ? { warnings: res.warnings } : {}),
        ...(imageEntries.length > 0 ? { imagePaths: imageEntries.map((e) => e.path) } : {}),
        ...(attachedImages.length > 0 ? { attachedImages } : {}),
      };
    },
  });
}
