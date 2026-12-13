/* ===== GRAVIX — 描画層 =====

   iOS Safari 向けの描画ルール（守らないと 60fps が出ない）：
   - ctx.shadowBlur / ctx.filter は 1 フレームも使わない（Safari ではソフトウェア処理）
     ネオンの光は「太い半透明ストローク＋細い明るいストローク」の重ね描きと、
     事前に作った光のスプライトを "lighter"（加算合成）で重ねて作る
   - グラデーション・パターン・背景画像は resize / 初期化のときだけ作り、フレーム内では作らない
   - draw() の中でオブジェクト・配列・文字列を作らない（GC の停止が 120Hz では露骨に見える）
     色の濃淡は globalAlpha で付け、色文字列は事前に作った定数を使う
   - パーティクル・リング・流線は固定長プール

   見た目の構成（奥から）：
     星雲の背景（事前描画した 1 枚）→ 星 → 天地から生えるビル群のシルエット →
     床・天井のパース付きグリッド → 通路の縁のネオン → 流線 → 障害物 →
     衝撃波リング → 火花 → ゴースト → 機体 → HUD（周辺減光は背景に焼き込み）

   パーティクル・リング・流線は「見た目だけ」なのでシムの外にある。
   ここで Math.random を使ってもリプレイの決定性は壊れない。 */

