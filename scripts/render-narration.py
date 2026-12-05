"""Pre-record narration for the demo lessons with the same Kokoro voices the app uses.

Usage (from the repo root):
  pip install kokoro-onnx soundfile          # plus ffmpeg on PATH
  # model files: https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0
  npx tsx scripts/narration-texts.ts > /tmp/texts.json
  python scripts/render-narration.py /tmp/texts.json public/narration path/to/kokoro-v1.0.onnx path/to/voices-v1.0.bin

Files are named like lib/narrator.ts names clips (FNV-1a of "voice:text"), and
public/narration/manifest.json maps each name to its file and duration, so the
player uses them instantly instead of generating on the learner's device.
"""
import json, sys, subprocess, os
import soundfile as sf
from kokoro_onnx import Kokoro

def fnv(key):
    h = 2166136261
    for ch in key:
        # JS charCodeAt: UTF-16 code units
        for unit in ([ord(ch)] if ord(ch) < 0x10000 else [0xD800 + ((ord(ch) - 0x10000) >> 10), 0xDC00 + ((ord(ch) - 0x10000) & 0x3FF)]):
            h = ((h ^ unit) * 16777619) & 0xFFFFFFFF
    return h

def b36(n):
    s = ""
    while True:
        n, r = divmod(n, 36); s = "0123456789abcdefghijklmnopqrstuvwxyz"[r] + s
        if n == 0: return s

def js_len(key):
    return sum(1 if ord(c) < 0x10000 else 2 for c in key)

texts = json.load(open(sys.argv[1])); out = sys.argv[2]
k = Kokoro(sys.argv[3], sys.argv[4])
manifest = {}
for voice in ["af_heart", "am_michael", "bf_emma", "bm_george"]:
    lang = "en-gb" if voice.startswith("b") else "en-us"
    os.makedirs(f"{out}/{voice}", exist_ok=True)
    for t in texts:
        key = f"{voice}:{t}"
        name = f"{b36(fnv(key))}-{js_len(key)}"
        samples, sr = k.create(t, voice=voice, speed=1.0, lang=lang)
        wav = f"/tmp/{name}.wav"; sf.write(wav, samples, sr)
        mp3 = f"{out}/{voice}/{name}.mp3"
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", wav, "-ac", "1", "-b:a", "64k", mp3], check=True)
        manifest[name] = {"src": f"/narration/{voice}/{name}.mp3", "duration": round(len(samples) / sr, 3)}
        print(voice, name, round(len(samples)/sr,2), flush=True)
json.dump(manifest, open(f"{out}/manifest.json", "w"), indent=0)
