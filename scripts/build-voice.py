"""読みあげの 録音（voice/*.mp3）と 一覧（js/voice-index.js）を つくる。

声: VOICEVOX:No.7（読み聞かせ）。個人・非商用の 利用。クレジット表記「VOICEVOX:No.7」が 必要
    （保護者メニューの「こえの しゅるい」の 下に 出している。消さないこと）。

準備（どれも GitHub の Releases から。リポジトリには 入れない）:
  VOICEVOX/voicevox_core 0.16.0 の wheel / VOICEVOX/onnxruntime-builder 1.17.3 /
  VOICEVOX/voicevox_vvm 0.16.0 の 6.vvm / open_jtalk_dic_utf_8-1.11 / ffmpeg
  これらを 1つの フォルダー（VV）に おき、ort/ と dic/ に 展開する。

使い方:
  node scripts/collect-voice.mjs texts.json
  python scripts/build-voice.py VV texts.json [しごと番号 しごとの数]   … ある ファイルは とばす
  python scripts/build-voice.py --index texts.json                      … 一覧を 書き、使わない 録音を 消す
"""
import glob, json, os, re, subprocess, sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "voice")
STYLE = 31  # No.7 読み聞かせ

# 辞書が 読みまちがえる ことば（録音の ときだけ 置きかえる。ファイル名は もとの 文から つくる）
READ = [
    ("佐渡", "さど"), ("平野", "へいや"), ("平地", "へいち"), ("黄色", "きいろ"), ("日本一人口", "日本一、人口"),
    ("約5分の1", "約ごぶんのいち"), ("結ろ", "けつろ"), ("臨機応な", "りんきおうな"), ("因果応な", "いんがおうな"),
    ("品行方な", "ひんこうほうな"), ("一日千な", "いちじつせんな"), ("一長一な", "いっちょういちな"),
    ("文月", "ふみづき"), ("港町", "みなとまち"), ("西高東低", "せいこうとうてい"), ("東高西低", "とうこうせいてい"),
    ("南高北低", "なんこうほくてい"), ("北高南低", "ほっこうなんてい"), ("表に見える", "おもてに見える"),
    ("笑う門、かど、", "笑うかど"), ("笑う門、かど", "笑うかど"), ("へいや、へいや", "へいや"),
]
WHOLE = {"滴": "てき", "疑": "ぎ", "正しい答えは、疑。": "正しい答えは、ぎ。", "正しい答えは、滴。": "正しい答えは、てき。"}


def reading(t):
    if t in WHOLE:
        return WHOLE[t]
    for a, b in READ:
        t = t.replace(a, b)
    return t


def query(syn, t):
    """わかちがきの 空白と「」は 長い 間に なるので つめる。空白は、とっても 読みが かわらない ときだけ とる"""
    q = syn.create_audio_query(t, STYLE)
    kana = lambda x: "".join(m.text for a in x.accent_phrases for m in a.moras)
    parts, pos = t.split(" "), 1
    while pos < len(parts):          # 空白を 1つずつ ためす
        c = parts[:pos - 1] + [parts[pos - 1] + parts[pos]] + parts[pos + 1:]
        q2 = syn.create_audio_query(" ".join(c), STYLE)
        if kana(q2) == kana(q):
            parts, q = c, q2
        else:
            pos += 1
    if "「" in t:
        for a in q.accent_phrases:
            if a.pause_mora:
                if isinstance(a.pause_mora, dict):   # voicevox_core 0.16.0 では ここだけ dict で かえる
                    a.pause_mora["vowel_length"] *= 0.4
                else:
                    a.pause_mora.vowel_length *= 0.4
    return q


def index(texts):
    keys = {x["key"] for x in texts}
    have = {f[:-4] for f in os.listdir(OUT) if f.endswith(".mp3")}
    for k in have - keys:
        os.remove(os.path.join(OUT, k + ".mp3"))
    keys &= have
    with open(os.path.join(ROOT, "js", "voice-index.js"), "w", encoding="utf-8") as f:
        f.write("/* 自動生成（scripts/build-voice.py）。録音が ある 文の かぎ（voiceKey）を 12文字ずつ つなげた もの。\n"
                "   音声: VOICEVOX:No.7 */\n"
                'const VOICE_CLIPS = new Set("' + "".join(sorted(keys)) + '".match(/.{12}/g));\n')
    print(len(keys), "clips")


def main():
    if sys.argv[1] == "--index":
        return index(json.load(open(sys.argv[2], encoding="utf-8")))
    from voicevox_core.blocking import Onnxruntime, OpenJtalk, Synthesizer, VoiceModelFile
    vv, texts = sys.argv[1], json.load(open(sys.argv[2], encoding="utf-8"))
    n, of = (int(sys.argv[3]), int(sys.argv[4])) if len(sys.argv) > 4 else (0, 1)
    os.makedirs(OUT, exist_ok=True)
    ort = Onnxruntime.load_once(filename=glob.glob(vv + "/ort/**/*.so*", recursive=True)[0])
    syn = Synthesizer(ort, OpenJtalk(glob.glob(vv + "/dic/*")[0]), cpu_num_threads=1)
    with VoiceModelFile.open(vv + "/6.vvm") as m:
        syn.load_voice_model(m)
    for x in texts[n::of]:
        path = os.path.join(OUT, x["key"] + ".mp3")
        if os.path.exists(path):
            continue
        t = reading(x["text"])
        q = query(syn, t)
        q.speed_scale = 1.0
        q.pre_phoneme_length = 0.05
        q.post_phoneme_length = 0.3 if re.search(r"[。！？!?]」?$", t) else 0.12
        wav = syn.synthesis(q, STYLE)
        # ヘッダーなしの CBR に すると、そのまま つなげて 1本の 音声に できる
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", "-", "-ac", "1", "-ar", "24000", "-b:a", "32k", "-af", GAIN,
                        "-write_xing", "0", "-id3v2_version", "0", "-f", "mp3", path + ".tmp"], input=wav, check=True)
        os.replace(path + ".tmp", path)


GAIN = "volume=8dB,alimiter=limit=0.9:level=false"
main()
