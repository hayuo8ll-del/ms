/* たまくずしのシミュレーションを Node で検算する。実行: node scripts/test-tama.mjs
   --balance を付けると、ボットの成績分布（難易度調整用）を詳しく出す。 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, "tama", f), "utf8");
const T = new Function(read("js/core.js") + "\n;" + read("js/world.js") + "\n;return T;")();
const C = T.Cfg, W = T.World;

let failed = 0;
const ok = (name, cond, detail) => {
  if (!cond) failed++;
  console.log(`  ${cond ? "\x1b[32m✓" : "\x1b[31m✗"}\x1b[0m ${name}${detail !== undefined ? "  → " + detail : ""}`);
};
const section = (t) => console.log(`\n\x1b[1m${t}\x1b[0m`);
const finish = (w, check) => { while (w.phase === "shoot") { W.step(w); if (check) check(w); } };
const empty = (up) => { const w = W.create(1, "ramune"); w.cells.fill(null); w.up = up || {}; w.balls = 1; return w; };
const put = (w, c, r, hp, k) => { w.cells[r * C.COLS + c] = { k: k || "block", hp, max: hp }; };
const at = (w, c, r) => w.cells[r * C.COLS + c];

/* 人の腕前のかわり：tries 通りの角度を頭の中で試して、いちばんましなものを撃つ */
function bot(seed, ballId, tries, limit, check) {
  const w = W.create(seed, ballId), r = { rs: seed ^ 0x5bd1e995 };
  let ticks = 0;
  while (w.phase !== "over" && w.round < limit) {
    if (w.phase === "choose") { W.choose(w, T.rand(r) * w.choices.length | 0); continue; }
    const s = W.save(w);
    let best = -1, ang = -Math.PI / 2;
    for (let i = 0; i < tries; i++) {
      const a = -.2 - T.rand(r) * (Math.PI - .4), q = W.restore(s);
      W.shoot(q, a); finish(q);
      let v = q.score / 10 + q.balls * 4 + (q.phase === "over" ? -1e6 : 1e4);
      q.cells.forEach((b, k) => { if (b) v -= b.hp * (k / C.COLS | 0) / 10; });
      if (best === -1 || v > best) { best = v; ang = a; }
    }
    W.shoot(w, ang); finish(w, check);
    ticks += w.t;
    if (check) check(w);
  }
  return { w, ticks };
}

section("1. 決定性と途中保存");
{
  const a = bot(7, "konpei", 1, 40).w, b = bot(7, "konpei", 1, 40).w;
  ok("同じシード・同じ角度なら同じ結果", a.score === b.score && a.rs === b.rs && a.round === b.round);
  const w = W.create(3, "shabon");
  let same = true;
  for (let i = 0; i < 25 && w.phase !== "over"; i++) {
    if (w.phase === "choose") { W.choose(w, 0); continue; }
    const q = W.restore(JSON.parse(JSON.stringify(W.save(w))));
    W.shoot(w, -1.1 - i * .05); finish(w);
    W.shoot(q, -1.1 - i * .05); finish(q);
    if (JSON.stringify(W.save(w)) !== JSON.stringify(W.save(q))) same = false;
  }
  ok("保存→再開しても続きがまったく同じ", same);
  W.shoot(w, -1);
  ok("発射中は保存しない（発射前の保存が残る）", w.phase === "over" || W.save(w) === null);
  const good = W.save(W.create(1, "ramune"));
  const bad = [null, {}, [], { ...good, cells: [] }, { ...good, balls: "x" }, { ...good, up: { nope: 1 } },
    { ...good, phase: "choose", choices: null }, { ...good, cells: good.cells.map(() => ["?", 1, 1]) }, { ...good, sx: NaN }];
  ok("壊れた保存は null になる（落ちない）", bad.every((x) => W.restore(x) === null));
}

