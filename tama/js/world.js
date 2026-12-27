/* ===== たまくずし — シミュレーション =====
   DOM も時計も Math.random も使わない。step(w) が 1/60 秒を 1 回進めるだけ。
   同じ状態から同じ角度で撃てば必ず同じ結果になる（途中保存とテストの土台）。

   盤は 7 列 × 11 段、1 マス 50。0 段目は常に空けておき、玉が裏に回れるようにする。 */

T.Cfg = {
  COLS: 7, ROWS: 11, S: 50, W: 350, H: 550,
  LAST: 10,              // ブロックがこの段に来たら終わり（床に接する段）
  R: 7, SPEED: 10,       // 半径、1 ティックの移動量
  MIN_VY: .12,           // 真横に往復し続けないための最小の縦成分（速さに対する比）
  MIN_ANGLE: .14,        // 水平からの最小の発射角（ラジアン）
  EVERY: 5,              // 何段ごとに強化を選ぶか
  CLEAR_BALLS: 2, CLEAR_SCORE: 100,   // 全消しボーナス：玉の数と、1 段あたりの点
  STALL: 1500,           // 発射も着地も破壊もないままこれだけ続いたら、閉じ込められたとみなして落とす
  MAX_LIVE: 400,         // 分裂で増えすぎないための上限
};

T.Upgrades = {
  balls:   { name: "玉をふやす",   max: 99, desc: (l, w) => "玉が " + T.World.ballGain(w) + " 個ふえる" },
  power:   { name: "威力アップ",   max: 99, desc: () => "1回あたりのダメージ +1" },
  bomb:    { name: "はじける",     max: 4,  desc: (l) => "壊すとまわりに爆発（元の数字の" + 20 * (l + 1) + "%）" },
  pierce:  { name: "つらぬく",     max: 6,  desc: (l) => "最初の " + (l + 1) + " 回はブロックを貫通" },
  crit:    { name: "会心",         max: 5,  desc: (l) => 10 * (l + 1) + "% の確率でダメージ3倍" },
  split:   { name: "分裂",         max: 4,  desc: (l) => 20 * (l + 1) + "% の確率で最初の1回に分裂" },
  thunder: { name: "かみなり",     max: 4,  desc: (l) => "当たると " + 4 * (l + 1) + "% で別のブロックに落雷" },
  bonus:   { name: "おまけ",       max: 3,  desc: (l) => "盤上の＋玉が " + (l + 2) + " 個ぶんになる" },
  soda:    { name: "ソーダ噴射",   max: 99, desc: () => "今すぐ下の3段をまるごと消す（1回だけ）" },
};

