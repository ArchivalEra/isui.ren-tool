# isui.ren-tool

> **They always work.** 自托管静态工具集合，统一采用 **`shirone-reader`（MIT）** M3E 阅读器壳层与主题（通过 `pnpm` 安装发布包），采用扁平 `tools/<slug>/` 单槽自治结构、每包独立 `pnpm-lock.yaml` 与非原子化聚合构建，发布至 GitHub Pages 并通过 EdgeOne 反代到 `https://isui.ren/tool/`。

## 架构原则

- **统一外壳**：根聚合页与工具页均通过 `pnpm` 接入 `shirone-reader`（`renderToolShell()` + `--md-sys-color-*` 动态色相/明暗/字号系统），构建时将静态资源拷入 `dist/assets/shirone-reader/`（零外网请求）。
- **无跨站导航**：侧栏抽屉与面包屑仅包含本仓 `/tool/` 与各工具槽位，不含指向 `/heart/`、`/repo/`、`/Mijo/` 的跨站链接。
- **不分类、声明式**：所有工具统一放在扁平的 `tools/<slug>/` 下，是否构建、发布目录、许可、上游来源、是否上架首页均由 `tools/<slug>/tool.json` 声明。
- **非原子化 / 故障隔离**：不使用共享 `pnpm-workspace.yaml`；根仓与每个有依赖的工具各自维护独立的 `package.json` 与 `pnpm-lock.yaml`（共享 pnpm global store 缓存）。`scripts/build.mjs` 对每个工具槽位独立 `try/catch`（PR `--strict`，发布 `--allow-partial` + 可选 `--lkg-dir`）。
- **零订阅**：工具只定义数据格式契约（例如 `qbank-search` 仅认 `.jsonl` / `.txt` 与 `?src=<url>` 直链或本地拖入），不镜像外部大体积数据。

## 当前工具

- **`qbank-search`**（`tools/qbank-search/`，`MPL-2.0`）：合并原 `qsearch` TS 核心与 `S26-1_202609` 富文本/数学渲染、图片灯箱、Anki TSV 导出、多题型与精确题号检索，直接使用原生 `shirone-reader` 壳层与本地 KaTeX（仅 `.woff2` 字体），支持 `?src=<url>` 直链与 `.jsonl` / `.txt` 拖入。
  - **包安装（`qbank-search`，零运行时依赖）**：
    ```bash
    pnpm add qbank-search
    ```
  - 独立 CI：`.github/workflows/qbank-search-ci.yml`（仅监听 `tools/qbank-search/**`）；推送 tag `qbank-search-v<version>` 会由 `.github/workflows/release-qbank-search.yml` 同步发布 GitHub Release tarball + `.sha256` + OIDC 构建证明。

## 本地命令

```bash
# 根聚合依赖安装
pnpm install --frozen-lockfile

# 独立安装、构建与测试 qbank-search
pnpm --dir tools/qbank-search install --frozen-lockfile
pnpm --dir tools/qbank-search build
pnpm --dir tools/qbank-search test

# 根聚合测试、构建与预览
pnpm test
pnpm build
pnpm dev
pnpm gates
```

## 许可

站点壳与根构建器基于 [AGPL-3.0-only](LICENSE) 发布；分发的各工具包（`qbank-search`、`qbank-editor`、`qbank-stage`）基于 `MPL-2.0` 发布；`shirone-reader` 与 KaTeX 为 `MIT`；许可证清单见 [`licenses.json`](licenses.json)（Static-Contract `l2.1`）。
