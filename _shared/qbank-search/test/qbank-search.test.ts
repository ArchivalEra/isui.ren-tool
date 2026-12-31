import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  formatResults,
  isSubjectiveType,
  normalizeText,
  normalizeWithMap,
  parseBankJsonl,
  searchBank,
  stripImageUrls,
  validateJsonlRecord,
} from "../src/index.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CLI_PATH = path.join(ROOT, "bin/qbank-search.ts");

const SAMPLE_LINES = [
  JSON.stringify({
    id: "demo-0001",
    type: "single",
    question: "当 $t$ 取何值时矩阵 $A$ 可逆？",
    choices: ["$t \\neq 1.5$", "$t = 1.5$", "$t = 0$", "$t = 2$"],
    answer: [0],
    category: "工程数学",
    tags: ["矩阵", "可逆"],
    source: "demo/matrix",
    hints: ["方阵可逆 iff det(A) != 0"],
    explanation: "按第 1 列展开可得 6 - 4t != 0",
    review: "选零元多的行列展开",
  }),
  JSON.stringify({
    id: "demo-0002",
    type: "multi",
    question: "经济补偿 N+1 适用场景",
    choices: ["未提前30日通知", "试用期辞退", "协商一致", "严重违纪"],
    answer: [0, 2],
    category: "劳动法",
    tags: ["N+1"],
  }),
  JSON.stringify({
    id: "demo-0003",
    type: "boolean",
    question: "水星是距离太阳最近的行星。",
    choices: ["正确", "错误"],
    answer: [0],
    category: "通识",
  }),
  JSON.stringify({
    id: "demo-0004",
    type: "fill",
    question: "二阶行列式的值为 ____。",
    choices: [],
    answer: "$-2$",
    altAnswers: ["-2"],
    category: "工程数学",
  }),
  JSON.stringify({
    id: "demo-0005",
    type: "calc",
    question:
      "如图直流串联回路\n![串联回路图](data:image/svg+xml;charset=utf-8,%3Csvg%3Esecretpayload%3C%2Fsvg%3E)",
    choices: [],
    answer: "$2\\,\\text{A}$",
    category: "电路原理",
    explanation: "由欧姆定律得 $I = U / (R_1 + R_2) = 2\\,\\text{A}$",
  }),
];

function runCli(args: string[]): string {
  return execFileSync(process.execPath, [CLI_PATH, ...args], {
    cwd: ROOT,
    encoding: "utf8",
  });
}

test("normalizeText handles NFKC, fractions, connectors, and micro sign", () => {
  assert.equal(normalizeText("１２３ＡＢＣ"), "123abc");
  assert.equal(normalizeText("½"), "1/2");
  assert.equal(normalizeText("N+1"), "n+1");
  assert.equal(normalizeText("10 \u00b5F"), "10μf");
  assert.equal(normalizeText("2026–2027"), "2026-2027");
});

test("normalizeWithMap matches normalizeText across NFD, Hangul Jamo, and Greek sigma", () => {
  for (const s of ["e\u0301clair", "Σigma", "가나", "½ 回路 10\u00b5F"]) {
    const mapped = normalizeWithMap(s);
    assert.equal(mapped.norm, normalizeText(s));
    assert.equal(mapped.charMap.length, mapped.norm.length);
  }
});

test("parseBankJsonl supports objective + subjective rich records and strips image URLs from index", () => {
  const { items } = parseBankJsonl(SAMPLE_LINES.join("\n"));
  assert.equal(items.length, 5);
  assert.equal(isSubjectiveType("fill"), true);
  assert.equal(isSubjectiveType("calc"), true);
  assert.equal(isSubjectiveType("single"), false);

  const calc = items[4];
  assert.equal(calc._question.includes("secretpayload"), false);
  assert.equal(calc._question.includes("串联回路图"), true);
  assert.equal(stripImageUrls("a ![图](https://example.com/x.png) b").trim(), "a  图  b");

  assert.throws(() => parseBankJsonl("{bad json"));
  assert.throws(() =>
    parseBankJsonl(
      '{"id":"x","type":"single","question":"q","choices":["a","b"],"answer":[0,1],"category":"","tags":[]}\n',
    ),
  );
  assert.throws(() =>
    parseBankJsonl(
      '{"id":"x","type":"boolean","question":"q","choices":["对","错"],"answer":[0],"category":"","tags":[]}\n',
    ),
  );
  assert.throws(() =>
    parseBankJsonl(
      '{"id":"x","type":"fill","question":"q","answer":[0],"category":""}\n',
    ),
  );
  const dup = '{"id":"dup-1","type":"single","question":"q","choices":["a","b"],"answer":[0],"category":""}';
  assert.throws(() => parseBankJsonl(`${dup}\n${dup}`));
});

test("searchBank supports exact ID lookup (rank 0, strength 100), rich fields, and type filters", () => {
  const { items } = parseBankJsonl(SAMPLE_LINES.join("\n"));

  const byId = searchBank(items, "demo-0004");
  assert.equal(byId.total, 1);
  assert.equal(byId.results[0].item.id, "demo-0004");
  assert.equal(byId.results[0].strength, 100);
  assert.equal(byId.results[0].rank, 0);
  assert.deepEqual(byId.results[0].hitFields, ["id"]);

  const byExplanation = searchBank(items, "欧姆定律");
  assert.equal(byExplanation.total, 1);
  assert.equal(byExplanation.results[0].item.id, "demo-0005");
  assert.deepEqual(byExplanation.results[0].hitFields, ["explanation"]);
  assert.deepEqual(byExplanation.counts, { question: 0, answerOrChoice: 0, category: 0, extra: 1 });
  assert.match(formatResults(byExplanation, { color: false }), /extra 1/);
  assert.match(formatResults(byExplanation, { color: false }), /matched explanation/);

  const onlyCalc = searchBank(items, "回路", { types: ["calc"] });
  assert.equal(onlyCalc.total, 1);
  assert.equal(onlyCalc.results[0].item.id, "demo-0005");
});

