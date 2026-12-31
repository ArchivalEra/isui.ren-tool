# qbank-search

Zero-runtime-dependency strict JSONL question-bank parser, search engine, CLI, and offline rich-text web UI.

- **Online demo**: https://isui.ren/tool/qbank-search/
- **Repository**: https://github.com/ArchivalEra/isui.ren-tool/tree/main/_shared/qbank-search
- **License**: `MPL-2.0` (built web bundle also ships `shirone-reader` under `MIT` and offline KaTeX `.woff2` fonts)
- **Node.js**: `>=22.6`

## Features

- **Zero runtime dependencies**: works as a Node.js ESM library, CLI tool, or standalone browser bundle.
- **Strict JSONL schema**: validates objective (`single`, `multi`, `boolean`) and subjective (`fill`, `short`, `calc`) records, plus optional `hints`, `explanation`, `review`, `source`, `tags`, `duplicates`, `examOnly`, and `altAnswers`.
- **Smart normalization & search**: NFKC folding, full-width/half-width, fractions, connectors, micro sign, exact ID lookup (rank `0`, strength `100`), multi-term matching, and field-scoped search (`all` / `question` / `answer`).
- **Offline rich-text web UI**: KaTeX math rendering, Markdown tables, fenced code blocks, image/circuit lightbox, Anki TSV export, drag-and-drop import, and CSS scoped under `.shirone-tool-qsearch`.
- **Image URL safety**: strips markdown image URLs (keeping alt text) during indexing so base64 payloads never pollute search.

## Install

```bash
pnpm add qbank-search
# or
npm install qbank-search
```

## Library Usage

```ts
import { parseBankJsonl, searchBank, formatResults } from "qbank-search";

const jsonl = [
  JSON.stringify({
    id: "demo-0001",
    type: "single",
    question: "当 $t$ 满足什么条件时矩阵可逆？",
    choices: ["$t \\neq 1.5$", "$t = 1.5$"],
    answer: [0],
    category: "工程数学",
  }),
].join("\n");

const { items } = parseBankJsonl(jsonl);
const result = searchBank(items, "矩阵 可逆", { mode: "all", types: ["single"] });
console.log(formatResults(result, { format: "brief", color: false }));
```

Subpath exports:

- `qbank-search`
- `qbank-search/normalize`
- `qbank-search/parser`
- `qbank-search/search`
- `qbank-search/format`
- `qbank-search/web/fragment`
- `qbank-search/web/tool.css`
- `qbank-search/web/i18n.js`
- `qbank-search/web/rich.js`
- `qbank-search/web/app.js`
- `qbank-search/locales/en-US.json`
- `qbank-search/locales/zh-CN.json`
- `qbank-search/dist/index.html`
- `qbank-search/dist/tool.js`
- `qbank-search/dist/tool.css`

## CLI Usage

```bash
qbank-search --bank ./bank.jsonl --ids "N+1" "经济补偿"
qbank-search --bank ./bank.jsonl --json --in question "矩阵"
qbank-search --bank ./bank.jsonl --query-stdin < queries.txt
```

Options: `--bank <path>`, `--query-stdin`, `--in all|question|answer`, `--type <type>`, `--limit <n>`, `--brief`, `--ids`, `--count`, `--raw`, `--json`, `--no-color`, `-h, --help`.

## JSONL Format & `.txt` Boundary

Each non-empty line must be a valid UTF-8 JSON object with no unknown fields. Files named `.txt` or `.jsonl.txt` are accepted **only as plain-text extensions carrying UTF-8 JSONL** — arbitrary free-form plain-text question banks are not parsed.

| Field | Required | Type / Constraint |
| --- | --- | --- |
| `id` | Yes | Unique string matching `^[A-Za-z0-9][A-Za-z0-9._-]*$` |
| `type` | Yes | `"single" \| "multi" \| "boolean" \| "fill" \| "short" \| "calc"` |
| `question` | Yes | Non-empty string |
| `choices` | Objective | String array (length `>= 2`; `boolean` must be `["正确", "错误"]`) |
| `answer` | Yes | 0-based sorted integer array (objective) or non-empty string (subjective) |
| `category` | Yes | String (may be `""`) |
| `hints` / `explanation` / `review` | No | String array / string / string |
| `source` / `tags` | No | String / string array |
| `duplicates` / `examOnly` / `altAnswers` | No | Integer `>= 1` / boolean / `number[][]` or `string[]` |