section("2. 物理");
{
  let bad = 0, embedded = 0, slow = 0, longest = 0, turns = 0, cut = 0;
  for (let s = 0; s < 12; s++) bot(s * 97 + 1, T.Balls.list[s % 6].id, 1, 60, (w) => {
    if (w.phase !== "shoot") { turns++; if (w.drop) cut++; }
    longest = Math.max(longest, w.t);
    for (const b of w.live) {
      if (!(b.x >= C.R - 1 && b.x <= C.W - C.R + 1 && b.y >= C.R - 1 && b.y <= C.H - C.R + 1)) bad++;
      if (Math.abs(Math.hypot(b.vx, b.vy) - C.SPEED) > 1e-6) slow++;
      const q = at(w, b.x / C.S | 0, b.y / C.S | 0);
      if (!w.drop && q && q.k !== "ball" && !b.p && b.thru < 0) embedded++;
    }
  });
  ok("玉が盤の外に出ない・NaN にならない", bad === 0, bad);
  ok("速さが変わらない", slow === 0, slow);
  ok("玉がブロックに埋まらない", embedded === 0, embedded);
  ok("閉じ込められて落とすのはまれ（5% 未満）", cut < turns * .05, `${cut}/${turns}手、最長 ${(longest / 60).toFixed(1)}秒`);

  // 終盤（100 段・玉 250 個）でも、働いている玉を途中で打ち切らない
  let late = 0, lost = 0, worst = 0;
  for (let s = 0; s < 24; s++) {
    const w = W.create(s, "ramune"), r = { rs: s };
    w.round = 100; w.balls = 250; w.up = { power: 5, crit: 2, pierce: s % 3 };
    for (let i = 7; i < 56; i++) if (T.rand(r) < .6) { const hp = Math.ceil(T.rand(r) * W.baseHp(95)); w.cells[i] = { k: "block", hp, max: hp }; }
    W.shoot(w, -.3 - T.rand(r) * 2.5);
    let before = 0;
    finish(w, (q) => {
      // 最後の 1 ティックで 大勢の玉が一度に消えたら打ち切り
      if (q.phase !== "shoot" && before > 6) lost++;
      before = q.live.length + q.left;
      if (q.drop && !q.seen) { q.seen = true; late++; }
    });
    worst = Math.max(worst, w.t);
  }
  ok("100 段でも玉が落ち切るまで終わらない", lost === 0 && late <= 2, `すり抜け落下 ${late}/24手、最長 ${(worst / 60).toFixed(0)}秒（等速）`);
  {
    // 完全に閉じ込められた玉も、消えずに床まで落ちて手が終わる
    const w = empty();
    for (let c = 0; c < 7; c++) put(w, c, 1, 1e9);
    W.shoot(w, -Math.PI / 2); W.step(w);
    Object.assign(w.live[0], { x: 175, y: 20, vx: 6, vy: 8 });
    let floor = 0;
    finish(w, (q) => { if (q.live[0]) floor = q.live[0].y; });
    ok("閉じ込められた玉は床まで落ちてから終わる", w.phase === "aim" && floor > C.H - 25, w.t + "ティック");
  }

  // 平らに並んだブロックの下面は鏡のように跳ね返る（継ぎ目で乱れない）
  let seam = 0;
  for (let i = 0; i < 200; i++) {
    const w = empty();
    for (let c = 0; c < 7; c++) put(w, c, 3, 1e9);
    const a = -.5 - i * .0107;
    W.shoot(w, a); W.step(w);
    const vy = w.live[0].vy;
    while (w.phase === "shoot" && w.live[0] && w.live[0].vy < 0) W.step(w);
    if (w.live[0] && Math.abs(w.live[0].vy + vy) > 1e-6) seam++;
  }
  ok("ブロックの継ぎ目で跳ね返りが乱れない", seam === 0, seam + "/200");

  const w = empty(); put(w, 3, 5, 9);
  const before = JSON.stringify(w.cells);
  const pts = W.preview(w, -Math.PI / 2, 80);
  ok("点線の下見は盤を変えない", JSON.stringify(w.cells) === before && pts.length > 4);
  W.shoot(w, 0.5);
  ok("下向き・水平には撃てない", w.vy < -1, w.vy.toFixed(2));
  ok("NaN の角度は無視", W.shoot(empty(), NaN) === false);
}

