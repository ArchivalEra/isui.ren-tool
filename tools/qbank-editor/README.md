# qbank-editor

零后端、零运行时依赖的结构化 JSONL 题库编辑器：支持可视化表单与 JSONL 源码无缝双向切换、图片粘贴/拖拽离线压缩 WebP 与 SVG 矢量保留（`fig:N` 配图槽折叠防卡顿）、可视化表格编辑器（Excel/飞书粘贴与双向回读）、公式与矩阵快捷插入、实时 KaTeX 预览与 `qbank-search` 的 `validateJsonlRecord` 严格校验。

- **Online demo**: https://isui.ren/tool/qbank-editor/
- **Repository**: https://github.com/ArchivalEra/isui.ren-tool/tree/main/tools/qbank-editor
- **License**: `MPL-2.0`（预构建 `dist/` 内含 `shirone-reader`（`MIT`）与离线 KaTeX `.woff2` 字体）
- **Node.js**: `>=22.6`

## Install (GitHub Release tarball)

```bash
pnpm add https://github.com/ArchivalEra/isui.ren-tool/releases/download/qbank-editor-v0.1.0/qbank-editor-0.1.0.tgz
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
| `qbank-editor/web/app.js` | 控制器源码 |
| `qbank-editor/web/image-utils.js` | 配图槽与 WebP/SVG 工具（依赖 `qbank-search/web/rich.js`） |
| `qbank-editor/web/table-utils.js` | 双向 Markdown 表格与矩阵工具（依赖 `qbank-search/web/rich.js`） |

## License

`MPL-2.0` — see [LICENSE](./LICENSE).