## Web Embedding Controls

All UI styles are scoped under `.shirone-tool-qsearch`. Configure host behavior via `data-*` attributes on `.shirone-tool-qsearch`:

| Attribute | Values | Default | Effect |
| --- | --- | --- | --- |
| `data-bank-mode` | `"custom"` / `"builtin"` | `"builtin"` | Enables empty/import/drag-drop custom mode or reads embedded `#bank-data`. |
| `data-src-param` | `"on"` / `"off"` | Follows `custom` mode | Enables `?src=`, `?sub=`, `?q=` query params and `#src-param-hint`. |
| `data-url-form` | `"on"` / `"off"` | Follows `custom` mode | Shows/wires `#url-load-form`. |
| `data-catalog` | `"on"` / `"off"` | Follows `custom` mode | Auto-loads catalog JSONL and enables `#catalog-btn`. |
| `data-catalog-url` | URL string | `"./subscription.jsonl"` | Overrides the default catalog URL. |
| `data-site-search-hint` | `"on"` / `"off"` | Auto-detects `#search-panel` / `#search-toggle` | Shows or hides the host `Ctrl/⌘+K` search hint. |

When `data-bank-mode="custom"` and a `#builtin-banks` JSON manifest is present, `?bank=<id>` deep links auto-load that manifest entry without being overridden by the URL/catalog loader.

## Localization (Flat JSON & `Intl.PluralRules`)

UI strings use flat UTF-8 JSON locale packs under `locales/` (`locales/en-US.json` is the single source of truth, paired with `locales/zh-CN.json`).

- **Build flags**:
  - `node scripts/build.ts --lang zh-CN` — localizes static `web/fragment.html` via `data-i18n*` attributes, injects `globalThis.QBANK_SEARCH_LOCALE`, checks plural-aware coverage against `locales/en-US.json`, and passes `lang` to `renderToolShell`.
  - `node scripts/build.ts --lang <tag> --locale ./custom.json` — loads a custom flat JSON locale pack (extracting `shell.*`, the unprefixed `shirone-reader` keys — `expandAll`, `collapseAll`, `copied`, `copyFailed`, `moduleContent`, `moduleShell`, `moduleJs`, `listSep`, `detailOpen`, `detailClose`, `staleMessage`, `showAnswers`, `hideAnswers`, `answerCount`, `answerMenuLabel`, `answerHidden`, `answerCollapsed`, `answerExpanded`, `hueLabel` — and `answerCount.<category>` plural forms into `localeJson` for `renderToolShell({ lang, localeJson })`).
- **Pluralization**: count-bearing keys use `Intl.PluralRules` suffixes (`.zero`, `.one`, `.two`, `.few`, `.many`, `.other`), resolved automatically when `vars.count` or `vars.n` is a finite number.
- **Validation**: `parseSearchLocaleJson` rejects invalid JSON, non-objects, empty keys, and non-string values, and warns on duplicate top-level keys. `checkSearchLocaleCoverage` checks required plural categories per target locale and warns on missing or unknown keys.
- **Runtime overrides**: set `globalThis.QBANK_SEARCH_LOCALE = { lang, localeJson }` (or `{ lang, messages }`) before `tool.js` runs; `web/app.js` calls `applySearchI18n(rootEl, t)` on boot.

### Breaking Changes

- Locale packs moved from `locales/*.jsonl` (`{ "key", "text" }`) to flat JSON (`locales/en-US.json`, `locales/zh-CN.json`).
- Search result `hitFields` and parser/CLI error messages are now canonical English (`"id" | "question" | "answer" | "choices" | "category" | "hints" | "explanation" | "review" | "source" | "tags"`, `Invalid line N: ...`). `BOOLEAN_CHOICES` remains `["正确", "错误"]` to match the JSONL question-bank schema.

## License

`MPL-2.0` — see [LICENSE](./LICENSE).