test("CLI queries a temp .jsonl bank cleanly", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qsearch-cli-"));
  try {
    const bankPath = path.join(dir, "sample.jsonl");
    fs.writeFileSync(bankPath, `${SAMPLE_LINES.join("\n")}\n`, "utf8");
    const ids = runCli(["--bank", bankPath, "--ids", "N+1", "经济补偿"]).trim();
    assert.equal(ids, "demo-0002");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("built web bundle ships native shirone-reader shell, local KaTeX, rich renderer, ?src= loader, and MPL-2.0 LICENSE", () => {
  const distDir = path.join(ROOT, "dist");
  const html = fs.readFileSync(path.join(distDir, "index.html"), "utf8");
  const js = fs.readFileSync(path.join(distDir, "tool.js"), "utf8");
  const css = fs.readFileSync(path.join(distDir, "tool.css"), "utf8");
  const katexCss = fs.readFileSync(path.join(distDir, "assets/katex/katex.min.css"), "utf8");

  assert.ok(fs.existsSync(path.join(distDir, "LICENSE")));
  assert.ok(fs.existsSync(path.join(distDir, "subscription.jsonl")));
  assert.match(html, /id="catalog-btn"/);
  assert.match(js, /isBankLinkUrl/);
  assert.match(js, /Open bank/);
  assert.match(js, /subscription\.jsonl/);
  assert.ok(fs.existsSync(path.join(distDir, "assets/shirone-reader/shirone-reader.css")));
  assert.ok(fs.existsSync(path.join(distDir, "assets/shirone-reader/math.css")));
  assert.ok(fs.existsSync(path.join(distDir, "assets/shirone-reader/shirone-reader.js")));
  assert.ok(fs.existsSync(path.join(distDir, "assets/shirone-reader/LICENSE")));
  assert.ok(fs.existsSync(path.join(distDir, "assets/katex/katex.min.js")));
  assert.ok(fs.readdirSync(path.join(distDir, "assets/katex/fonts")).some((f) => f.endsWith(".woff2")));
  assert.equal(katexCss.includes(".ttf"), false);
  assert.equal(katexCss.includes(".woff)"), false);

  assert.match(html, /href="\.\.\/"/);
  assert.match(html, /data-slash-owner="tool"/);
  assert.match(html, /data-stale-check="off"/);
  assert.match(html, /palette-toggle/);
  assert.match(html, /id="url-load-form"/);
  assert.match(html, /id="site-search-hint" hidden/);
  assert.match(html, /Ctrl\/⌘\+K/);
  assert.match(html, /id="src-param-hint"/);
  assert.match(html, /\.jsonl,\.txt/);
  assert.match(html, /free-form prose banks are not parsed/);
  assert.equal(/isui\.ren\/(heart|repo|Mijo)\//.test(html), false);

  assert.match(js, /Rich content renderer/);
  assert.match(js, /openLightbox/);
  assert.match(js, /buildTableEl/);
  assert.match(js, /buildAnkiTsv/);
  assert.match(js, /loadBankFromUrl/);
  assert.match(js, /isSubjectiveType/);
  assert.match(js, /stripImageUrls/);
  assert.match(js, /if \(IS_CUSTOM_MODE && BUILTIN_BANKS\.length > 0 && window\.location\?\.search\)/);
  assert.equal(js.includes("if (false && window.location?.search)"), false);
  assert.match(js, /new Set\(\["single"/);
  assert.equal(/new Set\s{2,}\(\[/.test(js), false);

  const parserDistJs = fs.readFileSync(path.join(ROOT, "dist-node/parser.js"), "utf8");
  assert.equal(/new Set\s{2,}\(\[/.test(parserDistJs), false);

  const formatDistJs = fs.readFileSync(path.join(ROOT, "dist-node/format.js"), "utf8");
  assert.match(formatDistJs, /cells\.join\("   "\)/);

  assert.match(css, /\[data-theme="dark"\] \.shirone-tool-qsearch/);
  assert.match(
    css,
    /:root:not\(\[data-mode="light"\]\):not\(\[data-theme="light"\]\):not\(\[data-theme="gray"\]\):not\(\[data-theme="green"\]\):not\(\[data-theme="cream"\]\) \.shirone-tool-qsearch/,
  );
  assert.match(js, /window\.history\.replaceState\(window\.history\.state \?\? null/);
  assert.equal(js.includes("window.history.replaceState(null,"), false);
  assert.match(js, /if \(initialQ\) \{\s*state\.query = initialQ;/);
  assert.match(css, /\.shirone-tool-qsearch \.qbank-lightbox\s*\{[^}]*margin:\s*auto/);
  assert.match(css, /\.shirone-tool-qsearch \.qbank-lightbox\s*\{[^}]*inset:\s*0/);
  assert.equal(/^\.(url-load-form|url-load-input|qsearch-foot|btn-primary|visually-hidden)\b/m.test(css), false);
  assert.match(css, /\.shirone-tool-qsearch \.url-load-form/);
  assert.match(css, /\.shirone-tool-qsearch \.qsearch-foot/);
  assert.match(css, /\.article-container:has\(\.shirone-tool-qsearch\) \.qsearch-foot/);
  assert.match(css, /\.shirone-tool-qsearch \.visually-hidden:where/);
});

function runToolJsSmoke(opts: {
  dataset: Record<string, string>;
  search: string;
  builtinBanks?: Array<{ id: string; label: string; url: string }>;
  hasSearchPanel?: boolean;
}) {
  const fetched: string[] = [];
  const makeEl = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    hidden: id === "site-search-hint" || id === "catalog-btn",
    value: "",
    textContent: "",
    open: false,
    disabled: false,
    children: [] as unknown[],
    dataset: id === "root" ? { ...opts.dataset } : {},
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() {
        return false;
      },
    },
    addEventListener() {},
    setAttribute() {},
    appendChild(child: unknown) {
      this.children.push(child);
      return child;
    },
    replaceChildren(...nodes: unknown[]) {
      this.children = nodes;
    },
    focus() {},
    select() {},
    closest() {
      return makeEl(`${id}-wrap`);
    },
    ...extra,
  });

  const els = new Map<string, ReturnType<typeof makeEl>>();
  const getEl = (id: string) => {
    if (id === "search-panel" && !opts.hasSearchPanel) return null;
    if (id === "search-toggle") return null;
    if (id === "palette-popover") return null;
    if (id === "bank-data") return null;
    if (id === "builtin-banks") {
      return opts.builtinBanks
        ? makeEl(id, { textContent: JSON.stringify(opts.builtinBanks) })
        : null;
    }
    if (!els.has(id)) els.set(id, makeEl(id));
    return els.get(id)!;
  };
  const rootEl = makeEl("root");
  const sampleLine = SAMPLE_LINES[0];

  const sandbox = {
    URL,
    URLSearchParams,
    console,
    setTimeout,
    clearTimeout,
    HTMLElement: class HTMLElement {},
    document: {
      title: "qbank-search test",
      activeElement: null,
      body: makeEl("body"),
      querySelector(sel: string) {
        return sel === ".shirone-tool-qsearch" ? rootEl : null;
      },
      getElementById: getEl,
      createElement(tag: string) {
        return makeEl(tag);
      },
      createDocumentFragment() {
        return makeEl("frag");
      },
      createTextNode(text: string) {
        return { textContent: text };
      },
      addEventListener() {},
    },
    window: {
      location: {
        href: `https://isui.ren/tool/qbank-search/${opts.search}`,
        search: opts.search,
      },
      history: {
        replaceState() {},
      },
      addEventListener() {},
      setTimeout,
    },
    fetch: async (url: string) => {
      fetched.push(url);
      return {
        ok: true,
        status: 200,
        async text() {
          return `${sampleLine}\n`;
        },
      };
    },
  };

  const toolJs = fs.readFileSync(path.join(ROOT, "dist/tool.js"), "utf8");
  vm.runInNewContext(toolJs, sandbox);
  return { fetched, getEl };
}

test("web runtime respects ?bank= deep link without clobbering, loader data-* flags, and site-search-hint", async () => {
  const bankCase = runToolJsSmoke({
    dataset: { bankMode: "custom" },
    search: "?bank=math",
    builtinBanks: [{ id: "math", label: "工程数学", url: "./banks/math.jsonl" }],
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(bankCase.fetched, ["./banks/math.jsonl"]);
  assert.equal(bankCase.getEl("site-search-hint")?.hidden, true);

  const disabledCase = runToolJsSmoke({
    dataset: {
      bankMode: "custom",
      srcParam: "off",
      urlForm: "off",
      catalog: "off",
    },
    search: "?src=https://example.com/bank.jsonl",
    hasSearchPanel: true,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(disabledCase.fetched, []);
  assert.equal(disabledCase.getEl("url-load-form")?.hidden, true);
  assert.equal(disabledCase.getEl("catalog-btn")?.hidden, true);
  assert.equal(disabledCase.getEl("src-param-hint")?.hidden, true);
  assert.equal(disabledCase.getEl("site-search-hint")?.hidden, false);

  const defaultCatalogCase = runToolJsSmoke({
    dataset: { bankMode: "custom" },
    search: "",
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(defaultCatalogCase.fetched, ["./subscription.jsonl"]);
  assert.equal(defaultCatalogCase.getEl("url-load-form")?.hidden, false);
  assert.equal(defaultCatalogCase.getEl("src-param-hint")?.hidden, false);
  assert.equal(defaultCatalogCase.getEl("site-search-hint")?.hidden, true);

  // ?q= must populate state.query so runSearch actually filters on boot (not only els.query.value).
  const queryBootCase = runToolJsSmoke({
    dataset: { bankMode: "custom" },
    search: "?src=https://example.com/bank.jsonl&q=不存在的关键词",
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(queryBootCase.fetched, ["https://example.com/bank.jsonl"]);
  assert.equal(queryBootCase.getEl("query")?.value, "不存在的关键词");
  assert.match(queryBootCase.getEl("status-bar")?.textContent ?? "", /0 matches/);
});

test("subscription.jsonl reuses standard qbank-search JSONL schema (zero custom fields) and searches via searchBank", () => {
  const subPath = path.join(ROOT, "subscription.jsonl");
  const raw = fs.readFileSync(subPath, "utf8");
  const { items } = parseBankJsonl(raw);
  assert.equal(items.length, 11);
  assert.ok(Buffer.byteLength(raw, "utf8") < 6000, "subscription.jsonl must stay links-only, zero bank data");
  for (const item of items) {
    assert.equal(typeof item.answer, "string");
    assert.match(item.answer, /^https:\/\/isui\.ren\/repo\/S26-1_202609\/machine\/banks\/.+\.jsonl\.txt$/);
  }

  const circuitRes = searchBank(items, "电路 备考", { mode: "all" });
  assert.equal(circuitRes.results[0]?.item.id, "circuit-theory");
  assert.equal(circuitRes.results[0]?.matchKind, "field-segments");
  assert.equal(
    searchBank(items, "engineering-math", { mode: "all" }).results[0]?.item.id,
    "engineering-math",
  );
  assert.deepEqual(
    searchBank(items, "劳动", { mode: "all" }).results.map((r) => r.item.id),
    ["labor"],
  );
  assert.equal(searchBank(items, "不存在的课程", { mode: "all" }).results.length, 0);

  // CLI itself can query subscription.jsonl directly with zero extra code.
  const cliOut = runCli(["--bank", subPath, "--ids", "电路", "备考"]);
  assert.equal(cliOut.trim().split("\n")[0], "circuit-theory");
});

test("validateJsonlRecord can be imported directly with optional lineno (defaults to 1)", async () => {
  const validObj = {
    id: "ext-0001",
    type: "single",
    question: "1+1=?",
    choices: ["1", "2"],
    answer: [1],
    category: "示例",
  };
  const checked = validateJsonlRecord(validObj);
  assert.equal(checked.id, "ext-0001");
  assert.deepEqual(checked.answer, [1]);
  assert.throws(() => validateJsonlRecord({ ...validObj, extra: true }), /Invalid line 1/);
  assert.throws(() => validateJsonlRecord({ ...validObj, answer: [9] }, 7), /Invalid line 7/);

  const nodeParserMod = await import("../dist-node/parser.js");
  const nodeIndexMod = await import("../dist-node/index.js");
  assert.equal(typeof nodeParserMod.validateJsonlRecord, "function");
  assert.equal(typeof nodeIndexMod.validateJsonlRecord, "function");
  assert.equal(nodeParserMod.validateJsonlRecord(validObj).id, "ext-0001");
  assert.equal(nodeIndexMod.validateJsonlRecord(validObj).id, "ext-0001");
  assert.throws(() => nodeParserMod.validateJsonlRecord({ id: "bad!" }), /Invalid line 1/);
});

test("searchBank still searches rich fields (explanation, review, tags, hints, source) when all items share one category", () => {
  const uniformBank = [
    JSON.stringify({
      id: "uni-0001",
      type: "single",
      question: "题干甲",
      choices: ["A1", "B1"],
      answer: [0],
      category: "电路原理",
      tags: ["基尔霍夫"],
      hints: ["先列节点方程"],
      explanation: "利用欧姆定律直接求解",
      review: "注意参考方向",
      source: "ch01/q1",
    }),
    JSON.stringify({
      id: "uni-0002",
      type: "calc",
      question: "题干乙",
      choices: [],
      answer: "$2\\,\\text{A}$",
      category: "电路原理",
      tags: ["戴维南"],
      explanation: "求开路电压与等效电阻",
    }),
  ].join("\n");

  const { items } = parseBankJsonl(uniformBank);
  assert.equal(searchBank(items, "电路原理").total, 0);
  assert.equal(searchBank(items, "电路原理").categoryIgnored, true);
  assert.equal(searchBank(items, "电路原理", { searchCategory: true }).total, 2);

  const byExp = searchBank(items, "欧姆定律");
  assert.deepEqual(byExp.results.map((r) => r.item.id), ["uni-0001"]);
  assert.equal(byExp.categoryIgnored, true);
  assert.deepEqual(byExp.results[0].hitFields, ["explanation"]);
  assert.deepEqual(byExp.counts, { question: 0, answerOrChoice: 0, category: 0, extra: 1 });

  const byRev = searchBank(items, "参考方向");
  assert.deepEqual(byRev.results.map((r) => r.item.id), ["uni-0001"]);
  assert.deepEqual(byRev.results[0].hitFields, ["review"]);
  assert.deepEqual(byRev.counts, { question: 0, answerOrChoice: 0, category: 0, extra: 1 });

  const byTag = searchBank(items, "基尔霍夫");
  assert.deepEqual(byTag.results.map((r) => r.item.id), ["uni-0001"]);
  assert.deepEqual(byTag.results[0].hitFields, ["tags"]);
  assert.deepEqual(byTag.counts, { question: 0, answerOrChoice: 0, category: 0, extra: 1 });

  const byHint = searchBank(items, "节点方程");
  assert.deepEqual(byHint.results.map((r) => r.item.id), ["uni-0001"]);
  assert.deepEqual(byHint.results[0].hitFields, ["hints"]);
  assert.deepEqual(byHint.counts, { question: 0, answerOrChoice: 0, category: 0, extra: 1 });

  const bySource = searchBank(items, "ch01/q1");
  assert.deepEqual(bySource.results.map((r) => r.item.id), ["uni-0001"]);
  assert.deepEqual(bySource.results[0].hitFields, ["source"]);
  assert.deepEqual(bySource.counts, { question: 0, answerOrChoice: 0, category: 0, extra: 1 });

  // Multi-segment hit inside one explanation classifies as field-segments (not cross-field).
  const byMultiExp = searchBank(items, "欧姆 求解");
  assert.equal(byMultiExp.results[0]?.matchKind, "field-segments");
  assert.deepEqual(byMultiExp.results[0]?.hitFields, ["explanation"]);

  // Legacy PreparedQuestion objects without precomputed _allNoCategory / _tags also keep rich fields searchable and tallied.
  const legacyItems = items.map(
    ({ _allNoCategory: _drop, _hints: _h, _explanation: _e, _review: _r, _source: _s, _tags: _t, ...rest }) => rest,
  );
  const legacyHit = searchBank(legacyItems, "戴维南");
  assert.deepEqual(legacyHit.results.map((r) => r.item.id), ["uni-0002"]);
  assert.deepEqual(legacyHit.results[0].hitFields, ["tags"]);
  assert.deepEqual(legacyHit.counts, { question: 0, answerOrChoice: 0, category: 0, extra: 1 });
});

test("answer sheet UI button, in-memory dynamic collection, KaTeX rendering, jump-back, and print CSS", async () => {
  const distDir = path.join(ROOT, "dist");
  const html = fs.readFileSync(path.join(distDir, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(distDir, "tool.css"), "utf8");
  assert.match(html, /id="answer-sheet"/);
  assert.match(css, /\.shirone-tool-qsearch \.answer-sheet/);
  assert.match(css, /\.shirone-tool-qsearch \.answer-sheet-list/);
  assert.match(css, /\.shirone-tool-qsearch \.answer-sheet-row/);
  assert.match(css, /\.shirone-tool-qsearch \.card\s*\{[^}]*scroll-margin-top:/);
  assert.match(css, /\.shirone-tool-qsearch \.answer-sheet-title\s*\{[^}]*scroll-margin-top:/);
  assert.match(css, /@media print/);
  assert.match(css, /\.shirone-tool-qsearch:has\(\.answer-sheet:not\(\[hidden\]\)\) > :not\(\.answer-sheet\)/);
  assert.match(css, /body:has\(\.shirone-tool-qsearch \.answer-sheet:not\(\[hidden\]\)\) #m3-drawer/);
  assert.equal(css.includes("break-before: page"), false);

  type MockEl = {
    id: string;
    tag: string;
    className: string;
    hidden: boolean;
    value: string;
    textContent: string;
    open: boolean;
    disabled: boolean;
    attrs: Record<string, string>;
    listeners: Record<string, Array<(e?: unknown) => void>>;
    children: MockEl[];
    dataset: Record<string, string>;
    scrolled: number;
    focused: number;
    classList: {
      add: (c: string) => void;
      remove: (c: string) => void;
      toggle: (c: string, force?: boolean) => void;
      contains: (c: string) => boolean;
    };
    addEventListener: (type: string, fn: (e?: unknown) => void) => void;
    setAttribute: (k: string, v: string) => void;
    getAttribute: (k: string) => string | undefined;
    appendChild: (child: MockEl) => MockEl;
    replaceChildren: (...nodes: MockEl[]) => void;
    scrollIntoView: () => void;
    focus: () => void;
    select: () => void;
    closest: () => MockEl;
  };

  const byId = new Map<string, MockEl>();
  const classes = new WeakMap<MockEl, Set<string>>();
  const makeEl = (tag: string, id = ""): MockEl => {
    const classSet = new Set<string>();
    const el: MockEl = {
      id,
      tag,
      className: "",
      hidden: id === "answer-sheet" || id === "site-search-hint" || id === "catalog-btn",
      value: "",
      textContent: "",
      open: false,
      disabled: false,
      attrs: {},
      listeners: {},
      children: [],
      dataset: id === "root" ? { bankMode: "builtin" } : {},
      scrolled: 0,
      focused: 0,
      classList: {
        add(c) {
          classSet.add(c);
        },
        remove(c) {
          classSet.delete(c);
        },
        toggle(c, force) {
          if (force === undefined) {
            if (classSet.has(c)) classSet.delete(c);
            else classSet.add(c);
          } else if (force) classSet.add(c);
          else classSet.delete(c);
        },
        contains(c) {
          return classSet.has(c);
        },
      },
      addEventListener(type, fn) {
        (this.listeners[type] ??= []).push(fn);
      },
      setAttribute(k, v) {
        this.attrs[k] = v;
      },
      getAttribute(k) {
        return this.attrs[k];
      },
      appendChild(child) {
        this.children.push(child);
        if (child.id) byId.set(child.id, child);
        return child;
      },
      replaceChildren(...nodes) {
        this.children = [];
        for (const n of nodes) {
          if (n.tag === "frag") {
            for (const c of n.children) this.appendChild(c);
          } else {
            this.appendChild(n);
          }
        }
      },
      scrollIntoView() {
        this.scrolled += 1;
      },
      focus() {
        this.focused += 1;
      },
      select() {},
      closest() {
        return makeEl("div", `${id}-wrap`);
      },
    };
    classes.set(el, classSet);
    if (id) byId.set(id, el);
    return el;
  };

  const findDeep = (node: MockEl, pred: (n: MockEl) => boolean): MockEl[] => {
    const out: MockEl[] = [];
    if (pred(node)) out.push(node);
    for (const c of node.children) out.push(...findDeep(c, pred));
    return out;
  };

  const bankLines: string[] = [...SAMPLE_LINES];
  for (let i = 6; i <= 55; i += 1) {
    bankLines.push(
      JSON.stringify({
        id: `demo-${String(i).padStart(4, "0")}`,
        type: "single",
        question: `批量题目 ${i}`,
        choices: ["A", "B"],
        answer: [i % 2],
        category: "批量",
      }),
    );
  }
  const bankData = makeEl("script", "bank-data");
  bankData.textContent = bankLines.join("\n");

  const getEl = (id: string) => {
    if (id === "search-panel" || id === "search-toggle" || id === "palette-popover" || id === "builtin-banks") {
      return null;
    }
    if (!byId.has(id)) makeEl("div", id);
    return byId.get(id)!;
  };

  const katexCalls: string[] = [];
  const rootEl = makeEl("div", "root");
  const sandbox = {
    URL,
    URLSearchParams,
    console,
    setTimeout,
    clearTimeout,
    HTMLElement: class HTMLElement {},
    katex: {
      render(tex: string, container: MockEl) {
        katexCalls.push(tex);
        container.textContent = `KATEX(${tex})`;
      },
    },
    document: {
      title: "qbank-search answer sheet test",
      activeElement: null,
      body: makeEl("body", "body"),
      querySelector(sel: string) {
        return sel === ".shirone-tool-qsearch" ? rootEl : null;
      },
      getElementById: (id: string) => {
        if (byId.has(id)) return byId.get(id)!;
        const sheetEl = byId.get("answer-sheet");
        if (sheetEl) {
          const sheetHit = findDeep(sheetEl, (n) => n.id === id)[0];
          if (sheetHit) return sheetHit;
        }
        const resultsEl = byId.get("results");
        if (resultsEl) {
          const cardHit = findDeep(resultsEl, (n) => n.id === id)[0];
          if (cardHit) return cardHit;
        }
        return getEl(id);
      },
      createElement(tag: string) {
        return makeEl(tag);
      },
      createDocumentFragment() {
        return makeEl("frag");
      },
      createTextNode(text: string) {
        const t = makeEl("#text");
        t.textContent = text;
        return t;
      },
      addEventListener() {},
    },
    window: {
      location: { href: "https://isui.ren/tool/qbank-search/", search: "" },
      history: { replaceState() {} },
      addEventListener() {},
      setTimeout,
      print() {},
    },
  };

  const toolJs = fs.readFileSync(path.join(distDir, "tool.js"), "utf8");
  vm.runInNewContext(toolJs, sandbox);

  const displayChips = byId.get("display-chips")!;
  const chipLabels = displayChips.children.map((c) => c.textContent);
  const answerIdx = chipLabels.indexOf("Answers");
  assert.ok(answerIdx >= 0);
  assert.equal(chipLabels[answerIdx + 1], "Answer sheet");

  const sheetBtn = displayChips.children[answerIdx + 1];
  assert.equal(sheetBtn.getAttribute("aria-pressed"), "false");
  assert.equal(byId.get("answer-sheet")!.hidden, true);

  // Open answer sheet: default scope matches visible page (PAGE_SIZE=50), flat list sorted by natural ID (no type split).
  // Scrolls & focuses `#answer-sheet-title` (tabindex="-1"), NOT the outer section container.
  katexCalls.length = 0;
  sheetBtn.listeners.click[0]();
  const sheet = byId.get("answer-sheet")!;
  assert.equal(sheetBtn.getAttribute("aria-pressed"), "true");
  assert.equal(sheet.hidden, false);
  const sheetTitle = findDeep(sheet, (n) => n.id === "answer-sheet-title")[0];
  assert.ok(sheetTitle);
  assert.equal(sheetTitle.getAttribute("tabindex"), "-1");
  assert.equal(sheetTitle.focused, 1);
  assert.equal(sheetTitle.scrolled, 1);
  assert.equal(sheet.scrolled, 0);

  assert.equal(findDeep(sheet, (n) => n.className === "answer-sheet-section-title").length, 0);
  const visRows = findDeep(sheet, (n) => n.className === "answer-sheet-row");
  assert.equal(visRows.length, 50);
  const visIds = visRows.map((r) => findDeep(r, (n) => n.className === "answer-sheet-qid answer-sheet-id-link")[0].textContent);
  assert.equal(visIds[0], "demo-0001");
  assert.equal(visIds[49], "demo-0050");
  assert.ok(katexCalls.includes("-2"));
  assert.ok(katexCalls.includes("2\\,\\text{A}"));

  // Switch scope to all filtered results (55 items).
  const allScopeBtn = findDeep(sheet, (n) => n.getAttribute("data-sheet-scope") === "all")[0];
  assert.ok(allScopeBtn);
  allScopeBtn.listeners.click[0]();
  const allRows = findDeep(sheet, (n) => n.className === "answer-sheet-row");
  assert.equal(allRows.length, 55);

  // Clicking an item past PAGE_SIZE=50 expands results and focuses that card.
  const lateLink = findDeep(sheet, (n) => n.getAttribute("href") === "#qcard-demo-0055")[0];
  assert.ok(lateLink);
  lateLink.listeners.click[0]({ preventDefault() {} });
  const targetCard = findDeep(byId.get("results")!, (n) => n.id === "qcard-demo-0055")[0];
  assert.ok(targetCard);
  assert.equal(targetCard.focused, 1);
  assert.equal(targetCard.scrolled, 1);
  assert.equal(targetCard.classList.contains("card-jump-highlight"), true);

  // Filtering dynamically updates the open answer sheet; clearing restores cleanly with zero stale rows.
  const queryEl = byId.get("query")!;
  queryEl.value = "欧姆定律";
  queryEl.listeners.input[0]();
  const hitRows = findDeep(sheet, (n) => n.className === "answer-sheet-row");
  assert.equal(hitRows.length, 1);
  assert.equal(findDeep(hitRows[0], (n) => n.className === "answer-sheet-qid answer-sheet-id-link")[0].textContent, "demo-0005");

  queryEl.value = "";
  queryEl.listeners.input[0]();
  assert.equal(findDeep(sheet, (n) => n.className === "answer-sheet-row").length, 55);

  // Closing clears and hides the answer sheet.
  sheetBtn.listeners.click[0]();
  assert.equal(sheetBtn.getAttribute("aria-pressed"), "false");
  assert.equal(sheet.hidden, true);
  assert.equal(sheet.children.length, 0);
});

test("shared web/rich.js exports table/image helpers directly for external editors", async () => {
  const richMod = await import("../web/rich.js");
  assert.equal(typeof richMod.appendRichBlock, "function");
  assert.equal(typeof richMod.appendInline, "function");
  assert.equal(typeof richMod.splitTableCells, "function");
  assert.equal(typeof richMod.isTableSeparatorRow, "function");
  assert.equal(typeof richMod.parseTableAlignments, "function");
  assert.equal(typeof richMod.encodeSvgDataUrl, "function");
  assert.equal(typeof richMod.safeImageUrl, "function");
  assert.equal(richMod.isTableSeparatorRow("| --- | :---: | ---: |"), true);
  assert.deepEqual(richMod.splitTableCells("| a\\|b | $|x|$ |"), ["a|b", "$|x|$"]);
  const svgUrl = richMod.encodeSvgDataUrl("<svg><text>(1)</text></svg>");
  assert.equal(svgUrl.includes("("), false);
  assert.equal(svgUrl.includes(")"), false);
  assert.equal(richMod.safeImageUrl(svgUrl), svgUrl);
});

test("stateless host hooks emit qbank:bank-change, qbank:results-rendered, data-qid, and CORS fetch hint", async () => {
  const distDir = path.join(ROOT, "dist");
  const html = fs.readFileSync(path.join(distDir, "index.html"), "utf8");
  const js = fs.readFileSync(path.join(distDir, "tool.js"), "utf8");
  assert.equal(html.includes('id="practice-bar"'), false);
  assert.equal(js.includes("qbank:practice-change"), false);

  type MockEl = {
    id: string;
    tag: string;
    className: string;
    hidden: boolean;
    value: string;
    textContent: string;
    attrs: Record<string, string>;
    listeners: Record<string, Array<(e?: unknown) => void>>;
    children: MockEl[];
    dataset: Record<string, string>;
    classList: {
      add: (c: string) => void;
      remove: (c: string) => void;
      toggle: (c: string, force?: boolean) => void;
      contains: (c: string) => boolean;
    };
    addEventListener: (type: string, fn: (e?: unknown) => void) => void;
    dispatchEvent: (ev: unknown) => boolean;
    setAttribute: (k: string, v: string) => void;
    getAttribute: (k: string) => string | undefined;
    appendChild: (c: MockEl) => MockEl;
    replaceChildren: (...nodes: MockEl[]) => void;
    focus: () => void;
    select: () => void;
    closest: () => MockEl;
  };

  const runHookSmoke = (opts: { bankLines: string[]; dataset?: Record<string, string>; search?: string; fetchImpl?: () => Promise<unknown> }) => {
    const byId = new Map<string, MockEl>();
    const copied: string[] = [];
    const events: Array<{ type: string; bubbles: boolean; detail: Record<string, unknown> }> = [];
    const makeEl = (tag: string, id = ""): MockEl => {
      const el: MockEl = {
        id,
        tag,
        className: "",
        hidden: id === "answer-sheet" || id === "site-search-hint" || id === "catalog-btn",
        value: "",
        textContent: "",
        attrs: {},
        listeners: {},
        children: [],
        dataset: id === "root" ? { bankMode: "builtin", ...(opts.dataset ?? {}) } : {},
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        addEventListener(type, fn) {
          (this.listeners[type] ??= []).push(fn);
        },
        dispatchEvent(ev) {
          const e = ev as { type: string; bubbles: boolean; detail: Record<string, unknown> };
          events.push({ type: e.type, bubbles: e.bubbles, detail: e.detail });
          return true;
        },
        setAttribute(k, v) {
          this.attrs[k] = v;
        },
        getAttribute(k) {
          return this.attrs[k];
        },
        appendChild(c) {
          this.children.push(c);
          return c;
        },
        replaceChildren(...nodes) {
          this.children = [];
          for (const n of nodes) {
            if (n.tag === "frag") this.children.push(...n.children);
            else this.children.push(n);
          }
        },
        focus() {},
        select() {},
        closest: () => makeEl("div", `${id}-wrap`),
      };
      if (id) byId.set(id, el);
      return el;
    };

    const bankData = makeEl("script", "bank-data");
    bankData.textContent = opts.bankLines.join("\n");
    const rootEl = makeEl("div", "root");
    const sandbox = {
      URL,
      URLSearchParams,
      CustomEvent: class CustomEvent {
        type: string;
        bubbles: boolean;
        detail: unknown;
        constructor(type: string, init?: { bubbles?: boolean; detail?: unknown }) {
          this.type = type;
          this.bubbles = Boolean(init?.bubbles);
          this.detail = init?.detail;
        }
      },
      console,
      setTimeout,
      clearTimeout,
      HTMLElement: class HTMLElement {},
      navigator: {
        clipboard: {
          writeText: async (text: string) => {
            copied.push(text);
          },
        },
      },
      document: {
        title: "hooks test",
        activeElement: null,
        body: makeEl("body", "body"),
        querySelector: (sel: string) => (sel === ".shirone-tool-qsearch" ? rootEl : null),
        getElementById: (id: string) => {
          if (id === "search-panel" || id === "search-toggle" || id === "palette-popover" || id === "builtin-banks") {
            return null;
          }
          return byId.get(id) ?? makeEl("div", id);
        },
        createElement: (tag: string) => makeEl(tag),
        createDocumentFragment: () => makeEl("frag"),
        createTextNode: (text: string) => {
          const t = makeEl("#text");
          t.textContent = text;
          return t;
        },
        addEventListener() {},
      },
      window: {
        location: { href: `https://isui.ren/tool/qbank-search/${opts.search ?? ""}`, search: opts.search ?? "" },
        history: { replaceState() {}, state: null },
        addEventListener() {},
        setTimeout,
      },
      fetch: opts.fetchImpl,
    };

    vm.runInNewContext(js, sandbox);
    return { byId, events, copied };
  };

  const h = runHookSmoke({ bankLines: SAMPLE_LINES.slice(0, 2) });
  const bankEv = h.events.find((e) => e.type === "qbank:bank-change")!;
  assert.ok(bankEv);
  assert.equal(bankEv.bubbles, true);
  assert.equal(bankEv.detail.isCatalog, false);
  const items = Array.from(bankEv.detail.items as Array<{ id: string }>);
  assert.deepEqual(items.map((x) => x.id), ["demo-0001", "demo-0002"]);
  assert.equal(typeof bankEv.detail.getJsonl, "function");
  const jsonl = (bankEv.detail.getJsonl as () => string)();
  assert.equal(jsonl.trim().split("\n").length, 2);

  const renderedEv = h.events.find((e) => e.type === "qbank:results-rendered")!;
  assert.ok(renderedEv);
  assert.equal(renderedEv.bubbles, true);
  assert.equal(renderedEv.detail.renderedCount, 2);
  assert.equal(renderedEv.detail.totalCount, 2);

  const cards = h.byId.get("results")!.children;
  assert.deepEqual(cards.map((c) => c.getAttribute("data-qid")), ["demo-0001", "demo-0002"]);

  // Non-catalog card includes native `复制该行 JSONL` button copying a single canonical JSONL line.
  const findButtons = (node: MockEl): MockEl[] => {
    const out: MockEl[] = node.tag === "button" ? [node] : [];
    for (const c of node.children) out.push(...findButtons(c));
    return out;
  };
  const copyJsonlBtn = findButtons(cards[0]).find((b) => b.textContent === "Copy line JSONL");
  assert.ok(copyJsonlBtn);
  assert.equal(copyJsonlBtn.className, "btn btn-sm");
  assert.equal(copyJsonlBtn.getAttribute("aria-label"), "Copy line JSONL for demo-0001");
  copyJsonlBtn.listeners.click[0]();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.copied.length, 1);
  assert.equal(h.copied[0].includes("\n"), false);
  const parsedCopy = JSON.parse(h.copied[0]);
  assert.equal(parsedCopy.id, "demo-0001");
  assert.equal("_all" in parsedCopy, false);
  assert.equal("_question" in parsedCopy, false);

  const corsCase = runHookSmoke({
    bankLines: [],
    dataset: { bankMode: "custom" },
    search: "?src=https://example.com/blocked.jsonl",
    fetchImpl: async () => {
      throw new TypeError("Failed to fetch");
    },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.match(corsCase.byId.get("toast")!.textContent, /CORS/);
});

test("scrollToTarget performs two-stage rAF + ResizeObserver/scrollend correction, cancels cleanly, and never uses __focusAnchorTarget", async () => {
  const distDir = path.join(ROOT, "dist");
  const toolJs = fs.readFileSync(path.join(distDir, "tool.js"), "utf8");
  assert.equal(toolJs.includes("__focusAnchorTarget"), false);
  assert.match(toolJs, /function scrollToTarget\(/);

  type MockEl = {
    id: string;
    tag: string;
    className: string;
    hidden: boolean;
    value: string;
    textContent: string;
    open: boolean;
    disabled: boolean;
    attrs: Record<string, string>;
    listeners: Record<string, Array<(e?: unknown) => void>>;
    children: MockEl[];
    dataset: Record<string, string>;
    scrolled: number;
    focused: number;
    rectTop: number;
    classList: {
      add: (c: string) => void;
      remove: (c: string) => void;
      toggle: (c: string, force?: boolean) => void;
      contains: (c: string) => boolean;
    };
    setAttribute: (k: string, v: string) => void;
    getAttribute: (k: string) => string | null;
    addEventListener: (t: string, fn: (e?: unknown) => void) => void;
    removeEventListener: (t: string, fn: (e?: unknown) => void) => void;
    appendChild: (c: MockEl) => MockEl;
    append: (...cs: MockEl[]) => void;
    replaceChildren: (...cs: MockEl[]) => void;
    scrollIntoView: (opts?: unknown) => void;
    focus: (opts?: unknown) => void;
    getBoundingClientRect: () => { top: number };
    setSelectionRange: () => void;
    select: () => void;
    remove: () => void;
  };

  const byId = new Map<string, MockEl>();
  const makeEl = (tag: string, id = ""): MockEl => {
    const cls = new Set<string>();
    const el: MockEl = {
      id,
      tag,
      className: "",
      hidden: id === "answer-sheet" || id === "clear-btn" || id === "load-more-btn",
      value: id === "mode" ? "all" : "",
      textContent: "",
      open: false,
      disabled: false,
      attrs: {},
      listeners: {},
      children: [],
      dataset: {},
      scrolled: 0,
      focused: 0,
      rectTop: 240,
      classList: {
        add(c) { cls.add(c); el.className = Array.from(cls).join(" "); },
        remove(c) { cls.delete(c); el.className = Array.from(cls).join(" "); },
        toggle(c, f) { const n = f ?? !cls.has(c); if (n) cls.add(c); else cls.delete(c); el.className = Array.from(cls).join(" "); },
        contains(c) { return cls.has(c); },
      },
      setAttribute(k, v) { this.attrs[k] = v; if (k === "id") this.id = v; if (k === "class") { cls.clear(); for (const p of v.split(/\s+/).filter(Boolean)) cls.add(p); } },
      getAttribute(k) { return this.attrs[k] ?? null; },
      addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); },
      removeEventListener(t, fn) { const a = this.listeners[t]; if (!a) return; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); },
      appendChild(c) { this.children.push(c); return c; },
      append(...cs) { for (const c of cs) this.children.push(c); },
      replaceChildren(...cs) { this.children = []; for (const c of cs) { if (c.tag === "frag") this.children.push(...c.children); else this.children.push(c); } },
      scrollIntoView() { this.scrolled += 1; },
      focus() { this.focused += 1; },
      getBoundingClientRect() { return { top: this.rectTop }; },
      setSelectionRange() {},
      select() {},
      remove() {},
    };
    Object.defineProperty(el, "className", {
      get() { return Array.from(cls).join(" "); },
      set(v: string) { cls.clear(); for (const p of v.split(/\s+/).filter(Boolean)) cls.add(p); },
      enumerable: true,
      configurable: true,
    });
    if (id) byId.set(id, el);
    return el;
  };

  const findDeep = (node: MockEl, pred: (n: MockEl) => boolean): MockEl[] => {
    const out: MockEl[] = pred(node) ? [node] : [];
    for (const c of node.children) out.push(...findDeep(c, pred));
    return out;
  };

  const getEl = (id: string) => byId.get(id) ?? makeEl("div", id);
  const bankEl = getEl("bank-data");
  bankEl.textContent = SAMPLE_LINES.slice(0, 2).join("\n");
  const rootEl = makeEl("div");
  rootEl.classList.add("shirone-tool-qsearch");

  const rafQueue = new Map<number, () => void>();
  let nextRaf = 1;
  const cancelledRafs: number[] = [];
  let roDisconnects = 0;
  let lastRoCb: (() => void) | null = null;
  const winListeners = new Map<string, Array<(e?: unknown) => void>>();

  const sandbox = {
    URL,
    Blob,
    console,
    setTimeout,
    clearTimeout,
    ResizeObserver: class {
      cb: () => void;
      constructor(cb: () => void) { this.cb = cb; lastRoCb = cb; }
      observe() {}
      disconnect() { roDisconnects += 1; }
    },
    document: {
      title: "scroll test",
      activeElement: null,
      body: makeEl("body", "body"),
      querySelector: (sel: string) => (sel === ".shirone-tool-qsearch" ? rootEl : null),
      getElementById: (id: string) => {
        if (byId.has(id)) return byId.get(id)!;
        for (const host of [byId.get("answer-sheet"), byId.get("results")]) {
          if (host) {
            const hit = findDeep(host, (n) => n.id === id)[0];
            if (hit) return hit;
          }
        }
        return getEl(id);
      },
      createElement: (tag: string) => makeEl(tag),
      createDocumentFragment: () => makeEl("frag"),
      createTextNode: (text: string) => { const t = makeEl("#text"); t.textContent = text; return t; },
      addEventListener() {},
    },
    window: {
      location: { href: "https://isui.ren/tool/qbank-search/", search: "" },
      history: { replaceState() {} },
      requestAnimationFrame: (cb: () => void) => { const id = nextRaf++; rafQueue.set(id, cb); return id; },
      cancelAnimationFrame: (id: number) => { cancelledRafs.push(id); rafQueue.delete(id); },
      addEventListener: (t: string, fn: (e?: unknown) => void) => { (winListeners.get(t) ?? (winListeners.set(t, []), winListeners.get(t)!)).push(fn); },
      removeEventListener: (t: string, fn: (e?: unknown) => void) => { const a = winListeners.get(t); if (!a) return; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); },
      getComputedStyle: () => ({ scrollMarginTop: "76px" }),
      matchMedia: () => ({ matches: false }),
      setTimeout,
      clearTimeout,
      print() {},
    },
  };

  vm.runInNewContext(toolJs, sandbox);
  const sheetBtn = byId.get("display-chips")!.children.find((c) => c.textContent === "Answer sheet")!;
  sheetBtn.listeners.click[0]();
  // First click schedules rAF; title exists right away, not yet scrolled until layout frame runs.
  const sheetTitle = findDeep(byId.get("answer-sheet")!, (n) => n.id === "answer-sheet-title")[0];
  assert.ok(sheetTitle);
  assert.equal(sheetTitle.scrolled, 0);
  assert.equal(rafQueue.size, 1);

  // Rapid second jump cancels the first pending rAF before it runs.
  const link1 = findDeep(byId.get("answer-sheet")!, (n) => n.getAttribute("href") === "#qcard-demo-0001")[0];
  link1.listeners.click[0]({ preventDefault() {} });
  assert.equal(cancelledRafs.length, 1);
  assert.equal(sheetTitle.scrolled, 0);

  // Run the active rAF frame for card jump -> scrolls & focuses card once.
  const card1 = findDeep(byId.get("results")!, (n) => n.id === "qcard-demo-0001")[0];
  const activeEntry = Array.from(rafQueue.entries())[0];
  rafQueue.delete(activeEntry[0]);
  activeEntry[1]();
  assert.equal(card1.scrolled, 1);
  assert.equal(card1.focused, 1);

  // Simulate content-visibility reflow (drift > 6px from 76px) + ResizeObserver callback -> corrects once.
  card1.rectTop = 260;
  assert.ok(lastRoCb);
  lastRoCb!();
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(card1.scrolled, 2);

  // User manual wheel input disconnects observer and cancels remaining correction window.
  const wheelFns = [...(winListeners.get("wheel") ?? [])];
  assert.ok(wheelFns.length > 0);
  for (const fn of wheelFns) fn({});
  assert.ok(roDisconnects >= 1);
  assert.equal((winListeners.get("scrollend") ?? []).length, 0);
});

test("flat JSON locale packs have full plural-aware coverage and cover every fragment data-i18n* key", async () => {
  const {
    checkSearchLocaleCoverage,
    parseSearchLocaleJson,
  } = await import("../web/i18n.js");

  const enRaw = fs.readFileSync(path.join(ROOT, "locales/en-US.json"), "utf8");
  const zhRaw = fs.readFileSync(path.join(ROOT, "locales/zh-CN.json"), "utf8");
  const enParsed = parseSearchLocaleJson(enRaw, "en-US.json");
  const zhParsed = parseSearchLocaleJson(zhRaw, "zh-CN.json");
  assert.deepEqual(enParsed.warnings, []);
  assert.deepEqual(zhParsed.warnings, []);

  const cov = checkSearchLocaleCoverage(enParsed.messages, zhParsed.messages, "zh-CN");
  assert.deepEqual(cov.missing, []);
  assert.deepEqual(cov.extra, []);
  assert.deepEqual(cov.warnings, []);

  const fragment = fs.readFileSync(path.join(ROOT, "web/fragment.html"), "utf8");
  const keys = new Set<string>();
  for (const m of fragment.matchAll(/\bdata-i18n(?:-(?:html|placeholder|aria-label|title))?="([^"]+)"/g)) {
    keys.add(m[1]);
  }
  assert.ok(keys.size >= 30, `expected >= 30 data-i18n* keys in fragment.html, got ${keys.size}`);
  const missingInEn = [...keys].filter((k) => !Object.prototype.hasOwnProperty.call(enParsed.messages, k));
  assert.deepEqual(missingInEn, []);
});

test("i18n helpers normalize POSIX/BCP 47 tags, build fallback chains, detect duplicate keys, validate strictly, and pluralize", async () => {
  const {
    applySearchI18n,
    checkSearchLocaleCoverage,
    createSearchI18n,
    findDuplicateJsonKeys,
    getSearchFallbackChain,
    normalizeSearchLocale,
    parseSearchLocaleJson,
  } = await import("../web/i18n.js");

  // POSIX & 3-part BCP 47 normalization
  assert.equal(normalizeSearchLocale("en"), "en-US");
  assert.equal(normalizeSearchLocale("zh"), "zh-CN");
  assert.equal(normalizeSearchLocale("zh_CN.UTF-8@hans"), "zh-CN");
  assert.equal(normalizeSearchLocale("zh-hant-tw"), "zh-Hant-TW");
  assert.equal(normalizeSearchLocale("en_GB.UTF-8@euro"), "en-GB");
  assert.equal(normalizeSearchLocale("sr_Latn_RS.UTF-8"), "sr-Latn-RS");
  assert.equal(normalizeSearchLocale(""), "en-US");
  assert.equal(normalizeSearchLocale("C"), "en-US");

  // Fallback chain
  assert.deepEqual(getSearchFallbackChain("en-US"), ["en-US"]);
  assert.deepEqual(getSearchFallbackChain("en-GB"), ["en-GB", "en", "en-US"]);
  assert.deepEqual(getSearchFallbackChain("zh-Hant-TW"), ["zh-Hant-TW", "zh-Hant", "zh", "zh-CN", "en-US"]);
  assert.deepEqual(getSearchFallbackChain("zh-CN"), ["zh-CN", "zh", "en-US"]);
  assert.deepEqual(getSearchFallbackChain("fr-FR"), ["fr-FR", "fr", "en-US"]);
  assert.deepEqual(getSearchFallbackChain("fr-CA"), ["fr-CA", "fr", "en-US"]);

  // Duplicate key scanner (respects escapes, nested objects, strings containing braces/colons)
  assert.deepEqual(findDuplicateJsonKeys('{"a":"1","b":"{\\"a\\":2}","nested":{"k":1,"k":2}}'), []);
  assert.deepEqual(findDuplicateJsonKeys('{"a":"1","b":"2","a":"3"}'), ["a"]);
  assert.deepEqual(findDuplicateJsonKeys('{"\\u0061":"1","a":"2"}'), ["a"]);

  // Strict JSON parser
  assert.throws(() => parseSearchLocaleJson("{invalid", "bad.json"), SyntaxError);
  assert.throws(() => parseSearchLocaleJson("[]", "arr.json"), TypeError);
  assert.throws(() => parseSearchLocaleJson("null", "null.json"), TypeError);
  assert.throws(() => parseSearchLocaleJson('"str"', "str.json"), TypeError);
  assert.throws(() => parseSearchLocaleJson('{"":"empty"}', "empty.json"), TypeError);
  assert.throws(() => parseSearchLocaleJson('{"   ":"ws"}', "ws.json"), TypeError);
  assert.throws(() => parseSearchLocaleJson('{"n":123}', "num.json"), TypeError);
  assert.throws(() => parseSearchLocaleJson('{"nested":{"a":"b"}}', "nested.json"), TypeError);
  const dupWarnings: string[] = [];
  const dupParsed = parseSearchLocaleJson('{"k":"first","k":"second"}', "dup.json", (m: string) => dupWarnings.push(m));
  assert.equal(dupParsed.messages.k, "second");
  assert.equal(dupWarnings.length, 1);
  assert.match(dupWarnings[0], /duplicate key "k"/);

  // Finding #10: trimmed-key duplicate collisions warn; exact duplicates are not double-logged
  const trimWarnings: string[] = [];
  const trimParsed = parseSearchLocaleJson('{"k":"first"," k ":"second"}', "trim.json", (m: string) => trimWarnings.push(m));
  assert.equal(trimParsed.messages.k, "second");
  assert.equal(trimWarnings.length, 1);
  assert.match(trimWarnings[0], /duplicate key "k"/);

  const exactAndTrimWarnings: string[] = [];
  const exactAndTrimParsed = parseSearchLocaleJson('{"k":"first","k":"second"," k ":"third"}', "both.json", (m: string) => exactAndTrimWarnings.push(m));
  assert.equal(exactAndTrimParsed.messages.k, "third");
  assert.equal(exactAndTrimWarnings.length, 2);

  // Finding #11: single-pass variable interpolation & skipping undefined/null/inherited properties
  const interpI18n = createSearchI18n({
    lang: "en-US",
    baseMessages: { msg: "{a} {b} {c} {d} {toString}" },
    warn: () => {},
  });
  assert.equal(
    interpI18n.t("msg", { a: "{b}", b: "B", c: undefined, d: null }),
    "{b} B {c} {d} {toString}",
  );

  // Plural-aware coverage checks
  const base = {
    hello: "Hello",
    "items.one": "{count} item",
    "items.other": "{count} items",
  };
  const zhOk = checkSearchLocaleCoverage(base, { hello: "你好", "items.other": "{count} 项" }, "zh-CN");
  assert.deepEqual(zhOk.missing, []);
  assert.deepEqual(zhOk.extra, []);
  const enMiss = checkSearchLocaleCoverage(base, { hello: "Hi", "items.other": "{count} items", bogus: "x", "items.few": "y" }, "en-US");
  assert.deepEqual(enMiss.missing, ["items.one"]);
  assert.deepEqual(enMiss.extra.sort(), ["bogus", "items.few"]);
  const ruOk = checkSearchLocaleCoverage(
    base,
    {
      hello: "Привет",
      "items.one": "{count} шт",
      "items.few": "{count} шт",
      "items.many": "{count} шт",
      "items.other": "{count} шт",
    },
    "ru",
  );
  assert.deepEqual(ruOk.missing, []);
  assert.deepEqual(ruOk.extra, []);

  // Intl.PluralRules selection in en-US (1 vs 2) and zh-CN (1 vs 2)
  const enMessages = parseSearchLocaleJson(fs.readFileSync(path.join(ROOT, "locales/en-US.json"), "utf8"), "en-US.json").messages;
  const zhRaw = fs.readFileSync(path.join(ROOT, "locales/zh-CN.json"), "utf8");
  const enI18n = createSearchI18n({ lang: "en-US", baseMessages: enMessages, warn: () => {} });
  assert.equal(enI18n.t("bank.count", { count: 1 }), "1 item");
  assert.equal(enI18n.t("bank.count", { count: 2 }), "2 items");
  assert.equal(enI18n.t("bank.count", { count: 0 }), "0 items");
  assert.equal(enI18n.t("bank.catalogCount", { count: 1 }), "1 entry");
  assert.equal(enI18n.t("bank.catalogCount", { count: 3 }), "3 entries");
  assert.equal(enI18n.t("sheet.countAll", { count: 1 }), "1 item");
  assert.equal(enI18n.t("sheet.countAll", { count: 5 }), "5 items");
  assert.equal(enI18n.t("bank.exportedAnki", { count: 1, name: "a.txt" }), "Exported 1 item to a.txt");
  assert.equal(enI18n.t("bank.exportedAnki", { count: 4, name: "a.txt" }), "Exported 4 items to a.txt");
  assert.equal(enI18n.t("search.hitSummary", { count: 1, note: "", breakdown: "" }), "1 match");
  assert.equal(enI18n.t("search.hitSummary", { count: 2, note: "", breakdown: "" }), "2 matches");

  const zhI18n = createSearchI18n({ lang: "zh-CN", baseMessages: enMessages, localeJson: zhRaw, warn: () => {} });
  assert.deepEqual(zhI18n.warnings, []);
  assert.equal(zhI18n.t("bank.count", { count: 1 }), "共 1 题");
  assert.equal(zhI18n.t("bank.count", { count: 2 }), "共 2 题");
  assert.equal(zhI18n.t("bank.catalogCount", { count: 1 }), "1 条");
  assert.equal(zhI18n.t("bank.catalogCount", { count: 2 }), "2 条");
  assert.equal(zhI18n.t("sheet.countAll", { count: 1 }), "共 1 题");
  assert.equal(zhI18n.t("bank.exportedAnki", { count: 1, name: "a.txt" }), "已导出 1 题：a.txt");
  assert.equal(zhI18n.t("search.hitSummary", { count: 1, note: "", breakdown: "" }), "命中 1 题");

  // applySearchI18n updates textContent, innerHTML, placeholder, aria-label, and title
  const mkNode = (attrs: Record<string, string>) => {
    const outAttrs: Record<string, string> = {};
    return {
      textContent: "",
      innerHTML: "",
      getAttribute: (k: string) => attrs[k] ?? null,
      setAttribute: (k: string, v: string) => { outAttrs[k] = v; },
      outAttrs,
    };
  };
  const nText = mkNode({ "data-i18n": "ui.importBtn" });
  const nHtml = mkNode({ "data-i18n-html": "ui.specCategoryDescHtml" });
  const nPh = mkNode({ "data-i18n-placeholder": "ui.queryPlaceholder" });
  const nAria = mkNode({ "data-i18n-aria-label": "ui.urlFormAria" });
  const nTitle = mkNode({ "data-i18n-title": "ui.clearBtn" });
  const map: Record<string, ReturnType<typeof mkNode>[]> = {
    "[data-i18n]": [nText],
    "[data-i18n-html]": [nHtml],
    "[data-i18n-placeholder]": [nPh],
    "[data-i18n-aria-label]": [nAria],
    "[data-i18n-title]": [nTitle],
  };
  applySearchI18n({ querySelectorAll: (sel: string) => map[sel] ?? [] }, zhI18n.t);
  assert.equal(nText.textContent, "导入 (.jsonl / .jsonl.txt)");
  assert.match(nHtml.innerHTML, /类别字符串/);
  assert.equal(nPh.outAttrs.placeholder, "按题号、关键词或空格分隔多词检索");
  assert.equal(nAria.outAttrs["aria-label"], "从链接载入题库");
  assert.equal(nTitle.outAttrs.title, "清除");
});

test("build --lang zh-CN localizes static fragment HTML at build time and restores default en-US", () => {
  const buildScript = path.join(ROOT, "scripts/build.ts");
  const distHtmlPath = path.join(ROOT, "dist/index.html");
  const distJsPath = path.join(ROOT, "dist/tool.js");
  try {
    execFileSync(process.execPath, [buildScript, "--lang", "zh-CN"], { cwd: ROOT, stdio: "pipe" });
    const zhHtml = fs.readFileSync(distHtmlPath, "utf8");
    const zhJs = fs.readFileSync(distJsPath, "utf8");
    assert.match(zhHtml, /<html[^>]*\blang="zh-CN"/);
    assert.match(zhHtml, /globalThis\.QBANK_SEARCH_LOCALE=/);
    assert.match(zhJs, /globalThis\.__QBANK_SEARCH_BASE_EN_US__/);
    assert.match(zhHtml, /导入 \(\.jsonl \/ \.jsonl\.txt\)/);
    assert.match(zhHtml, /松开以在本地载入 UTF-8 JSONL 题库/);
    assert.match(zhHtml, /从链接载入题库/);
    assert.equal(zhHtml.includes("Import (.jsonl / .jsonl.txt)"), false);
    assert.equal(zhHtml.includes("Drop to load UTF-8 JSONL bank locally"), false);
    assert.equal(zhHtml.includes("JSONL format spec &amp; examples"), false);
    assert.equal(zhHtml.includes("Search by ID, keyword, or space-separated terms"), false);
    // Canonical example data keeps ["正确","错误"] untouched
    assert.match(zhHtml, /\[\\"正确\\",\\"错误\\"\]|\["正确","错误"\]/);
  } finally {
    execFileSync(process.execPath, [buildScript], { cwd: ROOT, stdio: "pipe" });
  }
  const enHtml = fs.readFileSync(distHtmlPath, "utf8");
  assert.match(enHtml, /<html[^>]*\blang="en-US"/);
  assert.match(enHtml, /Import \(\.jsonl \/ \.jsonl\.txt\)/);
  assert.equal(enHtml.includes("globalThis.QBANK_SEARCH_LOCALE="), false);
});

test("build --locale splits shell/reader keys from tool messages and preserves $$ in localized HTML attributes", () => {
  const buildScript = path.join(ROOT, "scripts/build.ts");
  const distHtmlPath = path.join(ROOT, "dist/index.html");
  const enMessages = JSON.parse(fs.readFileSync(path.join(ROOT, "locales/en-US.json"), "utf8"));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "qsearch-locale-"));
  const customLocalePath = path.join(tmpDir, "custom.json");
  const customLocale = {
    ...enMessages,
    "ui.queryPlaceholder": "Price $$5 and $& literal",
    "shell.skipLink": "Skip shell",
    expandAll: "Expand",
    collapseAll: "Collapse",
    copied: "Copied!",
    copyFailed: "Copy failed!",
    moduleContent: "Content",
    moduleShell: "Shell",
    moduleJs: "JS",
    listSep: ", ",
    detailOpen: "Open",
    detailClose: "Close",
    staleMessage: "Stale",
    showAnswers: "Show answers",
    hideAnswers: "Hide answers",
    answerCount: "{count} answers",
    "answerCount.one": "{count} answer",
    "answerCount.other": "{count} answers",
    answerMenuLabel: "Answer menu",
    answerHidden: "Hidden",
    answerCollapsed: "Collapsed",
    answerExpanded: "Expanded",
    hueLabel: "Hue",
  };
  fs.writeFileSync(customLocalePath, JSON.stringify(customLocale), "utf8");

  try {
    const out = execFileSync(process.execPath, [buildScript, "--lang", "en-GB", "--locale", customLocalePath], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    assert.ok(out.includes("Built qbank-search"));
    const html = fs.readFileSync(distHtmlPath, "utf8");
    // Finding #6: $$ and $& must remain literal in HTML attributes (no replacement pattern mangling)
    assert.match(html, /placeholder="Price \$\$5 and \$&amp; literal"/);
    // Finding #1: shell.* and all unprefixed shirone-reader keys + answerCount.* plurals must NOT leak into toolMessages
    const bootMatch = /globalThis\.QBANK_SEARCH_LOCALE=(\{.*?\});<\/script>/.exec(html);
    assert.ok(bootMatch);
    const bootPayload = JSON.parse(bootMatch[1]);
    const toolMsgs = JSON.parse(bootPayload.localeJson);
    assert.equal(toolMsgs["ui.queryPlaceholder"], "Price $$5 and $& literal");
    for (const shellKey of [
      "shell.skipLink",
      "expandAll",
      "collapseAll",
      "copied",
      "copyFailed",
      "moduleContent",
      "moduleShell",
      "moduleJs",
      "listSep",
      "detailOpen",
      "detailClose",
      "staleMessage",
      "showAnswers",
      "hideAnswers",
      "answerCount",
      "answerCount.one",
      "answerCount.other",
      "answerMenuLabel",
      "answerHidden",
      "answerCollapsed",
      "answerExpanded",
      "hueLabel",
    ]) {
      assert.equal(Object.prototype.hasOwnProperty.call(toolMsgs, shellKey), false, `expected ${shellKey} to be split out of toolMessages`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    execFileSync(process.execPath, [buildScript], { cwd: ROOT, stdio: "pipe" });
  }
});

test("web/rich.js localizes blocked image and table aria-label via optional opts.t with English fallback", async () => {
  const { makeImageEl, buildTableEl } = await import("../web/rich.js");
  const prevDoc = globalThis.document;
  const makeNode = (tag: string) => ({
    tag,
    className: "",
    textContent: "",
    attrs: {} as Record<string, string>,
    children: [] as unknown[],
    setAttribute(k: string, v: string) {
      this.attrs[k] = v;
    },
    getAttribute(k: string) {
      return this.attrs[k];
    },
    appendChild(child: unknown) {
      this.children.push(child);
      return child;
    },
  });
  (globalThis as Record<string, unknown>).document = {
    createElement: (tag: string) => makeNode(tag),
    createTextNode: (text: string) => ({ textContent: text }),
  };
  try {
    // Default English fallback when opts.t is omitted
    const imgDefault = makeImageEl("javascript:alert(1)", "", true);
    assert.equal(imgDefault.textContent, "[Blocked unsafe image]");
    const imgAltDefault = makeImageEl("javascript:alert(1)", "diag", true);
    assert.equal(imgAltDefault.textContent, "[Blocked unsafe image: diag]");
    const tableDefault = buildTableEl("| a | b |", "| --- | --- |", ["| 1 | 2 |"]);
    assert.equal(tableDefault.getAttribute("aria-label"), "Question table");

    // Localized via opts.t
    const tMock = (key: string, vars?: Record<string, unknown>) => {
      if (key === "card.blockedImage") return "[已拦截不安全图片]";
      if (key === "card.blockedImageAlt") return `[已拦截不安全图片: ${vars?.alt}]`;
      if (key === "card.tableAria") return "题目表格";
      return key;
    };
    const imgLoc = makeImageEl("javascript:alert(1)", "", true, { t: tMock });
    assert.equal(imgLoc.textContent, "[已拦截不安全图片]");
    const imgAltLoc = makeImageEl("javascript:alert(1)", "电路图", true, { t: tMock });
    assert.equal(imgAltLoc.textContent, "[已拦截不安全图片: 电路图]");
    const tableLoc = buildTableEl("| a | b |", "| --- | --- |", ["| 1 | 2 |"], { t: tMock });
    assert.equal(tableLoc.getAttribute("aria-label"), "题目表格");
  } finally {
    (globalThis as Record<string, unknown>).document = prevDoc;
  }
});
