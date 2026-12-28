"""読みあげの 録音（voice/*.mp3）と 一覧（js/voice-index.js）を つくる。

声: VOICEVOX:No.7（読み聞かせ）。個人・非商用の 利用。クレジット表記「VOICEVOX:No.7」が 必要
    （保護者メニューの「こえの しゅるい」の 下に 出している。消さないこと）。

準備（どれも GitHub の Releases から。リポジトリには 入れない）:
  VOICEVOX/voicevox_core 0.16.0 の wheel / VOICEVOX/onnxruntime-builder 1.17.3 /
  VOICEVOX/voicevox_vvm 0.16.0 の 6.vvm / open_jtalk_dic_utf_8-1.11 / ffmpeg / pip の pyopenjtalk-plus
  これらを 1つの フォルダー（VV）に おき、ort/ と dic/ に 展開する。

使い方:
  node scripts/collect-voice.mjs texts.json
  python scripts/build-voice.py VV texts.json [しごと番号 しごとの数]   … ある ファイルは とばす
  python scripts/build-voice.py --index texts.json                      … 一覧を 書き、使わない 録音を 消す
"""
import glob, json, os, re, subprocess, sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.environ.get("VOICE_OUT") or os.path.join(ROOT, "voice")
STYLE = 31  # No.7 読み聞かせ

SPEED = 1.3  # 読み聞かせは ふつうの 話し方より 4わり ほど おそいので、少し はやめる


def unit_query(syn, t):
    """文の 途中の 部品（「5は」など）。前後に ことばを つけて 声の 高さを きめ、その 部分だけ とりだす"""
    from voice_reading import aquestalk
    k = aquestalk(t).rstrip("？")
    n = len(re.split("[/、]", k))
    pre = "サン'/タス'/" if re.match(r"[\d〔]", t) and re.search("[は。]$", t) else ""
    post = "" if t[-1] in "。！？" else "、ゴ'ワ" if t[-1] in "、," else "/ゴ'ワ"
    q = syn.create_audio_query_from_kana(pre + k + post + ("？" if t[-1] == "？" else ""), STYLE)
    a = 2 if pre else 0
    ph = q.accent_phrases[a:a + n]
    ph[-1].pause_mora = None
    q.accent_phrases = ph
    return q


def trim_delay(path):
    """MP3 の はじめに かならず 入る 無音（2フレーム = 0.048秒）を とる。リザーバーなしなので フレーム単位で 切れる"""
    b, p = open(path, "rb").read(), 0
    for _ in range(2):
        assert b[p] == 0xFF and b[p + 1] & 0xF6 == 0xF2, "MPEG2 Layer3 では ない"
        p += 72 * 32000 // 24000 + (b[p + 2] >> 1 & 1)
    open(path, "wb").write(b[p:])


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
    from voice_reading import aquestalk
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
        t, unit = x["text"], x.get("unit")
        q = unit_query(syn, t) if unit else syn.create_audio_query_from_kana(aquestalk(t), STYLE)
        q.speed_scale = SPEED
        q.pause_length_scale = 1.0
        q.pre_phoneme_length = 0.05
        q.post_phoneme_length = 0.3 if re.search(r"[。！？!?]」?$", t) else 0.12
        if unit:                        # 部品は すきまなく つなぐ。間は 「、」「。」の あとだけ
            q.pre_phoneme_length = 0.03
            q.post_phoneme_length = 0.3 if t[-1] in "。！？" else 0.3 if t[-1] == "、" else 0.17 if t[-1] == "," else 0.0
        wav = syn.synthesis(q, STYLE)
        # ヘッダーなしの CBR に すると、そのまま つなげて 1本の 音声に できる
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", "-", "-ac", "1", "-ar", "24000", "-b:a", "32k", "-af", GAIN,
                        "-write_xing", "0", *(["-reservoir", "0"] if unit else []), "-id3v2_version", "0", "-f", "mp3", path + ".tmp"], input=wav, check=True)
        if unit:
            trim_delay(path + ".tmp")
        os.replace(path + ".tmp", path)


GAIN = "volume=8dB,alimiter=limit=0.9:level=false"
main()
