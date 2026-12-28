/* アプリが 読みあげる 文を ぜんぶ 集める（録音づくりの 1歩め）。

   集める:  node scripts/collect-voice.mjs 出力.json     → 続けて scripts/build-voice.py
   検査:    node scripts/collect-voice.mjs --check       → 録音が ない 決まった文を 数える

   本物の js/app.js を ブラウザで 動かして speechParts() の 結果を 使うので、画面と ずれない。
   算数は 数字が 毎回 かわるため、問題文の うち よく 出る ものだけ（MATH_TOP 文ずつ）。 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire("/opt/node22/lib/node_modules/");
const { chromium } = require("playwright");
const MATH_TOP = { g1: 1100, g5: 1400 };

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const srv = http.createServer((q, r) => {
  const f = path.join(root, q.url === "/" ? "index.html" : q.url.split("?")[0]);
  if (!fs.existsSync(f)) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream" }); r.end(fs.readFileSync(f));
}).listen(0);
const browser = await chromium.launch();
const page = await (await browser.newContext({ serviceWorkers: "block" })).newPage();
await page.goto(`http://localhost:${srv.address().port}/`);
const literals = [...fs.readFileSync(path.join(root, "js/app.js"), "utf8").matchAll(/"([^"\n]*[。！？])"/g)].map(m => m[1]);
const out = await page.evaluate(({ literals, top }) => {
  const fixed = {}, math = [];   // fixed: 文 → もとの 文（読みの 検査用）
  const add = (t) => speechParts(t).forEach(x => { if (!x.en) fixed[x.text] = fixed[x.text] || t; });
  literals.concat(PRAISE_OK, PRAISE_NG, ["文章題。"]).forEach(add);
  for (const g of ["g1", "g5"]) {
    state.grade = g;
    const bank = [...Object.entries(DATA[g]).flatMap(([s, a]) => a.map(x => ({ ...x, subj: s }))), ...WINTER_BANK[g].map(x => ({ ...x, subj: x.s }))];
    for (const q of bank) {
      add(toReadable(q));
      add(explainReadable("", q.answer, "", explainFor(q, q.subj)));
      for (const c of q.choices) {
        add(choiceReadable(c));
        const h = c !== q.answer && choiceMistake(q, c, q.subj);
        if (h) add(explainReadable("", q.answer, h, ""));
      }
    }
    for (const s of WRITING_SETS[g]) for (const c of s.chars) add(c.yomi || c.c);
    const n = {};
    for (const d of ["easy", "normal", "hard"]) for (let i = 0; i < 700; i++) for (const q of generateMathSet(g, 20, d))
      for (const x of speechParts(toReadable(q))) if (!x.en) n[x.text] = (n[x.text] || 0) + 1;
    math.push(...Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, top[g]).map(x => x[0]));
  }
  const all = [...new Set([...Object.keys(fixed), ...math])];
  return { fixed: Object.keys(fixed).map(t => ({ key: voiceKey(t), text: t })), all: all.map(t => ({ key: voiceKey(t), text: t })) };
}, { literals, top: MATH_TOP });
await browser.close(); srv.close();
if (new Set(out.all.map(x => x.key)).size !== out.all.length) throw new Error("ファイル名が ぶつかった");
if (process.argv[2] === "--check") {
  const miss = out.fixed.filter(x => !fs.existsSync(path.join(root, "voice", x.key + ".mp3")));
  console.log(`決まった文 ${out.fixed.length} のうち 録音なし ${miss.length}`, miss.slice(0, 10).map(x => x.text));
  process.exit(miss.length ? 1 : 0);
}
fs.writeFileSync(process.argv[2], JSON.stringify(out.all));
console.log(`決まった文 ${out.fixed.length} ／ ぜんぶ ${out.all.length} 文 ／ ${out.all.reduce((s, x) => s + x.text.length, 0)} 文字`);
