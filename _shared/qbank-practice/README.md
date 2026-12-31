# qbank-practice

零运行时依赖、可跨课程站复用的 **0/N 练习运行时**，从 4173 预览原型剥离而来，不包含任何内联暂存区实现（暂存能力通过可选 `options.stage` / `globalThis.qbankStage` 对接 `qbank-stage`）。

## Install (GitHub Release tarball)

```bash
pnpm add https://github.com/ArchivalEra/isui.ren-tool/releases/download/qbank-practice-v0.1.2/qbank-practice-0.1.2.tgz
```

## 产物（`dist/`）

| 文件 | 用途 |
| --- | --- |
| `dist/qbank-practice.js` | 可嵌入 **ES Module**（导出 `createQbankPractice`、`createPracticeI18n`、`normalizePracticeLocale`、`getPracticeFallbackChain`、`findDuplicateJsonKeys`、`parsePracticeLocaleJson`、`checkPracticeLocaleCoverage`、`applyPracticeI18n` 及纯辅助函数） |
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
    // 可选：传 stage: null 显式禁用暂存；不传或为 undefined 时动态读取 globalThis.qbankStage（打开菜单时自动刷新）。
    stage: window.qbankStage,
  });

  // SPA 路由切换后调用：
  // practice.rescan();
  // 卸载时调用：
  // practice.destroy();
  window.qbankPractice = practice;
</script>
```

## 国际化（Flat JSON + `Intl.PluralRules`）

- 语言包位于 `locales/en-US.json`（基准）与 `locales/zh-CN.json`（扁平 UTF-8 JSON 对象 `{ "key": "text" }`，严格校验、重复键告警）。
- 复数键采用 `Intl.PluralRules` 后缀（`.zero` / `.one` / `.two` / `.few` / `.many` / `.other`），覆盖率校验按目标语言 CLDR 类别检查缺失与多余键。
- 构建参数：

```bash
pnpm build                                                 # 默认 en-US
node scripts/build.ts --lang zh-CN                         # 内置简体中文
node scripts/build.ts --lang zh-CN --locale ./custom.json  # 自定义扁平 JSON（自动透传 shell.* 至 shirone-reader）
```

- 运行时可通过 `globalThis.QBANK_PRACTICE_LOCALE = { lang, localeJson, messages }` 或 `createQbankPractice({ lang, localeJson, messages })` 覆盖并同步更新 `[data-i18n*]` 静态节点。

## 三级渐进兼容

1. **`qbank-search` 模式**（页内有 `.shirone-tool-qsearch`）：监听 `qbank:bank-change` / `qbank:results-rendered`，增强 `.card[data-qid]`，屏蔽剧透，排除目录链接项（即使页面带 `data-slash-owner="tool"` 也会自动挂载）。
2. **课程页富题卡模式**（页内有 `<script type="application/json" class="qbank-record">`）：启用完整 `0/N` 进度、单选/多选/判断即判分、主观自评、单题/整页/错题复制下载 JSONL 与可选暂存。
3. **旧课程页降级模式**（仅有 `<details data-answer>`）：优雅降级为「隐藏 / 收起 / 展开全部答案」控制，隐藏判分/导出/暂存按钮，零报错。

## 挂载控制（优先认 `data-qbank-practice`）

- `data-qbank-practice="off"`：强制不挂载（优先级最高，可用于任意页面）。
- `data-qbank-practice="on"`（或 IIFE `<script data-qbank-practice-auto data-force>`）：强制挂载。
- 未设置时：存在 `.shirone-tool-qsearch` 则挂载；其余带 `data-slash-owner="tool"`（`shirone-reader` 快捷键兼容回退）的工具页（如 `qbank-editor`、`qbank-stage`）默认不自动挂载。

样式沿用 Material 3 官方标准 `--md-sys-color-*` 变量。

## License

`MPL-2.0` — see [LICENSE](./LICENSE).
