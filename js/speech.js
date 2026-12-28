/* ===== よみあげの 文を しぜんに する =====
   DOM に ふれない 純粋な 関数（scripts/test-study.mjs で 試せる）。

   画面の 文は「わかちがき＋ひらがな多め」。そのまま 読ませると 空白ごとに 声が 切れ、
   ひらがなだけの ことばは アクセントが つかず 棒読みに なる。そこで 読む ときだけ
     ① よく 使う ことばを 漢字に もどす（エンジンが 正しい アクセントを つけられる）
     ② 漢字・カタカナ・数字に となりあう 空白を けす
     ③ 1文ずつに 区切って わたす（文の おわりで 自然な「間」と 語尾の 下がりが つく）
   ひらがなどうしの 空白は のこす。「にじは いくつ」を つなげると「俳句」のように
   べつの ことばに 読まれる おそれが あるため。 */

/* うしろに じょし・記号が つづく ときだけ 置きかえる ことば（読みが 1つに きまる もの だけ） */
const SPEECH_NOUNS = {
  "よみ": "読み", "えいご": "英語", "かん字": "漢字", "かんじ": "漢字", "こたえ": "答え", "はんたい": "反対", "いみ": "意味",
  "つぎ": "次", "ぜんぶ": "全部", "もんだい": "問題", "べんきょう": "勉強", "ふくしゅう": "復習", "けいさん": "計算",
  "さいしょ": "最初", "さいご": "最後", "じかん": "時間", "どうぶつ": "動物", "のみもの": "飲み物", "たべもの": "食べ物",
  "くだもの": "果物", "やさい": "野菜", "ともだち": "友達", "きせつ": "季節", "なつ": "夏", "ふゆ": "冬", "たいよう": "太陽",
  "ことば": "言葉", "かいせつ": "解説", "せいかい": "正解", "たしざん": "足し算", "ひきざん": "引き算",
  "かけざん": "掛け算", "わりざん": "割り算", "のこり": "残り", "ちがい": "違い", "ようす": "様子", "ばしょ": "場所",
  "ひらがな": "平仮名", "ゆき": "雪", "ごうけい": "合計", "はたらき": "働き", "でんき": "電気", "どうぐ": "道具",
  "いろ": "色", "さいばい": "栽培", "せいさん": "生産", "いちばん": "一番", "ほうほう": "方法",
};
/* 活用する ことば（うしろは なんでも いい。語の あたまに ある ときだけ） */
const SPEECH_STEMS = {
  "ただしい": "正しい", "ただしく": "正しく", "おおきい": "大きい", "ちいさい": "小さい", "かんがえ": "考え", "おぼえ": "覚え",
  "くらべ": "比べ", "まちがえ": "間違え", "まちがい": "間違い", "しらべ": "調べ", "つかう": "使う", "つかって": "使って",
  "あらわす": "表す", "もとめ": "求め", "かぞえ": "数え", "はじまる": "始まる", "つづく": "続く", "がんばっ": "頑張っ", "かくと": "書くと", "あめの日": "雨の日", "なんじかん": "何時間",
  "さかんな": "盛んな", "つくる": "作る", "つくった": "作った", "ふせぐ": "防ぐ", "むかし": "昔", "ねんがじょう": "年賀状", "文しょうだい": "文章題", "おもち": "お餅",
  "あそび": "遊び", "さむい": "寒い", "とどき": "届き", "さいだい": "最大", "いちばん": "一番",
};
const _alt = (o) => Object.keys(o).sort((a, b) => b.length - a.length).join("|");
const _WORD_START = "(^|[^ぁ-んァ-ヶー一-龥々])";
const _NOUN_RE = new RegExp(`${_WORD_START}(${_alt(SPEECH_NOUNS)})(?=(?:は|が|を|に|で|の|と|も|へ|から|まで|だ|です)|[^ぁ-んァ-ヶー一-龥々]|$)`, "g");
const _STEM_RE = new RegExp(`${_WORD_START}(${_alt(SPEECH_STEMS)})`, "g");

