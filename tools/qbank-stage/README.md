# qbank-stage

零耦合、零运行时依赖的站根锚定 **JSONL 暂存区**，复用 `qbank-search` 的 `validateJsonlRecord` 做逐行严格校验。

## 产物（`dist/`）

| 文件 | 用途 |
| --- | --- |
| `dist/index.html` + `tool.js` + `tool.css` | 独立工具页（可直接打开查看、粘贴、管理、复制、下载当前站根暂存的 JSONL） |
| `dist/qbank-stage.js` | 可嵌入 **ES Module**（导出 `createQbankStage`、`createStagingStore`、`parseAndValidateJsonl`、`normalizeSiteRoot`、`stagingStorageKey`、`stripQbankFence`） |
| `dist/qbank-stage.iife.js` | 可嵌入 **IIFE 脚本**（挂载 `window.QbankStage`；设置 `data-qbank-stage-auto` 时自动挂载 `window.qbankStage`） |
| `dist/qbank-stage.css` | 可嵌入样式表（严格限定作用域、全部走 `--md-sys-color-*` 变量、含 `@media print` 隐藏与 `overscroll-behavior: contain`） |

## 嵌入方式

### 1. ES Module

```html
<link rel="stylesheet" href="./assets/qbank-stage/qbank-stage.css">
<script type="module">
  import { createQbankStage } from "./assets/qbank-stage/qbank-stage.js";

  const stage = createQbankStage({
    siteRoot: document.body.dataset.siteRoot || "/S26-1_202703",
    editorUrl: "https://isui.ren/tool/qbank-editor/",
    searchUrl: "https://isui.ren/tool/qbank-search/",
  });

  // 挂到顶栏的轻量收纳盒图标按钮（0 题自动隐藏角标）
  document.querySelector(".top-bar-right")?.prepend(stage.createTriggerButton());

  // 暴露给练习脚本调用
  window.qbankStage = stage;
</script>
```

### 2. API

- `stage.list()` — 返回当前暂存条目数组（浅拷贝）`[{ record, from, savedAt }]`
- `stage.stage(records, sourceLabel)` — 先全量校验（任一无效则抛错且不污染已有数据），按 `id` 去重/覆盖，返回 `{ added, updated, total }`
- `stage.remove(id)` — 移除指定 `id`，返回 `{ removed, total }`
- `stage.clear()` — 清空暂存区，返回 `{ total: 0 }`
- `stage.toJsonl()` — 输出纯 JSONL 字符串（每行一题，无末尾空行；空库返回 `""`）
- `stage.parseAndValidate(text)` — 容错解析普通 JSONL 或 ```` ```qbank ```` 围栏，逐行报错到行号：`{ ok, records, errors }`
- `stage.open()` / `stage.close()` — 打开/关闭原生 `<dialog closedby="any">` 面板（含 Safari 点外关闭 fallback）
- `stage.subscribe(cb)` — 订阅变更（含跨标签 `storage` 事件同步），返回取消订阅函数
- `stage.createTriggerButton()` — 创建 `.m3-icon-btn.qbank-stage-trigger` 图标按钮与右上角计数角标
- `stage.destroy()` — 移除监听器与自建 DOM

### 3. 存储键与物理边界（重要）

- 存储键固定为：`qbank-staging:v1:<normalizedSiteRoot>`（例如 `qbank-staging:v1:/repo/S26-1_202703`）。
- 同一源（same-origin）下的不同学期站通过站根路径严格隔离，互不串库；多标签页通过 `storage` 事件实时同步。
- **物理边界**：`localStorage` 仅在**同源**路径下共享（协议 + 域名 + 端口完全一致）。跨子域（例如 `isui.ren` 与 `tool.isui.ren`）**不会**共享同一份暂存数据，需通过「复制全部 JSONL」「下载 `.jsonl`」或「复制并打开 qbank-editor」跨源传递。

## License

`MPL-2.0` — see [LICENSE](./LICENSE).
