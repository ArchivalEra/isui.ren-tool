# isui.ren-tool

Live site: [https://isui.ren/tool/](https://isui.ren/tool/)

Self-hosted static browser tools. Files stay local in the browser; nothing is uploaded.

## Tools

| Page | Purpose | License |
| :--- | :--- | :--- |
| [`qbank-search`](https://isui.ren/tool/qbank-search/) | Strict UTF-8 JSONL (`.jsonl` / `.jsonl.txt`) question-bank search with offline KaTeX, image lightbox, answer sheet, and Anki TSV export. Accepts `?src=<url>` and local drag-and-drop. | MPL-2.0 |
| [`qbank-editor`](https://isui.ren/tool/qbank-editor/) | Local JSONL question-bank editor with visual/source switching, WebP/SVG image slots, visual table editor, LaTeX matrix generator, live KaTeX preview, and `validateJsonlRecord` checks. | MPL-2.0 |
| [`qbank-practice`](https://isui.ren/tool/qbank-practice/) | Zero-runtime-dependency `0/N` practice runtime with 4-state answer split menu, objective/subjective grading, JSONL export, and optional `qbank-stage` integration. | MPL-2.0 |
| [`qbank-stage`](https://isui.ren/tool/qbank-stage/) | Same-origin `localStorage` JSONL staging area (standalone page + embeddable ESM/IIFE/CSS) isolated by `siteRoot` with cross-tab sync. | MPL-2.0 |

## Packages (`_shared/`)

All five packages live under `_shared/` (non-served; each has its own `package.json` and `pnpm-lock.yaml`).

- **`shirone-reader`** (`_shared/shirone-reader/`, `MIT`): framework-agnostic Material 3 Expressive CSS + JS shell. Runtime assets are whitelisted into `dist/assets/shirone-reader/`.
- **`qbank-search`**, **`qbank-editor`**, **`qbank-practice`**, **`qbank-stage`** (`_shared/qbank-*/`, `MPL-2.0`): published individually via GitHub Release tarballs and npm (`release-<pkg>.yml`, tag `<pkg>-v<version>`).

```bash
pnpm add shirone-reader
pnpm add qbank-search
pnpm add qbank-editor
pnpm add qbank-practice
pnpm add qbank-stage
```

## Localization (BCP 47 + flat JSON packs + `Intl.PluralRules`)

All five packages default to `en-US` and accept normalized BCP 47 or POSIX tags (e.g. `en` → `en-US`, `zh` / `zh_CN.UTF-8` → `zh-CN`, `zh-hant-tw` → `zh-Hant-TW`). Each ships flat JSON dictionaries `locales/en-US.json` (single source of truth) and `locales/zh-CN.json`.

- Build a package in another locale: `pnpm --dir _shared/qbank-search build --lang zh-CN` or `--locale ./path/to/custom.json`.
- Invalid JSON, non-object roots, empty keys, or non-string values throw immediately; duplicate, missing, and unknown keys emit `[i18n:...]` warnings and fall back to `en-US` per key.
- Plural keys (`<key>.one` / `<key>.other`) resolve through `Intl.PluralRules`; coverage checks only require plural categories used by the target locale (e.g. `zh-CN` needs `.other`, not `.one`).
- External subscription catalogs (such as `_shared/qbank-search/subscription.jsonl`) keep their source-language entries and are tagged `lang="zh-CN"` when rendered on English pages.
- Breaking change for Chinese-default consumers (including `GONGCHENGSHUXUE20260917`): pass `zh-CN` explicitly via `--lang zh-CN` / `QBANK_*_LOCALE` (and `localeJson` for `shirone-reader`), and note that `qbank-search` core errors, CLI output, and `hitFields` (`"id"`, `"question"`, …) are now English while `boolean` question choices remain canonical `["正确", "错误"]`.

## Architecture

- `_shared/`: non-served package collection (never auto-published into `dist/`).
- `site/`: static chrome (`hub.css`, `favicon.svg`, `assets/favicon/`) and the serve-level whitelist `site/pages.json`.
- `scripts/`: zero-dependency aggregator (`build.mjs`, `render.mjs`, `nav-structure.mjs`, `test.mjs`). Every served page matches `URL leaf == dist dir == sidebar == breadcrumb == H1 == <title> prefix`.
- `reflect-local/` and `zreflect/`: Einfacht gates and Static-Contract `l2.1` license verification.

## Local commands

```bash
pnpm --dir _shared/shirone-reader test
pnpm --dir _shared/qbank-search install --frozen-lockfile
pnpm --dir _shared/qbank-search build
pnpm --dir _shared/qbank-search test

pnpm test
pnpm build
pnpm dev
pnpm gates
```

## License

Site shell and root aggregator: [AGPL-3.0-only](LICENSE). Packages under `_shared/qbank-*`: `MPL-2.0`. `_shared/shirone-reader` and KaTeX: `MIT`. Manifest: [`licenses.json`](licenses.json) (Static-Contract `l2.1`).
