/* アプリが 読みあげる 文を ぜんぶ 集める（録音づくりの 1歩め）。

   集める:  node scripts/collect-voice.mjs 出力.json     → 続けて scripts/build-voice.py
   検査:    node scripts/collect-voice.mjs --check       → 録音が ない 決まった文を 数える

   本物の js/app.js を ブラウザで 動かして speechParts() の 結果を 使うので、画面と ずれない。
   算数は 数字が 毎回 かわるため、よく 出る 問題文・解説（MATH_TOP 文ずつ）だけ 文ごと、
   のこりは 部品（voiceUnits）に して ぜんぶ 集める。出力の unit:true が 部品（key は "+" つきの 名前）。
   検査では 算数を たくさん 作って、録音だけで 読めない 文が 1つも ない ことも 見る。 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire("/opt/node22/lib/node_modules/");
const { chromium } = require("playwright");
const MATH_TOP = { g1: 1100, g5: 1400 }, WHY_TOP = { g1: 700, g5: 1100 };
const check = process.argv[2] === "--check", SECONDS = check ? 8 : 40;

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
const out = await page.evaluate(({ literals, top, whyTop, seconds }) => {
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
  }
  // 算数：問題文と かいせつ（まちがいの ヒントも）。units = 部品
  const units = new Set(), bad = new Set(); let made = 0;
  for (const g of ["g1", "g5"]) {
    state.grade = g;
    const nq = {}, nw = {}, seen = new Set(), end = Date.now() + seconds * 500;
    const see = (n, t) => { for (const x of speechParts(t)) if (!x.en) { n[x.text] = (n[x.text] || 0) + 1; } };
    for (let i = 0; Date.now() < end; i++) for (const d of ["easy", "normal", "hard"]) for (const q of generateMathSet(g, 40, d).concat(winterMath(g, 5, d))) {
      const id = `${q.prompt}|${q.q}|${q.why}`;
      if (i >= 400 && seen.has(id)) continue;        // はじめの 400回は 出やすさも 数える
      seen.add(id); made++;
      const a = +q.answer, v = (q.q.match(/^([\d, ]+) の/) || ["", "0"])[1].split(",").reduce((x, y) => x + +y, 0), yen = q.q.match(/^(\d+)円が (\d+)こ/);
      const wrong = isNaN(a) ? [] : [a + 10, a - 10, a + 1, a - 1, a + 2, a * 2, a * 10, v, yen ? +yen[1] + +yen[2] : a + 3];
      const nums = (q.q.match(/\d+/g) || []).map(Number);
      if (nums.length > 1) wrong.push(nums[0] + nums[1], Math.abs(nums[0] - nums[1]), nums[0] * nums[1], nums.reduce((x, y) => x + y));
      see(nq, toReadable(q));
      see(nw, explainReadable("", q.answer, "", explainFor(q, "math")));
      for (const h of new Set(wrong.concat(q.choices || []).map(w => mathMistake(q, w)).filter(Boolean))) see(nw, explainReadable("", q.answer, h, ""));
    }
    const best = (n, k) => Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, k).map(x => x[0]);
    math.push(...Object.keys({ ...nq, ...nw }).filter(t => VOICE_CLIPS.has(voiceKey(t))));   // もう ある 録音は つかいつづける
    math.push(...best(nq, top[g]), ...best(nw, whyTop[g]));
    for (const t of Object.keys({ ...nq, ...nw })) {
      voiceUnits(t).forEach(u => units.add(u));
      if (!partKeys({ text: t }).every(k => VOICE_CLIPS.has(k))) bad.add(t);
    }
  }
  for (let i = 0; i < 1000; i++) units.add(`${i}。`);                      // くみあわせで 出る 数は もれなく
  for (let i = 1000; i <= 40000; i += 1000) { units.add(`${i}`); units.add(`${i}。`); }
  for (let i = 0; i < 100; i++) { units.add(`${i}てん`); units.add(`〔${String(i).padStart(2, "0")}〕。`); }
  const all = [...new Set([...Object.keys(fixed), ...math])];
  return { fixed: Object.keys(fixed).map(t => ({ key: voiceKey(t), text: t })), all: all.map(t => ({ key: voiceKey(t), text: t })).concat([...units].map(t => ({ key: voiceKey("+" + t), text: t, unit: true }))), bad: [...bad], made };
}, { literals, top: MATH_TOP, whyTop: WHY_TOP, seconds: SECONDS });
await browser.close(); srv.close();
if (new Set(out.all.map(x => x.key)).size !== out.all.length) throw new Error("ファイル名が ぶつかった");
if (check) {
  const miss = out.fixed.filter(x => !fs.existsSync(path.join(root, "voice", x.key + ".mp3")));
  console.log(`決まった文 ${out.fixed.length} のうち 録音なし ${miss.length}`, miss.slice(0, 10).map(x => x.text));
  console.log(`算数 ${out.made}問の 問題と 解説のうち 録音だけで 読めない 文 ${out.bad.length}`, out.bad.slice(0, 10));
  process.exit(miss.length || out.bad.length ? 1 : 0);
}
fs.writeFileSync(process.argv[2], JSON.stringify(out.all));
console.log(`決まった文 ${out.fixed.length} ／ ぜんぶ ${out.all.length} 文 ／ ${out.all.reduce((s, x) => s + x.text.length, 0)} 文字`);
