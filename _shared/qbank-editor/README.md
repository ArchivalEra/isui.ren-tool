# qbank-editor

零后端、零运行时依赖的结构化 JSONL 题库编辑器：支持可视化表单与 JSONL 源码无缝双向切换、图片粘贴/拖拽离线压缩 WebP 与 SVG 矢量保留（`fig:N` 配图槽折叠防卡顿）、可视化表格编辑器（Excel/飞书粘贴与双向回读）、公式与矩阵快捷插入、实时 KaTeX 预览与 `qbank-search` 的 `validateJsonlRecord` 严格校验。

- **Online demo**: https://isui.ren/tool/qbank-editor/
- **Repository**: https://github.com/ArchivalEra/isui.ren-tool/tree/main/_shared/qbank-editor
- **License**: `MPL-2.0`（预构建 `dist/` 内含 `shirone-reader`（`MIT`）与离线 KaTeX `.woff2` 字体）
- **Node.js**: `>=22.6`

## Install (GitHub Release tarball)

```bash
pnpm add https://github.com/ArchivalEra/isui.ren-tool/releases/download/qbank-editor-v0.1.1/qbank-editor-0.1.1.tgz
```

## Subpath Exports

| Subpath | Description |
| --- | --- |
| `qbank-editor/dist/index.html` | 独立可离线打开的完整工具页 |
| `qbank-editor/dist/tool.js` | 自包含浏览器脚本（已内联 `qbank-search` 校验器与富文本渲染器） |
| `qbank-editor/dist/tool.css` | 编辑器样式（严格限定在 `.shirone-tool-qeditor`） |
| `qbank-editor/dist/qbank-preview.css` | 预览区复用的 `qbank-search` 样式 |
| `qbank-editor/web/fragment` | HTML 片段（用于宿主自定义壳层装配） |
| `qbank-editor/web/tool.css` | 源码 CSS |
| `qbank-editor/web/i18n.js` | 零依赖 flat JSON + `Intl.PluralRules` + BCP 47 / POSIX 本地化运行时 |
| `qbank-editor/web/app.js` | 控制器源码 |
| `qbank-editor/web/image-utils.js` | 配图槽与 WebP/SVG 工具（依赖 `qbank-search/web/rich.js`） |
| `qbank-editor/web/table-utils.js` | 双向 Markdown 表格与矩阵工具（依赖 `qbank-search/web/rich.js`） |
| `qbank-editor/locales/en-US.json` | 英文基准语言包（flat JSON，单一事实源） |
| `qbank-editor/locales/zh-CN.json` | 简体中文语言包（flat JSON） |

## Localization (i18n)

- 语言包采用 UTF-8 **flat JSON** 格式（键→字符串，2 空格缩进），由构建脚本直接读取 `locales/en-US.json` 作为单一事实源注入 `globalThis.__QBANK_EDITOR_BASE_EN_US__`。
- 支持 `Intl.PluralRules` 复数后缀（`.zero` / `.one` / `.two` / `.few` / `.many` / `.other`）；例如英文提供 `editor.statusCount.one` 与 `.other`，中文仅需提供 `.other`。
- 构建期支持严格校验（语法错误、非对象、空键、非字符串值抛错；重复键与缺失/多余键告警）与 POSIX / 3-part BCP 47 规范化（如 `zh_CN.UTF-8@hans`、`zh-Hant-TW`）。
- 静态 `web/fragment.html` 通过 `data-i18n` / `data-i18n-html` / `data-i18n-placeholder` / `data-i18n-aria-label` / `data-i18n-title` 在构建期与运行时双重本地化：

```bash
# 默认英文构建
pnpm --dir _shared/qbank-editor build

# 内置简体中文构建
node scripts/build.ts --lang zh-CN

# 自定义语言包（可选含 shell.* 与 reader 键，会透传给 renderToolShell({ lang, localeJson })）
node scripts/build.ts --lang fr-FR --locale ./path/to/fr-FR.json
```

## License

`MPL-2.0` — see [LICENSE](./LICENSE).
