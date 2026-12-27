/* ===== たまくずし — 基盤層 =====
   名前空間 T / 乱数 / 玉の種類 / 保存 / 音。
   読み込み時に document・window・Date・Math.random をさわらない
   （core.js と world.js は scripts/test-tama.mjs が Node で評価する）。 */

const T = {};

T.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/* 乱数（mulberry32）。状態を w.rs という 1 個の整数で持つので、
   途中保存して再開しても続きの並びが変わらない。 */
T.rand = function (w) {
  w.rs = (w.rs + 0x6D2B79F5) >>> 0;
  let t = w.rs;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/* ---------- 玉の種類 ----------
   balls = 最初の個数、up = 最初から持っている強化。cond/prog は保存データだけを見る純関数。 */
T.Balls = (function () {
  const list = [
    { id: "ramune", name: "ラムネ玉", desc: "くせのない基本の玉", balls: 5, up: {},
      col: ["#e9fbff", "#5cc4e8", "#1b7fae"], need: "", cond: () => true, prog: () => "" },
    { id: "ame", name: "あめ玉", desc: "壊すと爆発する", balls: 4, up: { bomb: 1 },
      col: ["#fff0ea", "#ff8357", "#c9401b"], need: "20段に到達", cond: (d) => d.bestRound >= 20, prog: (d) => d.bestRound + " / 20段" },
    { id: "shabon", name: "しゃぼん玉", desc: "当たると分裂する", balls: 4, up: { split: 1 },
      col: ["#ffffff", "#cfa8f0", "#8659c4"], need: "10回あそぶ", cond: (d) => d.runs >= 10, prog: (d) => d.runs + " / 10回" },
    { id: "konpei", name: "こんぺいとう", desc: "会心が出やすい", balls: 4, up: { crit: 2 },
      col: ["#fffbe0", "#f8cb3e", "#c98c06"], need: "ブロックを累計1000個", cond: (d) => d.totalBroken >= 1000, prog: (d) => d.totalBroken + " / 1000個" },
    { id: "tetsu", name: "鉄の玉", desc: "数は少ないが威力2倍", balls: 3, up: { power: 1 },
      col: ["#f2f5f7", "#93a3ae", "#46555f"], need: "35段に到達", cond: (d) => d.bestRound >= 35, prog: (d) => d.bestRound + " / 35段" },
    { id: "tsuki", name: "月の玉", desc: "ブロックを貫通する", balls: 4, up: { pierce: 1 },
      col: ["#fffdf0", "#ffe9a6", "#4a5a9c"], need: "50段に到達", cond: (d) => d.bestRound >= 50, prog: (d) => d.bestRound + " / 50段" },
  ];
  return {
    list,
    byId: (id) => list.find((b) => b.id === id) || null,
    // 条件を満たしたのに持っていない玉を解放し、その一覧を返す
    grant(d) {
      const got = list.filter((b) => d.unlocked.indexOf(b.id) < 0 && b.cond(d));
      for (const b of got) d.unlocked.push(b.id);
      return got;
    },
  };
})();

/* ---------- 保存 ----------
   github.io は全リポジトリで 1 オリジンなので、ms_ の接頭辞で衝突を避ける。
   fresh() に項目を足したら migrate() が既存データへ埋め戻す。 */
T.Store = (function () {
  const KEY = "ms_tama_v1";
  function fresh() {
    return {
      v: 1, bestRound: 0, bestScore: 0, runs: 0, totalBroken: 0,
      ball: "ramune", unlocked: ["ramune"],
      settings: { sound: true, aim: "pull", speed: 1 },   // aim: pull=引っぱる / point=指した方向
      seen: { howto: false },
      run: null,                                          // 途中のゲーム（T.World.save の戻り値）
    };
  }
  function migrate(s) {
    const d = fresh();
    if (!s || typeof s !== "object" || Array.isArray(s)) return d;
    for (const k of Object.keys(d)) if (s[k] === undefined) s[k] = d[k];
    for (const k of ["bestRound", "bestScore", "runs", "totalBroken"]) {
      if (typeof s[k] !== "number" || !isFinite(s[k]) || s[k] < 0) s[k] = 0;
    }
    for (const g of ["settings", "seen"]) {
      if (!s[g] || typeof s[g] !== "object") s[g] = d[g];
      for (const k of Object.keys(d[g])) if (typeof s[g][k] !== typeof d[g][k]) s[g][k] = d[g][k];
    }
    if (s.settings.aim !== "pull" && s.settings.aim !== "point") s.settings.aim = "pull";
    if ([1, 2, 3].indexOf(s.settings.speed) < 0) s.settings.speed = 1;
    s.unlocked = (Array.isArray(s.unlocked) ? s.unlocked : []).filter((id) => T.Balls.byId(id));
    if (s.unlocked.indexOf("ramune") < 0) s.unlocked.unshift("ramune");
    if (s.unlocked.indexOf(s.ball) < 0) s.ball = "ramune";
    s.v = d.v;
    return s;
  }
  const api = {
    KEY, fresh, migrate, data: fresh(),
    load() {
      let s = null;
      try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
      api.data = migrate(s);
      return api.data;
    },
    save() { try { localStorage.setItem(KEY, JSON.stringify(api.data)); } catch (e) {} },
  };
  return api;
})();

/* ---------- 音（Web Audio の合成のみ。音声ファイルなし）----------
   iOS では指の操作の中で unlock() しないと鳴らない。 */
T.Audio = (function () {
  let ac = null, out = null, muted = false, lastHit = 0;
  const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

  function unlock() {
    try {
      if (!ac) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        ac = new AC();
        const comp = ac.createDynamicsCompressor();
        comp.threshold.value = -16; comp.ratio.value = 8;
        out = ac.createGain();
        out.gain.value = .8;
        out.connect(comp); comp.connect(ac.destination);
      }
      if (ac.state !== "running") { const p = ac.resume(); if (p && p.catch) p.catch(() => {}); }
    } catch (e) {}
  }
  function tone(f, dur, gain, type, to, delay) {
    if (!ac || muted || ac.state !== "running") return;
    const t = ac.currentTime + (delay || 0);
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type || "sine";
    o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + .004);
    g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    o.connect(g); g.connect(out);
    o.start(t); o.stop(t + dur + .02);
  }
  return {
    unlock,
    setMuted(v) { muted = !!v; },
    // 当たりは毎ティック殺到するので 40ms に 1 回まで。当たるほど音階を上がる
    hit(n) {
      if (!ac || ac.currentTime - lastHit < .04) return;
      lastHit = ac.currentTime;
      tone(523 * Math.pow(2, SCALE[Math.min(SCALE.length - 1, n / 6 | 0)] / 12), .09, .1, "triangle");
    },
    pop() { tone(300, .12, .16, "sine", 900); },
    boom() { tone(170, .28, .3, "sine", 45); },
    clear() { [659, 784, 988, 1319, 1568].forEach((f, i) => tone(f, .32, .13, "triangle", 0, i * .07)); },
    zap() { tone(1700, .1, .06, "sawtooth", 300); },
    get() { tone(880, .1, .1, "sine"); tone(1318, .14, .1, "sine", 0, .06); },
    shoot() { tone(240, .1, .12, "sine", 520); },
    choose() { [523, 659, 784].forEach((f, i) => tone(f, .2, .1, "triangle", 0, i * .06)); },
    over() { [440, 370, 294, 220].forEach((f, i) => tone(f, .3, .12, "triangle", 0, i * .13)); },
    best() { [523, 659, 784, 1047].forEach((f, i) => tone(f, .3, .12, "triangle", 0, .5 + i * .09)); },
    ui() { tone(620, .06, .08, "sine", 780); },
  };
})();