function naturalText(text) {
  let t = String(text);
  t = t.replace(_NOUN_RE, (m, a, w) => a + SPEECH_NOUNS[w]).replace(_STEM_RE, (m, a, w) => a + SPEECH_STEMS[w]);
  t = t.replace(/[\s　]+/g, " ");
  // 記号の となりの 空白は いらない（間は 記号が つくる）
  t = t.replace(/ ?([、。！？!?「」]) ?/g, "$1");
  // 日本語どうしの 空白：どちらかが 漢字・カタカナ・数字なら けす（数字どうしは のこす）
  t = t.replace(/([ぁ-んァ-ヶー一-龥々0-9]) (?=([ぁ-んァ-ヶー一-龥々0-9]))/g, (m, a, b) => {
    const solid = /[ァ-ヶー一-龥々0-9]/;
    if (/[0-9]/.test(a) && /[0-9]/.test(b)) return m;
    return solid.test(a) || solid.test(b) ? a : m;
  });
  return t.trim();
}
/* 1文ずつに 分ける。「。」の あとの とじかっこは 前の 文に つける */
function speechSentences(text) {
  return (String(text).match(/[^。！？!?]*[。！？!?]+」?|[^。！？!?]+$/g) || [])
    .map(s => s.trim().replace(/^[、」]+/, "")).filter(s => /[\p{L}\p{N}]/u.test(s));
}
/* 声の つけかた：ほめる 文は すこし 明るく、といかけは ほんの すこし 高く */
function speechTone(sentence) {
  if (/[！!]」?$/.test(sentence)) return { rate: 1.04, pitch: 1.08 };
  if (/[？?]」?$/.test(sentence)) return { rate: 1, pitch: 1.03 };
  return { rate: 1, pitch: 1 };
}

/* 声の しぜんさ（大きい ほど 自然）。名前は OS の 言語で かわるので voiceURI も 見る。
   iOS / macOS は「Kyoko（拡張）」のような 高品質版と、標準の かんい版が おなじ「Kyoko」で ならぶ。 */
function voiceScore(v, online) {
  const s = `${v.name || ""} ${v.voiceURI || ""}`;
  let n = 20;
  if (/eloquence|\b(Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/i.test(s)) n = 0;   // ロボットっぽい 声
  else if (/premium|プレミアム/i.test(s)) n = 100;
  else if (/siri/i.test(s)) n = 95;
  else if (/natural|neural/i.test(s)) n = 90;                 // Edge の Nanami / Keita など
  else if (/enhanced|拡張/i.test(s)) n = 80;
  else if (/Google 日本語/.test(s)) n = 70;
  else if (/O-?ren|Kyoko|Otoya|Hattori/i.test(s)) n = 40;     // かんい版
  else if (/Nanami|Ayumi|Keita|Sayaka|Haruka|Ichiro/i.test(s)) n = 35;
  if (online === false && v.localService === false) n -= 200;  // オフラインでは 出ない 声
  return n;
}

/* 録音が ない 文を、録音ずみの 小さな 部品に 分ける（算数の「15ひく｜5は｜10、｜のこり｜5を ひいて」）。
   切れ目は「、」の あとと 数字の まえ。大きい 数は 千の くらいで、小数 2けたは 点の あとで 分けて 種類を へらす。
   部品の 録音は voiceKey("+" + 部品)。文と べつの 名前に するのは、つないだ ときの 声の 高さで 録音して あるから。 */
function voiceUnits(sentence) {
  return String(sentence)
    .replace(/(^|[^\d.])(\d{1,3})(\d{3})(?![\d.])/g, (m, a, th, r) => r === "000" ? m : `${a}${th}000|${+r}`)
    .replace(/(\d+)\.(\d\d+)(?!\d)/g, "$1てん|〔$2〕")
    .replace(/、/g, "、|")
    .replace(/(^|[^\d.〔])(?=\d)/g, "$1|")
    .replace(/ぶんの\|(?=\d)/g, "ぶんの")
    .replace(/([\d〕](?:の|より|は|を)) ?(?=ほうが|大き|小さ|おなじ|やくすう|ばいすう|公|わりきれる|次の)/g, "$1|")
    .replace(/([\d〕]) ?(?=だいなり|しょうなり|を[十百]の)/g, "$1|")
    .replace(/(^|[^\d.])(\d{3})(?=かける)/g, "$1$2|")
    .split("|").map(s => s.trim().replace(/^[「」]+(?=.)/, "").replace(/「$/, "")).filter(s => /[\p{L}\p{N}]/u.test(s));
}

/* ===== 録音した 声（voice/*.mp3） =====
   よく 読む 文は VOICEVOX で 先に 録音して ある。ファイル名は「読む 文」から 計算するので、
   文と ファイルの 対応表は いらない（js/voice-index.js は ある ものの 一覧だけ）。
   文を かえたら ファイル名も かわり、録音が ない 文は 端末の 声に もどる。 */
function voiceKey(text) {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x85ebca6b) >>> 0; b = (b ^ (b >>> 13)) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + (b & 0xffff).toString(16).padStart(4, "0");
}