T.World = (function () {
  const C = T.Cfg, N = C.COLS * C.ROWS;
  const lv = (w, k) => w.up[k] || 0;
  const cellX = (i) => (i % C.COLS + .5) * C.S;
  const cellY = (i) => ((i / C.COLS | 0) + .5) * C.S;

  function runtime(w) {          // 保存しない、発射中だけの状態
    w.live = []; w.left = 0; w.t = 0; w.gain = 0; w.nextX = -1; w.hits = 0; w.end = 0; w.drop = false;
    w.vx = 0; w.vy = 0; w.ev = [];
    return w;
  }

  function create(seed, ballId) {
    const kind = T.Balls.byId(ballId) || T.Balls.list[0];
    const w = runtime({
      rs: seed >>> 0, ball: kind.id, round: 1, balls: kind.balls, sx: C.W / 2,
      up: Object.assign({}, kind.up), cells: new Array(N).fill(null),
      choices: null, phase: "aim", score: 0, broken: 0,
    });
    spawn(w);
    return w;
  }

  /* ブロックの数字。序盤は 1 ずつ、後半は 4 乗で加速する（強化が掛け算で効くため）。
     係数はボットの成績で決めた：3 乗以下だと強化に追いつけず、終わらないゲームになる */
  const baseHp = (r) => Math.max(1, Math.round(r + r * r / 8 + r * r * r * r / 4800));
  const ballGain = (w) => 3 + Math.floor(w.round / 8);

  function spawn(w) {
    const r = w.round, cols = [];
    const p = Math.min(.68, .42 + r * .006);
    for (let c = 0; c < C.COLS; c++) if (T.rand(w) < p) cols.push(c);
    if (!cols.length) cols.push(T.rand(w) * C.COLS | 0);
    if (cols.length === C.COLS) cols.splice(T.rand(w) * C.COLS | 0, 1);   // 必ずすき間を残す
    for (const c of cols) {
      const k = T.rand(w);
      const type = r >= 8 && k < .07 ? "bomb" : r >= 4 && k < .2 ? "hard" : "block";
      const hp = baseHp(r) * (type === "hard" ? 2 : 1);
      w.cells[C.COLS + c] = { k: type, hp, max: hp };
    }
    const free = [];
    for (let c = 0; c < C.COLS; c++) if (cols.indexOf(c) < 0) free.push(c);
    w.cells[C.COLS + free[T.rand(w) * free.length | 0]] = { k: "ball", hp: 0, max: 0 };
  }

  const event = (w, t, x, y, n) => { if (w.ev.length < 300) w.ev.push({ t, x, y, n }); };

  function pick(w, i) {
    w.cells[i] = null;
    w.gain += 1 + lv(w, "bonus");
    event(w, "get", cellX(i), cellY(i), 1 + lv(w, "bonus"));
  }

  function damage(w, i, n) {
    const b = w.cells[i];
    if (!b || b.k === "ball") return;
    b.hp -= n;
    b.hitAt = w.t;
    if (b.hp > 0) return;
    // 先に消してから連鎖させる（同じブロックに戻ってこないので必ず止まる）
    w.cells[i] = null;
    w.broken++;
    w.end = w.t + C.STALL;
    w.score += b.max * 10;
    event(w, "break", cellX(i), cellY(i), b.max);
    checkClear(w);
    const rate = (b.k === "bomb" ? 1 : 0) + .2 * lv(w, "bomb");
    if (rate > 0) {
      event(w, "boom", cellX(i), cellY(i), b.k === "bomb" ? 2 : 1);
      const c = i % C.COLS, r = i / C.COLS | 0, d = Math.ceil(b.max * rate);
      for (let y = r - 1; y <= r + 1; y++) for (let x = c - 1; x <= c + 1; x++) {
        if (x >= 0 && x < C.COLS && y >= 0 && y < C.ROWS) damage(w, y * C.COLS + x, d);
      }
    }
  }

  // 盤からブロックが無くなったら全消し。ブロックを消した直後にだけ呼ぶ
  function checkClear(w) {
    if (w.cells.some((q) => q && q.k !== "ball")) return;
    w.balls += C.CLEAR_BALLS;
    w.score += w.round * C.CLEAR_SCORE;
    event(w, "clear", C.W / 2, C.H * .42, w.round * C.CLEAR_SCORE);
  }

  function strike(w, b, i) {
    w.hits++;
    let d = 1 + lv(w, "power");
    const crit = lv(w, "crit") && T.rand(w) < .1 * lv(w, "crit");
    if (crit) d *= 3;
    event(w, crit ? "crit" : "hit", b.x, b.y, w.hits);
    damage(w, i, d);
    if (lv(w, "thunder") && T.rand(w) < .04 * lv(w, "thunder")) {
      const t = [];
      for (let k = 0; k < N; k++) if (w.cells[k] && w.cells[k].k !== "ball") t.push(k);
      if (t.length) {
        const k = t[T.rand(w) * t.length | 0];
        event(w, "zap", cellX(k), cellY(k), 0);
        damage(w, k, 5 * (1 + lv(w, "power")));
      }
    }
    if (b.fresh) {
      b.fresh = false;
      if (lv(w, "split") && T.rand(w) < .2 * lv(w, "split") && w.live.length < C.MAX_LIVE) {
        const a = Math.atan2(b.vy, b.vx) + (T.rand(w) < .5 ? .35 : -.35);
        const c = ball(b.x, b.y, Math.cos(a) * C.SPEED, Math.sin(a) * C.SPEED, b.p);
        c.fresh = false;
        w.live.push(c);
      }
    }
  }

  const ball = (x, y, vx, vy, p) => ({ x, y, px: x, py: y, vx, vy, p, thru: -1, fresh: true });

  // 縦の動きが小さすぎると永遠に左右を往復するので、最小値まで起こす
  function steer(b) {
    const m = C.MIN_VY * C.SPEED;
    if (Math.abs(b.vy) < m) {
      b.vy = b.vy < 0 ? -m : m;
      b.vx = (b.vx < 0 ? -1 : 1) * Math.sqrt(C.SPEED * C.SPEED - m * m);
    }
  }

  /* 玉を半ティック進める。床に着いたら true。
     onHit が無いときは軌道の下見（盤を変えない・貫通しない）。 */
  function advance(w, b, onHit) {
    const R = C.R, S = C.S;
    b.x += b.vx * .5; b.y += b.vy * .5;
    let bounced = false;
    if (b.x < R) { b.x = 2 * R - b.x; b.vx = Math.abs(b.vx); bounced = true; }
    else if (b.x > C.W - R) { b.x = 2 * (C.W - R) - b.x; b.vx = -Math.abs(b.vx); bounced = true; }
    if (b.y < R) { b.y = 2 * R - b.y; b.vy = Math.abs(b.vy); bounced = true; }
    if (b.y >= C.H - R && b.vy > 0) { b.y = C.H - R; return true; }

    let touching = false;
    /* いちばん深くめり込んだ相手から順に押し出す。こうすると隣り合うブロックの
       継ぎ目の「角」に引っかかって、平らな面で変な方向へ跳ねることがない。 */
    for (let n = 0; n < 4; n++) {
      let best = -1, depth = 0, nx = 0, ny = 0;
      const c0 = Math.max(0, (b.x - R) / S | 0), c1 = Math.min(C.COLS - 1, (b.x + R) / S | 0);
      const r0 = Math.max(0, (b.y - R) / S | 0), r1 = Math.min(C.ROWS - 1, (b.y + R) / S | 0);
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const i = r * C.COLS + c, q = w.cells[i];
        if (!q) continue;
        if (q.k === "ball") {
          const dx = b.x - cellX(i), dy = b.y - cellY(i);
          if (onHit && dx * dx + dy * dy < (R + 13) * (R + 13)) pick(w, i);
          continue;
        }
        const x0 = c * S, y0 = r * S;
        const qx = T.clamp(b.x, x0, x0 + S), qy = T.clamp(b.y, y0, y0 + S);
        let dx = b.x - qx, dy = b.y - qy, d = Math.sqrt(dx * dx + dy * dy), dep;
        if (d >= R) continue;
        if (i === b.thru) { touching = true; continue; }
        if (d > 0) { dep = R - d; dx /= d; dy /= d; }
        else {           // 中心まで入り込んだ：いちばん近い面へ出す
          const l = b.x - x0, rr = x0 + S - b.x, t = b.y - y0, u = y0 + S - b.y, m = Math.min(l, rr, t, u);
          dx = m === l ? -1 : m === rr ? 1 : 0;
          dy = dx ? 0 : m === t ? -1 : 1;
          dep = R + m;
        }
        if (dep > depth) { best = i; depth = dep; nx = dx; ny = dy; }
      }
      if (best < 0) break;
      if (onHit && b.p > 0) {
        b.p--; b.thru = best; touching = true;
        onHit(w, b, best);
        continue;
      }
      b.x += nx * depth; b.y += ny * depth;
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        b.vx -= 2 * vn * nx; b.vy -= 2 * vn * ny;
        steer(b);
        bounced = true;
        if (onHit) onHit(w, b, best);
      }
    }
    if (!touching) b.thru = -1;
    b.bounced = bounced;
    return false;
  }

  function shoot(w, angle) {     // angle: 0 = 右, -π/2 = 真上
    if (w.phase !== "aim" || !isFinite(angle)) return false;
    angle = clampAngle(angle);
    const sx = w.sx, ev = w.ev;
    runtime(w);
    w.sx = sx; w.ev = ev;
    w.vx = Math.cos(angle) * C.SPEED; w.vy = Math.sin(angle) * C.SPEED;
    w.left = w.balls;
    w.phase = "shoot";
    return true;
  }
  const clampAngle = (a) => T.clamp(a, -Math.PI + C.MIN_ANGLE, -C.MIN_ANGLE);

  function step(w) {
    if (w.phase !== "shoot") return;
    const gap = w.balls > 80 ? 2 : w.balls > 40 ? 3 : 4;
    if (w.left > 0) w.end = w.t + C.STALL;
    if (w.left > 0 && w.t % gap === 0) {
      w.live.push(ball(w.sx, C.H - C.R, w.vx, w.vy, lv(w, "pierce")));
      w.left--;
    }
    w.t++;
    // 進みがある限り打ち切らない。止まったときも消さずに、ブロックをすり抜けて床まで落とす
    if (w.t >= w.end) w.drop = true;
    let k = 0;
    const n = w.live.length;     // この step で分裂した玉は次から動かす
    for (let i = 0; i < w.live.length; i++) {
      const b = w.live[i];
      if (i < n) {
        b.px = b.x; b.py = b.y;
        if (w.drop ? fall(b) : advance(w, b, strike) || advance(w, b, strike)) {
          if (!w.drop) w.end = w.t + C.STALL;
          if (w.nextX < 0) w.nextX = T.clamp(b.x, C.R, C.W - C.R);
          continue;
        }
      }
      w.live[k++] = b;
    }
    w.live.length = k;
    if (!k && !w.left) endTurn(w);
  }
  function fall(b) {
    b.vx = 0; b.vy = C.SPEED;
    b.y = Math.min(C.H - C.R, b.y + C.SPEED);
    return b.y >= C.H - C.R;
  }

  function recall(w) { if (w.phase === "shoot") endTurn(w); }

  function endTurn(w) {
    w.live.length = 0; w.left = 0;
    if (w.nextX >= 0) w.sx = w.nextX;
    let dead = false;
    for (let i = N - 1; i >= C.COLS; i--) {
      const q = w.cells[i - C.COLS];
      w.cells[i] = null;
      if (!q) continue;
      const r = i / C.COLS | 0;
      if (r >= C.LAST && q.k === "ball") { w.gain += 1; continue; }   // 取り逃しも 1 個はもらえる
      if (r >= C.LAST) dead = true;
      w.cells[i] = q;
    }
    w.balls += w.gain; w.gain = 0;
    if (dead) { w.phase = "over"; return; }
    w.round++;
    spawn(w);
    if (w.round % C.EVERY === 0) { w.choices = draw(w); w.phase = "choose"; }
    else w.phase = "aim";
  }

  function draw(w) {
    const pool = Object.keys(T.Upgrades).filter((k) =>
      lv(w, k) < T.Upgrades[k].max && (k !== "soda" || w.round >= 15));
    const out = [];
    while (out.length < 3 && pool.length) out.push(pool.splice(T.rand(w) * pool.length | 0, 1)[0]);
    return out;
  }

  function choose(w, n) {
    if (w.phase !== "choose" || !w.choices[n]) return false;
    const k = w.choices[n];
    if (k === "balls") w.balls += ballGain(w);
    else if (k === "soda") {
      let rows = 0;
      for (let r = C.ROWS - 1; r > 0 && rows < 3; r--) {
        let any = false;
        for (let c = 0; c < C.COLS; c++) {
          const i = r * C.COLS + c, q = w.cells[i];
          if (!q || q.k === "ball") continue;
          any = true;
          w.cells[i] = null; w.broken++; w.score += q.max * 10;
          event(w, "break", cellX(i), cellY(i), q.max);
        }
        if (any) rows++;
      }
      if (rows) checkClear(w);
    } else w.up[k] = lv(w, k) + 1;
    w.choices = null;
    w.phase = "aim";
    return true;
  }

  /* 狙いの点線。2 回目の跳ね返りか maxTicks まで。戻り値は [x,y,x,y,…] */
  function preview(w, angle, maxTicks) {
    angle = clampAngle(angle);
    const b = ball(w.sx, C.H - C.R, Math.cos(angle) * C.SPEED, Math.sin(angle) * C.SPEED, 0);
    const pts = [];
    let bounces = 0, after = 0;
    for (let i = 0; i < maxTicks * 2; i++) {
      if (advance(w, b, null)) break;
      if (b.bounced) { bounces++; if (bounces >= 2) break; }
      if (bounces && ++after > 24) break;
      if (i % 4 === 3) pts.push(b.x, b.y);
    }
    return pts;
  }

  /* 途中保存。発射中は呼ばれても保存できない（null）＝その手の発射前の保存が生きる */
  const KEYS = ["rs", "ball", "round", "balls", "sx", "up", "cells", "choices", "phase", "score", "broken"];
  function save(w) {
    if (w.phase !== "aim" && w.phase !== "choose") return null;
    const o = {};
    for (const k of KEYS) o[k] = w[k];
    o.cells = w.cells.map((q) => (q ? [q.k, q.hp, q.max] : 0));
    return JSON.parse(JSON.stringify(o));
  }
  function restore(o) {          // 壊れたデータなら null
    try {
      const int = (v, a) => Number.isInteger(v) && v >= a;
      if (!int(o.rs, 0) || !int(o.round, 1) || !int(o.balls, 1) || !int(o.score, 0) || !int(o.broken, 0)) return null;
      if (!(o.sx >= 0 && o.sx <= C.W) || o.cells.length !== N || !T.Balls.byId(o.ball)) return null;
      if (o.phase !== "aim" && o.phase !== "choose") return null;
      if (o.phase === "choose" && !(o.choices.length && o.choices.every((k) => T.Upgrades[k]))) return null;
      for (const k of Object.keys(o.up)) if (!T.Upgrades[k] || !int(o.up[k], 0)) return null;
      const cells = o.cells.map((q) => {
        if (!q) return null;
        if (["block", "hard", "bomb", "ball"].indexOf(q[0]) < 0 || !int(q[1], 0) || !int(q[2], 0)) throw 0;
        return { k: q[0], hp: q[1], max: q[2] };
      });
      const w = {};
      for (const k of KEYS) w[k] = o[k];
      w.up = Object.assign({}, o.up);
      w.cells = cells;
      return runtime(w);
    } catch (e) { return null; }
  }

  return { create, shoot, step, recall, choose, preview, save, restore, baseHp, ballGain, clampAngle, cellX, cellY };
})();