section("3. ルール");
{
  let w = empty(); put(w, 3, 5, 2);
  W.shoot(w, -Math.PI / 2); finish(w);
  ok("1 回当たると 1 減り、1 段下りる", at(w, 3, 6) && at(w, 3, 6).hp === 1);
  w = empty(); put(w, 3, 5, 1);
  W.shoot(w, -Math.PI / 2); finish(w);
  ok("0 になると消えて得点", at(w, 3, 6) === null && w.score === 10 + 100 && w.broken === 1);
  ok("全消しで玉 +2・段数×100 点", w.balls === 3);
  w = empty(); put(w, 3, 5, 1); put(w, 0, 2, 9); W.shoot(w, -Math.PI / 2); finish(w);
  ok("1 つでも残っていれば全消しにならない", w.balls === 1 && w.score === 10);
  w = empty(); W.shoot(w, -1.5); finish(w);
  ok("空の盤に撃っただけではもらえない", w.balls === 1 && w.score === 0);
  w = empty({ bomb: 4 }); for (let c = 0; c < 7; c++) put(w, c, 5, 1, "bomb");
  W.shoot(w, -Math.PI / 2); finish(w);
  ok("連鎖でまとめて消してもボーナスは 1 回", w.balls === 3 && w.score === 170);
  w = empty(); w.phase = "choose"; w.choices = ["soda"]; put(w, 1, 9, 5); W.choose(w, 0);
  ok("ソーダ噴射での全消しも数える", w.balls === 3);
  w = empty(); put(w, 0, C.LAST - 1, 99);
  W.shoot(w, -.3); W.recall(w);
  ok("いちばん下まで来たら終わり", w.phase === "over");
  w = empty(); put(w, 0, C.LAST - 1, 0, "ball");
  W.shoot(w, -1.5); W.recall(w);
  ok("取り逃した＋玉では終わらず 1 個もらえる", w.phase === "aim" && w.balls === 2);
  w = empty(); put(w, 3, 5, 0, "ball");
  W.shoot(w, -Math.PI / 2); finish(w);
  ok("＋玉を取ると次から増える", w.balls === 2);
  w = empty({ power: 2 }); put(w, 3, 5, 9); W.shoot(w, -Math.PI / 2); finish(w);
  ok("威力アップ", at(w, 3, 6).hp === 6);
  w = empty({ pierce: 1 }); put(w, 3, 5, 9); put(w, 3, 3, 9); W.shoot(w, -Math.PI / 2); W.step(w);
  while (w.phase === "shoot" && w.live[0].vy < 0) W.step(w);
  ok("つらぬく：1 個目を抜けて 2 個目に当たる", at(w, 3, 5).hp === 8 && at(w, 3, 3).hp === 8);
  w = empty(); put(w, 3, 5, 1, "bomb"); put(w, 2, 5, 1); put(w, 4, 4, 1); put(w, 0, 2, 1);
  W.shoot(w, -Math.PI / 2); finish(w);
  ok("爆弾ブロックがまわりを巻き込む（離れた所は無事）", w.broken === 3 && at(w, 0, 3).hp === 1);
  w = empty({ bomb: 4 });
  for (let i = C.COLS; i < 70; i++) w.cells[i] = { k: "bomb", hp: 1, max: 1 };
  W.shoot(w, -Math.PI / 2); finish(w);
  ok("全面が爆弾でも連鎖が止まる", w.broken === 63, w.broken);
  w = empty(); w.phase = "choose"; w.choices = ["soda"]; put(w, 1, 9, 5); put(w, 1, 7, 5); put(w, 1, 6, 5); put(w, 1, 2, 5);
  W.choose(w, 0);
  ok("ソーダ噴射は下の 3 段だけ消す", !at(w, 1, 9) && !at(w, 1, 7) && !at(w, 1, 6) && !!at(w, 1, 2) && w.phase === "aim");
  let rows = 0, noGap = 0, noBall = 0, picks = true;
  for (let s = 0; s < 40; s++) {
    const q = W.create(s, "ramune");
    for (let i = 0; i < 60; i++) {
      q.cells.fill(null, 14);
      const row = q.cells.slice(7, 14); rows++;
      if (!row.some((x) => !x || x.k === "ball")) noGap++;
      if (row.filter((x) => x && x.k === "ball").length !== 1) noBall++;
      W.shoot(q, -1.5); W.recall(q);
      if (q.phase === "choose") {
        if (q.round % 5 || new Set(q.choices).size !== 3) picks = false;
        W.choose(q, 0);
      }
    }
  }
  ok("どの段にもすき間と＋玉が 1 つある", !noGap && !noBall, rows + "段");
  ok("強化は 5 段ごとに、重複しない 3 択", picks);
}