G.Render = (function () {
  "use strict";
  const C = G.Cfg;

  let canvas = null, ctx = null;
  let cssW = 0, cssH = 0, dpr = 1, scale = 1, ox = 0, oy = 0;
  let wl = 0, wr = 0, wt = 0, wb = 0;        // 画面全体をワールド座標で表した範囲
  let insets = { t: 0, r: 0, b: 0, l: 0 };
  let motion = true;                          // false = 演出控えめ（prefers-reduced-motion）
  let quality = 1;                            // 1 = 通常, .75 = 自動的に落とした状態
  let bgImage = null, floorGrad = null, ceilGrad = null;
  let glowWhite = null, glowSkin = null, glowPink = null, glowAmber = null;
  let stripePink = null, stripeAmber = null;

  const DPR_CAP = 2;   // iPhone は DPR 3 が多い。3 だと塗り面積が 2.25 倍になり fps が出ない
  const TAU = Math.PI * 2;

  /* ---------- 段階（ティア）ごとのアクセント色 ----------
     速くなるたびに通路の色が変わる。文字列はここで 1 回だけ作る。 */
  const TIER_RGB = [
    [53, 232, 255], [70, 170, 255], [140, 120, 255], [205, 95, 255], [255, 61, 154],
    [255, 105, 70], [255, 190, 60], [150, 255, 110], [235, 245, 255],
  ];
  const TIER_COL = TIER_RGB.map((c) => "rgb(" + c[0] + "," + c[1] + "," + c[2] + ")");
  const TIER_LABEL = TIER_RGB.map((_, i) => "LEVEL " + (i + 1));
  let floorGlow = [], ceilGlow = [];          // ティアごとの縁のにじみ（resize で作る）

  /* ---------- スキン ---------- */
  let skin = null, skinLine = "#35e8ff", skinBody = "#eaffff", skinTrail = "rgb(53,232,255)";
  const HUES = new Array(36);
  for (let i = 0; i < 36; i++) HUES[i] = "hsl(" + (i * 10) + ",100%,64%)";

  /* デイリー表示（ラベルとゴースト）。文字列は setHudMode のときだけ作る。 */
  let hudDaily = false, hudGhostStr = "", ghostDeadAt = -1, ghostDeadY = 0;

  /* ティア更新のバナー */
  let bannerT = 0, bannerTier = 0;
  const BANNER_LEN = 96;

  /* ---------- 光のスプライト ---------- */
  function makeGlow(r, g, b) {
    const S = 64;
    const c = document.createElement("canvas");
    c.width = c.height = S;
    const x = c.getContext("2d");
    const rg = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    rg.addColorStop(0, "rgba(" + r + "," + g + "," + b + ",1)");
    rg.addColorStop(.25, "rgba(" + r + "," + g + "," + b + ",.45)");
    rg.addColorStop(.6, "rgba(" + r + "," + g + "," + b + ",.10)");
    rg.addColorStop(1, "rgba(" + r + "," + g + "," + b + ",0)");
    x.fillStyle = rg;
    x.fillRect(0, 0, S, S);
    return c;
  }

  /* 障害物の中の斜線。障害物に合わせて translate してから塗るので、
     模様は障害物と一緒に流れる（画面に貼り付いたように見えない）。 */
  function makeStripes(r, g, b) {
    const S = 32;
    const c = document.createElement("canvas");
    c.width = c.height = S;
    const x = c.getContext("2d");
    // 周期 16px の 45° 線。タイル幅 32 が周期で割り切れるので継ぎ目が出ない
    x.strokeStyle = "rgba(" + r + "," + g + "," + b + ",.20)";
    x.lineWidth = 6;
    x.beginPath();
    for (let o = -32; o <= 64; o += 16) { x.moveTo(o, 0); x.lineTo(o - 32, 32); }
    x.stroke();
    const p = ctx.createPattern(c, "repeat");
    // 1 タイル = 16 ワールド単位（拡大されても帯がぼけすぎない解像度で持つ）
    if (p && p.setTransform && typeof DOMMatrix === "function") {
      try { p.setTransform(new DOMMatrix([.5, 0, 0, .5, 0, 0])); } catch (e) {}
    }
    return p;
  }

  /* ---------- 星（パララックス）---------- */
  const LAYERS = [
    { n: 34, rate: .06, r: 1.1, a: .45 },
    { n: 22, rate: .16, r: 1.6, a: .55 },
    { n: 12, rate: .34, r: 2.2, a: .70 },
  ];
  const stars = LAYERS.map(() => ({ x: null, y: null, s: null, span: 0 }));
  function buildStars() {
    const rnd = G.rngFrom(0x5EED);
    const spanW = Math.max(C.W, wr - wl) + 40;
    for (let i = 0; i < LAYERS.length; i++) {
      const n = LAYERS[i].n;
      const L = stars[i];
      L.x = new Float32Array(n); L.y = new Float32Array(n); L.s = new Float32Array(n);
      L.span = spanW;
      for (let k = 0; k < n; k++) {
        L.x[k] = rnd() * spanW;
        L.y[k] = C.CEIL_Y + rnd() * (C.FLOOR_Y - C.CEIL_Y);
        L.s[k] = .5 + rnd();
      }
    }
  }

  /* ---------- ビル群のシルエット ----------
     床から上へ・天井から下へ、鏡写しの街。重力反転のテーマをそのまま絵にする。
     遊びの邪魔をしないよう暗く低く（障害物のネオンとは明度で完全に分ける）。 */
  const CITY = [
    { rate: .10, hMin: 18, hMax: 62, fill: "rgba(28,30,78,.55)", edge: .22 },
    { rate: .22, hMin: 10, hMax: 40, fill: "rgba(14,16,46,.85)", edge: .34 },
  ];
  const city = CITY.map(() => ({ x: null, w: null, h: null, n: 0, span: 0, lx: null, ly: null, ln: 0 }));
  function buildCity() {
    const rnd = G.rngFrom(0xC17C);
    for (let i = 0; i < CITY.length; i++) {
      const L = CITY[i], B = city[i];
      const xs = [], ws = [], hs = [], lx = [], ly = [];
      let x = 0;
      while (x < 720) {
        const bw = 12 + rnd() * 30;
        const bh = L.hMin + rnd() * (L.hMax - L.hMin);
        xs.push(x); ws.push(bw); hs.push(bh);
        // 窓明かり（近い層だけ・少しだけ）
        if (i === 1 && rnd() < .5) {
          const n = 1 + (rnd() * 3) | 0;
          for (let k = 0; k < n; k++) { lx.push(x + 3 + rnd() * (bw - 6)); ly.push(4 + rnd() * (bh - 8)); }
        }
        x += bw + (rnd() < .25 ? 6 + rnd() * 18 : 0);
      }
      B.x = Float32Array.from(xs); B.w = Float32Array.from(ws); B.h = Float32Array.from(hs);
      B.n = xs.length; B.span = x;
      B.lx = Float32Array.from(lx); B.ly = Float32Array.from(ly); B.ln = lx.length;
    }
  }

  /* ---------- パーティクル（火花。速度方向に伸びた線で描く）---------- */
  const MAX_P = 300;
  const P = new Array(MAX_P);
  for (let i = 0; i < MAX_P; i++) P[i] = { x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, sz: 2, c: 0 };
  let nP = 0;
  function spawn(x, y, vx, vy, life, sz, c) {
    const cap = motion ? MAX_P * quality : MAX_P * .25;
    if (nP >= cap) return;
    const p = P[nP++];
    p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.life = life; p.max = life; p.sz = sz; p.c = c;
  }
  function burst(x, y, n, spread, life, sz, c) {
    if (!motion) n = Math.max(1, n >> 2);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, s = (.25 + Math.random() * .75) * spread;
      spawn(x, y, Math.cos(a) * s, Math.sin(a) * s, life * (.6 + Math.random() * .6), sz, c);
    }
  }
  function stepParticles() {
    for (let i = 0; i < nP; i++) {
      const p = P[i];
      p.life--;
      if (p.life <= 0) { const t = P[i]; P[i] = P[--nP]; P[nP] = t; i--; continue; }
      p.x += p.vx; p.y += p.vy;
      p.vx *= .95; p.vy = p.vy * .95 + .06;
    }
  }

  /* ---------- 衝撃波リング ---------- */
  const MAX_R = 12;
  const RINGS = new Array(MAX_R);
  for (let i = 0; i < MAX_R; i++) RINGS[i] = { x: 0, y: 0, r: 0, vr: 0, life: 0, max: 1, lw: 2, c: 0 };
  let nR = 0;
  function ring(x, y, r0, vr, life, lw, c) {
    if (nR >= MAX_R) return;
    const q = RINGS[nR++];
    q.x = x; q.y = y; q.r = r0; q.vr = vr; q.life = life; q.max = life; q.lw = lw; q.c = c;
  }
  function stepRings() {
    for (let i = 0; i < nR; i++) {
      const q = RINGS[i];
      q.life--;
      if (q.life <= 0) { const t = RINGS[i]; RINGS[i] = RINGS[--nR]; RINGS[nR] = t; i--; continue; }
      q.r += q.vr; q.vr *= .9;
    }
  }

  /* ---------- 流線（速さの演出）---------- */
  const MAX_S = 26;
  const SX = new Float32Array(MAX_S), SY = new Float32Array(MAX_S), SL = new Float32Array(MAX_S), SV = new Float32Array(MAX_S);
  function resetStreak(i, anywhere) {
    SX[i] = anywhere ? Math.random() * C.W : C.W + Math.random() * 120;
    SY[i] = C.CEIL_Y + 14 + Math.random() * (C.FLOOR_Y - C.CEIL_Y - 28);
    SL[i] = 20 + Math.random() * 60;
    SV[i] = 1.4 + Math.random() * 1.4;
  }
  for (let i = 0; i < MAX_S; i++) resetStreak(i, true);

  /* ---------- トレイル（プレイヤーの残像）----------
     記録した時点の scrollX を一緒に持っておき、
     描くときにその後スクロールしたぶんだけ左へずらす＝後ろに流れる尾になる。 */
  const TN = 26;
  const tx = new Float32Array(TN), ty = new Float32Array(TN), ts = new Float32Array(TN);
  let tCount = 0, tHead = 0;
  function pushTrail(x, y, scrollX) {
    tx[tHead] = x; ty[tHead] = y; ts[tHead] = scrollX;
    tHead = (tHead + 1) % TN;
    if (tCount < TN) tCount++;
  }
  function clearTrail() { tCount = 0; tHead = 0; nP = 0; nR = 0; bannerT = 0; }

  /* ---------- 画面シェイク（trauma モデル）---------- */
  let shakeX = 0, shakeY = 0, shakeR = 0;
  function updateShake(trauma) {
    if (!motion || trauma <= 0) { shakeX = shakeY = shakeR = 0; return; }
    const s = trauma * trauma;                 // 2 乗すると弱い揺れが自然に消える
    shakeX = (Math.random() * 2 - 1) * s * 16;
    shakeY = (Math.random() * 2 - 1) * s * 16;
    shakeR = (Math.random() * 2 - 1) * s * .022;
  }

  /* ---------- サイズ調整 ---------- */
  function readInsets() {
    const probe = document.getElementById("safeprobe");
    if (!probe) return;
    const cs = getComputedStyle(probe);
    insets.t = parseFloat(cs.paddingTop) || 0;
    insets.r = parseFloat(cs.paddingRight) || 0;
    insets.b = parseFloat(cs.paddingBottom) || 0;
    insets.l = parseFloat(cs.paddingLeft) || 0;
  }

  /* 星雲の背景＋周辺減光。毎フレーム描くと重いので、resize のときに 1 枚描いておく。
     キャンバスと同じ解像度で持つ：縮小版を拡大して描くと補間のぶん毎フレーム数 ms 余計にかかる。
     周辺減光もここに焼き込む（全面にもう 1 枚重ねるより、ずっと安い）。 */
  function buildBackground() {
    const bw = canvas.width, bh = canvas.height;
    const c = document.createElement("canvas");
    c.width = bw; c.height = bh;
    const x = c.getContext("2d");
    const g = x.createLinearGradient(0, 0, 0, bh);
    g.addColorStop(0, "#05060f");
    g.addColorStop(.5, "#0c0f2a");
    g.addColorStop(1, "#05060f");
    x.fillStyle = g;
    x.fillRect(0, 0, bw, bh);
    const m = Math.max(bw, bh);
    const blob = (fx, fy, fr, col) => {
      const rg = x.createRadialGradient(bw * fx, bh * fy, 0, bw * fx, bh * fy, m * fr);
      rg.addColorStop(0, col);
      rg.addColorStop(1, "rgba(0,0,0,0)");
      x.fillStyle = rg;
      x.fillRect(0, 0, bw, bh);
    };
    blob(.18, .30, .55, "rgba(120,40,190,.28)");
    blob(.85, .62, .50, "rgba(255,50,140,.16)");
    blob(.55, .48, .38, "rgba(40,160,255,.14)");
    // 地平線の発光（通路の中央にうっすら）
    const hy = bh * .5;
    const hg = x.createLinearGradient(0, hy - bh * .18, 0, hy + bh * .18);
    hg.addColorStop(0, "rgba(255,80,180,0)");
    hg.addColorStop(.5, "rgba(255,80,180,.07)");
    hg.addColorStop(1, "rgba(255,80,180,0)");
    x.fillStyle = hg;
    x.fillRect(0, 0, bw, bh);
    const vg = x.createRadialGradient(bw / 2, bh / 2, Math.min(bw, bh) * .45, bw / 2, bh / 2, Math.hypot(bw, bh) * .62);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(0,0,0,.6)");
    x.fillStyle = vg;
    x.fillRect(0, 0, bw, bh);
    bgImage = c;
  }

  function resize() {
    readInsets();
    const vv = window.visualViewport;
    const w = Math.round((vv && vv.width) || window.innerWidth || 360);
    const h = Math.round((vv && vv.height) || window.innerHeight || 640);
    const d = Math.min(window.devicePixelRatio || 1, DPR_CAP) * quality;
    const bw = Math.round(w * d), bh = Math.round(h * d);
    // iOS は URL バーが伸縮するあいだ resize を連射する。実寸が同じなら何もしない。
    if (bw === canvas.width && bh === canvas.height && w === cssW && h === cssH) return;

    cssW = w; cssH = h; dpr = d;
    canvas.width = bw; canvas.height = bh;
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";

    /* 論理ワールド 360×460 を min() で収める。
       端末が縦長でも横長でも「見える範囲」は同じ＝スコアが公平になる。
       余った領域は床・天井の材質で埋めるので、黒帯にはならない。 */
    scale = Math.min(cssW / C.W, cssH / C.H);
    ox = (cssW - C.W * scale) / 2;
    oy = (cssH - C.H * scale) / 2;
    wl = -ox / scale; wr = (cssW - ox) / scale;
    wt = -oy / scale; wb = (cssH - oy) / scale;

    floorGrad = ctx.createLinearGradient(0, C.FLOOR_Y, 0, wb);
    floorGrad.addColorStop(0, "#1a1240");
    floorGrad.addColorStop(.35, "#0d0a24");
    floorGrad.addColorStop(1, "#04040c");
    ceilGrad = ctx.createLinearGradient(0, wt, 0, C.CEIL_Y);
    ceilGrad.addColorStop(0, "#04040c");
    ceilGrad.addColorStop(.65, "#0d0a24");
    ceilGrad.addColorStop(1, "#1a1240");

    // 縁のにじみ（通路の内側へ向かって消える帯）。ティアごとに色違いを用意する。
    floorGlow = []; ceilGlow = [];
    for (let i = 0; i < TIER_RGB.length; i++) {
      const c = TIER_RGB[i];
      const s0 = "rgba(" + c[0] + "," + c[1] + "," + c[2] + ",0)";
      const s1 = "rgba(" + c[0] + "," + c[1] + "," + c[2] + ",.20)";
      const fg = ctx.createLinearGradient(0, C.FLOOR_Y - 46, 0, C.FLOOR_Y);
      fg.addColorStop(0, s0); fg.addColorStop(1, s1);
      const cg = ctx.createLinearGradient(0, C.CEIL_Y, 0, C.CEIL_Y + 46);
      cg.addColorStop(0, s1); cg.addColorStop(1, s0);
      floorGlow.push(fg); ceilGlow.push(cg);
    }

    buildBackground();
    buildStars();
    if (!glowWhite) {
      glowWhite = makeGlow(255, 255, 255);
      glowPink = makeGlow(255, 61, 154);
      glowAmber = makeGlow(255, 210, 61);
      stripePink = makeStripes(255, 61, 154);
      stripeAmber = makeStripes(255, 210, 61);
      buildCity();
    }
    if (!glowSkin) glowSkin = glowWhite;
  }

  /* ---------- 描画部品 ---------- */

  function drawStars(w) {
    for (let i = 0; i < LAYERS.length; i++) {
      const L = LAYERS[i], S = stars[i];
      const off = (w.scrollX * L.rate) % S.span;
      ctx.globalAlpha = L.a;
      ctx.fillStyle = "#b4c8ff";
      ctx.beginPath();
      for (let k = 0; k < L.n; k++) {
        let x = S.x[k] - off;
        if (x < wl - 8) x += S.span;
        const r = L.r * S.s[k];
        ctx.rect(x - r, S.y[k] - r, r * 2, r * 2);   // 小さいので円でなく四角で十分（速い）
      }
      ctx.fill();   // 1 レイヤー = 1 回の fill にまとめる
    }
    ctx.globalAlpha = 1;
  }

  function drawCity(w, tier) {
    for (let i = 0; i < CITY.length; i++) {
      const L = CITY[i], B = city[i];
      const off = (w.scrollX * L.rate) % B.span;
      ctx.fillStyle = L.fill;
      ctx.beginPath();
      for (let k = 0; k < B.n; k++) {
        let x = B.x[k] - off;
        if (x + B.w[k] < wl) x += B.span;
        if (x > wr) continue;
        ctx.rect(x, C.FLOOR_Y - B.h[k], B.w[k], B.h[k]);
        ctx.rect(x, C.CEIL_Y, B.w[k], B.h[k] * .8);       // 天井側は少し低く（左右対称すぎると単調）
      }
      ctx.fill();
      // 屋上の縁だけ光らせる
      ctx.globalAlpha = L.edge;
      ctx.strokeStyle = TIER_COL[tier];
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let k = 0; k < B.n; k++) {
        let x = B.x[k] - off;
        if (x + B.w[k] < wl) x += B.span;
        if (x > wr) continue;
        ctx.moveTo(x, C.FLOOR_Y - B.h[k]); ctx.lineTo(x + B.w[k], C.FLOOR_Y - B.h[k]);
        const hc = C.CEIL_Y + B.h[k] * .8;
        ctx.moveTo(x, hc); ctx.lineTo(x + B.w[k], hc);
      }
      ctx.stroke();
      // 窓明かり
      if (B.ln) {
        ctx.globalAlpha = .5;
        ctx.fillStyle = "#ffd98a";
        ctx.beginPath();
        let bi = 0;
        for (let k = 0; k < B.ln; k++) {
          let x = B.lx[k] - off;
          if (x < wl - 2) x += B.span;
          if (x > wr) continue;
          ctx.rect(x, C.FLOOR_Y - B.ly[k] - 1, 1.6, 1.6);
          ctx.rect(x, C.CEIL_Y + B.ly[k] * .8, 1.6, 1.6);
          bi++;
        }
        if (bi) ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  /* 床と天井：材質＋奥へ広がるパース付きグリッド。画面の端まで描く。 */
  function drawBands(w, tier) {
    ctx.fillStyle = floorGrad;
    ctx.fillRect(wl, C.FLOOR_Y, wr - wl, wb - C.FLOOR_Y);
    ctx.fillStyle = ceilGrad;
    ctx.fillRect(wl, wt, wr - wl, C.CEIL_Y - wt);

    const col = TIER_COL[tier];
    const depthF = wb - C.FLOOR_Y, depthC = C.CEIL_Y - wt;
    const vx = C.W / 2;
    const span = 40;
    const off = w.scrollX % span;

    ctx.strokeStyle = col;
    ctx.lineWidth = 1.2;
    // 奥行きの横線（縁に近いほど詰まる）
    ctx.globalAlpha = .30;
    ctx.beginPath();
    for (let k = 1; k <= 6; k++) {
      const t = (k / 6) * (k / 6);
      const yf = C.FLOOR_Y + depthF * t, yc = C.CEIL_Y - depthC * t;
      ctx.moveTo(wl, yf); ctx.lineTo(wr, yf);
      ctx.moveTo(wl, yc); ctx.lineTo(wr, yc);
    }
    ctx.stroke();
    // 縦線：縁では等間隔、外側へ扇形に広がる（消失点が通路の中にある）
    ctx.globalAlpha = .38;
    ctx.beginPath();
    const fan = 2.6;
    const x0 = Math.floor((wl - (wr - wl)) / span) * span, x1 = wr + (wr - wl);
    for (let x = x0; x < x1; x += span) {
      const xx = x - off;
      const xb = vx + (xx - vx) * fan;
      if ((xx < wl && xb < wl) || (xx > wr && xb > wr)) continue;
      ctx.moveTo(xx, C.FLOOR_Y); ctx.lineTo(xb, C.FLOOR_Y + depthF);
      ctx.moveTo(xx, C.CEIL_Y); ctx.lineTo(xb, C.CEIL_Y - depthC);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // 通路の縁。プレイフィールド 0..W にクリップした状態で呼ぶ。
  function drawEdges(w, tier) {
    ctx.fillStyle = floorGlow[tier];
    ctx.fillRect(0, C.FLOOR_Y - 46, C.W, 46);
    ctx.fillStyle = ceilGlow[tier];
    ctx.fillRect(0, C.CEIL_Y, C.W, 46);

    const col = TIER_COL[tier];
    ctx.strokeStyle = col;
    ctx.globalAlpha = .22;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(0, C.FLOOR_Y); ctx.lineTo(C.W, C.FLOOR_Y);
    ctx.moveTo(0, C.CEIL_Y); ctx.lineTo(C.W, C.CEIL_Y);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, C.FLOOR_Y); ctx.lineTo(C.W, C.FLOOR_Y);
    ctx.moveTo(0, C.CEIL_Y); ctx.lineTo(C.W, C.CEIL_Y);
    ctx.stroke();
    // 縁を走る光のパルス
    const pw = 70, px = C.W - ((w.scrollX * 1.8) % (C.W + pw * 2)) + pw;
    ctx.strokeStyle = "#ffffff";
    ctx.globalAlpha = .55;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px - pw, C.FLOOR_Y); ctx.lineTo(px, C.FLOOR_Y);
    ctx.moveTo(C.W - px, C.CEIL_Y); ctx.lineTo(C.W - px + pw, C.CEIL_Y);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawStreaks(w, moved) {
    // 速くなるほど濃く・多く。序盤はほぼ見えない。
    const k = G.clamp((w.speed - 300) / 110, 0, 1);
    if (k <= 0 || !motion) return;
    const n = (MAX_S * (.35 + k * .65) * quality) | 0;
    ctx.globalAlpha = .10 + k * .22;
    ctx.strokeStyle = "#dfe8ff";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      SX[i] -= moved * SV[i];
      if (SX[i] + SL[i] < 0) resetStreak(i, false);
      ctx.moveTo(SX[i], SY[i]); ctx.lineTo(SX[i] + SL[i] * (.6 + k), SY[i]);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /* 画面がプレイフィールドより横に広いとき（＝横向き）に左右を暗く落とす。
     ここを開けたままにすると、横向きの端末だけ先が余分に見えて有利になってしまう。 */
  function drawSides(tier) {
    if (wl > -1 && wr < C.W + 1) return;
    ctx.fillStyle = "rgba(4,4,12,.84)";
    if (wl < 0) ctx.fillRect(wl, wt, -wl, wb - wt);
    if (wr > C.W) ctx.fillRect(C.W, wt, wr - C.W, wb - wt);
    ctx.strokeStyle = TIER_COL[tier];
    ctx.globalAlpha = .35;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, wt); ctx.lineTo(0, wb);
    ctx.moveTo(C.W, wt); ctx.lineTo(C.W, wb);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /* 障害物：暗い本体＋流れる斜線＋ネオンの縁＋「通路に向いた面」の強い発光。
     当たる面がいちばん明るい＝どこに当たると死ぬかが一目でわかる。 */
  function drawObstacles(w) {
    const pulse = .75 + .25 * Math.sin(w.tick * .12);
    for (let i = 0; i < C.MAX_OBS; i++) {
      const o = w.obs[i];
      if (!o.active) continue;
      if (o.x > wr + 20 || o.x + o.w < wl - 20) continue;
      const bar = o.kind === 1;
      const onFloor = o.y + o.h >= C.FLOOR_Y - .5;

      // 本体（背景の街が透けないよう、ほぼ不透明）
      ctx.fillStyle = bar ? "#231a06" : "#22071a";
      ctx.fillRect(o.x, o.y, o.w, o.h);
      const pat = bar ? stripeAmber : stripePink;
      if (pat) {
        ctx.translate(o.x, o.y);
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, o.w, o.h);
        ctx.translate(-o.x, -o.y);
      }

      // にじみ → 縁
      const main = bar ? "#ffd23d" : o.kind === 2 ? "#ff6fb5" : "#ff3d9a";
      ctx.strokeStyle = main;
      ctx.globalAlpha = .20;
      ctx.lineWidth = 7;
      ctx.strokeRect(o.x, o.y, o.w, o.h);
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1.6;
      ctx.strokeRect(o.x, o.y, o.w, o.h);

      // 背の高い柱は中心にエネルギーの芯
      if (o.kind === 2) {
        ctx.globalAlpha = .35 * pulse;
        ctx.fillStyle = main;
        ctx.fillRect(o.x + o.w / 2 - 1.5, o.y + 6, 3, o.h - 12);
        ctx.globalAlpha = 1;
      }

      // 通路に向いた面（先端）を強く光らせる
      ctx.strokeStyle = "#ffffff";
      ctx.globalAlpha = .9;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      if (bar) {
        ctx.moveTo(o.x, o.y); ctx.lineTo(o.x + o.w, o.y);
        ctx.moveTo(o.x, o.y + o.h); ctx.lineTo(o.x + o.w, o.y + o.h);
      } else if (onFloor) {
        ctx.moveTo(o.x, o.y); ctx.lineTo(o.x + o.w, o.y);
      } else {
        ctx.moveTo(o.x, o.y + o.h); ctx.lineTo(o.x + o.w, o.y + o.h);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;

      // 角の光点（加算合成）
      const g = bar ? glowAmber : glowPink;
      const s = 26 * pulse;
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = .8;
      if (bar) {
        ctx.drawImage(g, o.x - s / 2, o.y + o.h / 2 - s / 2, s, s);
        ctx.drawImage(g, o.x + o.w - s / 2, o.y + o.h / 2 - s / 2, s, s);
      } else {
        const ty = onFloor ? o.y : o.y + o.h;
        ctx.drawImage(g, o.x - s / 2, ty - s / 2, s, s);
        ctx.drawImage(g, o.x + o.w - s / 2, ty - s / 2, s, s);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";

      // かすめ済みの印
      if (o.grazed) {
        ctx.fillStyle = "#35e8ff";
        ctx.save();
        ctx.translate(o.x + o.w / 2, o.y + o.h / 2);
        ctx.rotate(.785);
        ctx.fillRect(-3.5, -3.5, 7, 7);
        ctx.restore();
      }
    }
  }

  function drawRings() {
    for (let i = 0; i < nR; i++) {
      const q = RINGS[i];
      const a = q.life / q.max;
      ctx.globalAlpha = a * a;
      ctx.strokeStyle = q.c === 0 ? skinTrail : q.c === 1 ? "#ffd23d" : q.c === 2 ? "#ff3d9a" : "#ffffff";
      ctx.lineWidth = q.lw * (.4 + a);
      ctx.beginPath();
      ctx.arc(q.x, q.y, q.r, 0, TAU);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function drawParticles(w) {
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    for (let i = 0; i < nP; i++) {
      const p = P[i];
      const a = p.life / p.max;
      ctx.globalAlpha = a;
      // 0 = 機体の色（スキン）/ 1 = グレイズ / 2 = 被弾 / 3 = 白
      ctx.strokeStyle = p.c === 0 ? (skin && skin.prism ? HUES[(w.tick + i * 3) % 36] : skinTrail)
        : p.c === 1 ? "#ffd23d" : p.c === 2 ? "#ff3d9a" : "#ffffff";
      ctx.lineWidth = p.sz * (.4 + a * .8);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 2.2, p.y - p.vy * 2.2);
      ctx.stroke();
    }
    ctx.lineCap = "butt";
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  function pentagon(r) {
    ctx.beginPath();
    ctx.moveTo(-r, -r * .72); ctx.lineTo(r * .55, -r);
    ctx.lineTo(r, 0); ctx.lineTo(r * .55, r); ctx.lineTo(-r, r * .72);
    ctx.closePath();
  }

  function drawPlayer(w, px, py, rot) {
    const prism = skin && skin.prism;
    // トレイル：加算合成の帯。重なった中心ほど白く光る
    if (tCount > 2) {
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      ctx.strokeStyle = skinTrail;
      for (let i = 1; i < tCount; i++) {
        const a = i / tCount;
        const i0 = (tHead - tCount + i - 1 + TN * 2) % TN;
        const i1 = (tHead - tCount + i + TN * 2) % TN;
        if (prism) ctx.strokeStyle = HUES[(w.tick + (tCount - i) * 2) % 36];
        ctx.globalAlpha = a * a * .42;
        ctx.lineWidth = 1.5 + a * 14;
        ctx.beginPath();
        ctx.moveTo(tx[i0] - (w.scrollX - ts[i0]), ty[i0]);
        ctx.lineTo(tx[i1] - (w.scrollX - ts[i1]), ty[i1]);
        ctx.stroke();
      }
      ctx.lineCap = "butt";
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    }

    // にじみ（加算合成のスプライト。shadowBlur は使わない）
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = w.invuln > 0 ? .30 : .55;
    const gs = 84;
    ctx.drawImage(glowSkin, px - gs / 2, py - gs / 2, gs, gs);
    // 噴射炎（進行方向の逆＝左）
    if (!w.dead) {
      const fl = 9 + Math.random() * 7;
      ctx.globalAlpha = .85;
      ctx.fillStyle = prism ? HUES[w.tick % 36] : skinTrail;
      ctx.beginPath();
      ctx.moveTo(px - C.R * .8, py - 4.5);
      ctx.lineTo(px - C.R * .8 - fl, py);
      ctx.lineTo(px - C.R * .8, py + 4.5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.moveTo(px - C.R * .8, py - 2);
      ctx.lineTo(px - C.R * .8 - fl * .55, py);
      ctx.lineTo(px - C.R * .8, py + 2);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rot);
    const r = C.R;
    // 無敵中は点滅させる（開始直後・再開直後）
    const on = w.invuln <= 0 || ((w.tick >> 2) & 1) === 0;
    const base = on ? 1 : .35;
    // 外側の縁取り（太く・半透明）→ 本体 → 細い縁
    const line = prism ? HUES[w.tick % 36] : skinLine;
    ctx.strokeStyle = line;
    ctx.lineWidth = 5;
    ctx.globalAlpha = base * .35;
    pentagon(r);
    ctx.stroke();
    ctx.globalAlpha = base;
    ctx.fillStyle = skinBody;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.stroke();
    // コックピットの切れ込み
    ctx.lineWidth = 1.3;
    ctx.globalAlpha = base * .6;
    ctx.beginPath();
    ctx.moveTo(-r * .55, -r * .45); ctx.lineTo(r * .35, -r * .62);
    ctx.moveTo(-r * .55, r * .45); ctx.lineTo(r * .35, r * .62);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.restore();

    // 重力の向きを示す矢（回転させない＝常に読める）
    const d = w.player.grav > 0 ? 1 : -1;
    ctx.fillStyle = "#0a1030";
    ctx.beginPath();
    ctx.moveTo(px - 3.8, py - 3 * d); ctx.lineTo(px + 3.8, py - 3 * d); ctx.lineTo(px, py + 4.6 * d);
    ctx.closePath();
    ctx.fill();
  }

  /* ゴースト：その日のベストの自分。地形はシードだけで決まるので
     同じ x・同じ障害物を走っている。違うのは y（＝いつ反転したか）だけ。 */
  const GHOST_DASH = [3, 3], NO_DASH = [];
  function drawGhost(w, g, alpha) {
    const gp = g.player;
    if (!g.dead) {
      const gy = gp.py + (gp.y - gp.py) * alpha;
      ctx.save();
      ctx.translate(gp.x, gy);
      ctx.rotate(gp.prot + (gp.rot - gp.prot) * alpha);
      ctx.globalAlpha = .58;
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = "#dfe6ff";
      ctx.setLineDash(GHOST_DASH);
      pentagon(C.R);
      ctx.stroke();
      ctx.setLineDash(NO_DASH);
      ctx.globalAlpha = 1;
      ctx.restore();
    } else if (ghostDeadAt >= 0) {
      // ゴーストが倒れた場所に × を残し、地形と一緒に後ろへ流す
      const x = C.PLAYER_X - (w.scrollX - ghostDeadAt);
      if (x > -20) {
        ctx.strokeStyle = "#dfe6ff";
        ctx.globalAlpha = .55;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x - 7, ghostDeadY - 7); ctx.lineTo(x + 7, ghostDeadY + 7);
        ctx.moveTo(x + 7, ghostDeadY - 7); ctx.lineTo(x - 7, ghostDeadY + 7);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
  }

  /* ---------- HUD（画面座標。ワールドの拡大縮小を受けない）---------- */
  let scoreStr = "0", scoreCache = -1;
  let distStr = "0 m", distCache = -1;
  let multStr = "", multCache = -1, comboStr = "", comboCache = -1;
  const FONT = "system-ui, -apple-system, sans-serif";
  const F_SCORE = "800 42px " + FONT, F_DIST = "700 13px " + FONT, F_MULT = "800 21px " + FONT,
    F_SMALL = "800 11px " + FONT, F_BANNER = "900 30px " + FONT;

  function drawHud(w, tier) {
    const top = insets.t + 14;
    const cx = cssW / 2;

    const si = Math.floor(w.score);
    if (si !== scoreCache) { scoreCache = si; scoreStr = String(si); }
    const di = Math.floor(w.distance);
    if (di !== distCache) { distCache = di; distStr = di + " m"; }

    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    // スコア：アクセント色の影 → 白
    ctx.font = F_SCORE;
    ctx.fillStyle = TIER_COL[tier];
    ctx.globalAlpha = .55;
    ctx.fillText(scoreStr, cx, top + 3);          // 下にずらしたアクセント色＝立体感
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#ffffff";
    ctx.fillText(scoreStr, cx, top);

    ctx.fillStyle = "rgba(170,182,225,.95)";
    ctx.font = F_DIST;
    ctx.fillText(distStr, cx, top + 48);

    // 倍率とコンボの残り時間バー
    if (w.combo > 0) {
      const mi = Math.round(G.World.multOf(w) * 100);
      if (mi !== multCache) { multCache = mi; multStr = "×" + (mi / 100).toFixed(2); }
      if (w.combo !== comboCache) { comboCache = w.combo; comboStr = "GRAZE " + w.combo; }
      const y = top + 68;
      ctx.fillStyle = "#ffd23d";
      ctx.font = F_MULT;
      ctx.fillText(multStr, cx, y);

      const bw = 120, bh = 3, bx = cx - bw / 2, by = y + 27;
      const k = w.comboTicks / C.COMBO_TICKS;
      ctx.fillStyle = "rgba(255,255,255,.14)";
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = "#ffd23d";
      ctx.fillRect(bx + bw * (1 - k) / 2, by, bw * k, bh);   // 中央から縮む
      ctx.fillStyle = "rgba(255,226,140,.85)";
      ctx.font = F_SMALL;
      ctx.fillText(comboStr, cx, by + 8);
    }

    if (hudDaily) {
      ctx.textAlign = "left";
      ctx.fillStyle = "#ffd23d";
      ctx.font = F_SMALL;
      ctx.fillText("DAILY", insets.l + 14, top + 2);
      if (hudGhostStr) {
        ctx.fillStyle = "rgba(223,230,255,.75)";
        ctx.fillText(hudGhostStr, insets.l + 14, top + 18);
      }
      ctx.textAlign = "center";
    }
  }

  /* ティア更新のバナー：「LEVEL n」が横から滑り込んで抜けていく */
  function drawBanner() {
    if (bannerT <= 0) return;
    const t = 1 - bannerT / BANNER_LEN;          // 0 → 1
    const inT = G.clamp(t / .18, 0, 1), outT = G.clamp((t - .75) / .25, 0, 1);
    const slide = motion ? cssW * .6 : 0;
    const x = cssW / 2 + (1 - G.easeOutCubic(inT)) * slide - G.easeInOutQuad(outT) * slide;
    const y = cssH * .5;
    const a = Math.min(1, inT * 1.5) * (1 - outT);
    // 通路の真ん中に出るので、障害物を隠さないよう帯は塗らず、細い線と半透明の文字だけにする
    ctx.globalAlpha = a * .7;
    ctx.fillStyle = TIER_COL[bannerTier];
    ctx.fillRect(0, y - 24, cssW, 1.5);
    ctx.fillRect(0, y + 22.5, cssW, 1.5);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = F_BANNER;
    ctx.globalAlpha = a * .45;
    ctx.fillText(TIER_LABEL[bannerTier], x, y + 3);
    ctx.globalAlpha = a * .8;
    ctx.fillStyle = "#ffffff";
    ctx.fillText(TIER_LABEL[bannerTier], x, y);
    ctx.globalAlpha = 1;
    ctx.textBaseline = "top";
  }

  /* フラッシュ（ティア更新＝白・被弾＝赤）。3Hz を超えないよう短く 1 回だけ。 */
  function drawFlash(w) {
    if (w.flash <= 0) return;
    ctx.globalAlpha = (w.flash / 16) * (motion ? .32 : .14);
    ctx.fillStyle = w.dead ? "#ff2a6d" : "#ffffff";
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.globalAlpha = 1;
  }

  function drawDebug(txt) {
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = "600 11px ui-monospace, monospace";
    ctx.fillStyle = "rgba(0,0,0,.5)";
    ctx.fillRect(insets.l + 6, cssH - insets.b - 26, 210, 18);
    ctx.fillStyle = "#7dffb0";
    ctx.fillText(txt, insets.l + 10, cssH - insets.b - 23);
  }

  let lastScroll = 0;

  /* ---------- 公開 API ---------- */
  return {
    init(el) {
      canvas = el;
      // 背景が不透明なので alpha:false のほうが合成が速い
      ctx = canvas.getContext("2d", { alpha: false });
      resize();
    },
    resize: resize,
    insets() { return insets; },
    size() { return { w: cssW, h: cssH, scale: scale, ox: ox, oy: oy }; },
    setMotion(v) { motion = !!v; if (!motion) { shakeX = shakeY = shakeR = 0; } },
    getMotion() { return motion; },
    setQuality(q) { if (q !== quality) { quality = q; resize(); } },
    getQuality() { return quality; },
    clearTrail: clearTrail,
    setSkin(s) {
      skin = s;
      skinLine = s.line; skinBody = s.body; skinTrail = "rgb(" + s.rgb + ")";
      const c = s.rgb.split(",").map(Number);
      glowSkin = makeGlow(c[0], c[1], c[2]);
    },
    /* daily: デイリー中か / ghostDist: ゴーストの記録距離（無ければ 0） */
    setHudMode(daily, ghostDist) {
      hudDaily = !!daily;
      hudGhostStr = daily && ghostDist > 0 ? "GHOST " + Math.floor(ghostDist) + "m" : "";
      ghostDeadAt = -1;
    },

    /* ワールドのイベントを見た目に翻訳する。ループから毎ティック呼ぶ。 */
    react(w, g) {
      if (g && g.evDie) {
        ghostDeadAt = g.scrollX; ghostDeadY = g.player.y;
        burst(g.player.x, g.player.y, 14, 3.0, 26, 1.6, 3);
        ring(g.player.x, g.player.y, 6, 3, 24, 2, 3);
      }
      const p = w.player;
      if (w.evFlip) {
        burst(p.x, p.y, 10, 2.8, 16, 2.0, 0);
        if (motion) ring(p.x, p.y, C.R, 2.4, 14, 2, 0);
      }
      if (w.evLand) burst(p.x, p.y + (p.grav > 0 ? C.R : -C.R), 8, 2.4, 14, 1.8, 0);
      if (w.evGraze) {
        burst(p.x, p.y, 7 * w.evGraze, 3.8, 20, 2.0, 1);
        ring(p.x, p.y, C.R + 2, 3.2, 18, 2.4, 1);
      }
      if (w.evTier) {
        burst(p.x, p.y, 30, 5, 34, 2.4, 0);
        ring(p.x, p.y, C.R, 7, 34, 3, 3);
        bannerT = BANNER_LEN; bannerTier = Math.min(w.tier, TIER_COL.length - 1);
      }
      if (w.evDie) {
        burst(p.x, p.y, 56, 7.5, 46, 3.0, 2);
        burst(p.x, p.y, 24, 4.5, 30, 2.0, 3);
        ring(p.x, p.y, 4, 9, 32, 4, 2);
        ring(p.x, p.y, 2, 5.5, 26, 2, 3);
      }
    },

    draw(w, alpha, hud, dbg, g) {
      if (!ctx) return;
      const p = w.player;
      // 補間して描く（120Hz でも 60Hz のシムが滑らかに見える）
      const px = p.px + (p.x - p.px) * alpha;
      const py = p.py + (p.y - p.py) * alpha;
      const rot = p.prot + (p.rot - p.prot) * alpha;
      const tier = w.tier < TIER_COL.length ? w.tier : TIER_COL.length - 1;

      let moved = w.scrollX - lastScroll;
      lastScroll = w.scrollX;
      if (moved < 0 || moved > 40) moved = 0;     // リセット直後

      stepParticles();
      stepRings();
      if (bannerT > 0) bannerT--;
      if (!w.dead && w.hitstop === 0) pushTrail(px, py, w.scrollX);
      updateShake(w.trauma);

      // 画面座標：事前描画の星雲（これが全面を塗るのでクリア不要）
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(bgImage, 0, 0);              // 等倍の転送（拡大しない＝補間しない）

      // ワールド座標へ（シェイクはここに乗せる）
      ctx.setTransform(dpr * scale, 0, 0, dpr * scale,
        dpr * (ox + shakeX * scale), dpr * (oy + shakeY * scale));
      if (shakeR) {
        ctx.translate(C.W / 2, C.H / 2); ctx.rotate(shakeR); ctx.translate(-C.W / 2, -C.H / 2);
      }

      drawStars(w);
      drawCity(w, tier);
      drawBands(w, tier);
      // プレイフィールドは常に 0..W。端末が横に広くても見える範囲は変わらない。
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, wt, C.W, wb - wt);
      ctx.clip();
      drawEdges(w, tier);
      drawStreaks(w, moved);
      drawObstacles(w);
      drawRings();
      drawParticles(w);
      if (g) drawGhost(w, g, alpha);
      if (!w.dead || w.deadTicks < 6) drawPlayer(w, px, py, rot);
      ctx.restore();
      drawSides(tier);

      // 画面座標へ戻して HUD
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawFlash(w);
      if (hud) { drawHud(w, tier); drawBanner(); }
      if (dbg) drawDebug(dbg);
    },
  };
})();
