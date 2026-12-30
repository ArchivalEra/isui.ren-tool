import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  isSubjectiveType,
  normalizeText,
  normalizeWithMap,
  parseBankJsonl,
  searchBank,
  stripImageUrls,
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
  assert.deepEqual(byId.results[0].hitFields, ["题号"]);

  const byExplanation = searchBank(items, "欧姆定律");
  assert.equal(byExplanation.total, 1);
  assert.equal(byExplanation.results[0].item.id, "demo-0005");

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
  assert.match(js, /打开此题库/);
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
  assert.match(html, /不解析自由文本题库/);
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
  assert.match(css, /qbank-lightbox/);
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