section("4. 保存データ");
{
  const m = T.Store.migrate;
  ok("空・壊れたデータから初期状態", [null, 5, [], "x"].every((x) => m(x).unlocked[0] === "ramune"));
  const s = m({ bestRound: 30, ball: "nope", unlocked: ["ame", "zzz"], settings: { sound: false, speed: 9 } });
  ok("足りない項目を埋め、記録は残す", s.bestRound === 30 && s.ball === "ramune" && s.settings.sound === false &&
    s.settings.speed === 1 && s.settings.aim === "pull" && s.unlocked.join() === "ramune,ame" && s.run === null);
  const d = T.Store.fresh(); d.bestRound = 36; d.unlocked = ["ramune"];
  ok("条件を満たした玉だけ解放・二重に渡さない", T.Balls.grant(d).map((b) => b.id).join() === "ame,tetsu" && !T.Balls.grant(d).length);
}

section("5. 難易度（ボットに遊ばせる）");
{
  const full = process.argv.includes("--balance");
  const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  const play = (id, tries, n) => {
    const r = [], t = [];
    for (let s = 0; s < n; s++) { const g = bot(s * 31 + 5, id, tries, 150); r.push(g.w.round); t.push(g.ticks / 3600); }
    return { r: med(r), min: r[0], max: r[n - 1], t: med(t) };
  };
  const show = (g) => `中央値 ${g.r}段（${g.min}〜${g.max}）玉の動く時間 ${g.t.toFixed(1)}分`;
  const novice = play("ramune", 2, 20), good = play("ramune", 10, 9);
  ok("適当に撃っても 15 段以上は遊べる", novice.r >= 15, show(novice));
  ok("狙えば伸びる", good.r > novice.r * 1.2, show(good));
  ok("上手くても無限には続かない", good.r < 120, good.r + "段");
  if (full) for (const b of T.Balls.list) console.log("   ", b.name, show(play(b.id, 5, 12)));
}

section("6. ファイル");
{
  const sw = read("sw.js"), html = read("index.html");
  const assets = [...sw.matchAll(/"\.\/([^"]+)"/g)].map((m) => m[1]);
  ok("sw.js の ASSETS がすべて実在する", assets.every((f) => fs.existsSync(path.join(root, "tama", f))));
  const refs = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]);
  ok("index.html の参照がすべて ASSETS にある", refs.every((f) => assets.includes(f)), refs.filter((f) => !assets.includes(f)).join());
  ok("ルートの sw.js が /tama/ を素通しする", fs.readFileSync(path.join(root, "sw.js"), "utf8").includes('"/tama/"'));
}

console.log(failed ? `\n\x1b[31m${failed} 件失敗\x1b[0m` : "\n\x1b[32mすべて成功\x1b[0m");
process.exit(failed ? 1 : 0);
