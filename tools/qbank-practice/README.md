# qbank-practice

零运行时依赖、可跨课程站复用的 **0/N 练习运行时**，从 4173 预览原型剥离而来，不包含任何内联暂存区实现（暂存能力通过可选 `options.stage` / `globalThis.qbankStage` 对接 `qbank-stage`）。

## Install (GitHub Release tarball)

```bash
pnpm add https://github.com/ArchivalEra/isui.ren-tool/releases/download/qbank-practice-v0.1.0/qbank-practice-0.1.0.tgz
```

## 产物（`dist/`）

| 文件 | 用途 |
| --- | --- |
| `dist/qbank-practice.js` | 可嵌入 **ES Module**（导出 `createQbankPractice` 及纯辅助函数） |
| `dist/qbank-practice.iife.js` | 可嵌入 **IIFE 脚本**（挂载 `window.QbankPractice`；设 `data-qbank-practice-auto` 时自动挂载 `window.qbankPractice`） |
| `dist/qbank-practice.css` | 样式表（全部走 `--md-sys-color-*` 变量、`@media print` 隐藏、`content-visibility: auto` 严格限 `@media screen`） |
| `dist/index.html` + `tool.js` + `tool.css` | 独立演示页（用于验证交互） |

## 嵌入方式

```html
<link rel="stylesheet" href="./assets/qbank-practice/qbank-practice.css">
<script type="module">
  import { createQbankPractice } from "./assets/qbank-practice/qbank-practice.js";

  const practice = createQbankPractice({
    siteRoot: document.body.dataset.siteRoot || "/S26-1_202703",
    headerMount: document.querySelector(".top-bar-right"),
    stage: window.qbankStage, // 可选；未传且无 globalThis.qbankStage 时自动隐藏暂存按钮
  });

  // SPA 路由切换后调用：
  // practice.rescan();
  // 卸载时调用：
  // practice.destroy();
  window.qbankPractice = practice;
</script>
```

## 三级渐进兼容

1. **`qbank-search` 模式**（页内有 `.shirone-tool-qsearch`）：监听 `qbank:bank-change` / `qbank:results-rendered`，增强 `.card[data-qid]`，屏蔽剧透，排除目录链接项。
2. **课程页富题卡模式**（页内有 `<script type="application/json" class="qbank-record">`）：启用完整 `0/N` 进度、单选/多选/判断即判分、主观自评、单题/整页/错题复制下载 JSONL 与可选暂存。
3. **旧课程页降级模式**（仅有 `<details data-answer>`）：优雅降级为「隐藏 / 收起 / 展开全部答案」控制，隐藏判分/导出/暂存按钮，零报错。

工具页（`data-slash-owner="tool"` 或 `data-shell-mode="tool"`）默认不自动挂载。

## License

`MPL-2.0` — see [LICENSE](./LICENSE).
