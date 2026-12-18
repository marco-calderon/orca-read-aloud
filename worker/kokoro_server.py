"""Long-running Kokoro helper for the Read Aloud Orca plugin.

Reads one JSON request per line on stdin and writes one JSON answer per line on stdout.

  {"id": 1, "op": "synth", "text": "...", "words": ["..."], "voice": "af_heart",
   "speed": 1.0, "lang": "en-us", "out": "/path/clip.wav"}
  -> {"id": 1, "ok": true, "duration": 1.23, "phonemes": [3, 5, ...]}

  {"id": 2, "op": "voices"} -> {"id": 2, "ok": true, "voices": ["af_heart", ...]}

The first line it writes is {"ready": true} once the model is loaded, or
{"ready": false, "error": "..."} when it cannot load.
"""

import argparse
import json
import os
import re
import sys
import wave

STRESS = re.compile(r"[\sˈˌːˑ]")


def reply(message):
    sys.stdout.write(json.dumps(message) + "\n")
    sys.stdout.flush()


def write_wav(path, samples, sample_rate):
    import numpy as np

    pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2")
    tmp = path + ".part"
    with wave.open(tmp, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(sample_rate)
        out.writeframes(pcm.tobytes())
    os.replace(tmp, path)


def phoneme_counts(kokoro, words, lang):
    counts = []
    for word in words:
        try:
            counts.append(len(STRESS.sub("", kokoro.tokenizer.phonemize(word, lang))))
        except Exception:
            counts.append(None)
    return counts


def handle(kokoro, request):
    op = request.get("op")
    if op == "voices":
        return {"voices": sorted(kokoro.get_voices())}
    if op == "synth":
        text = request["text"]
        lang = request.get("lang") or "en-us"
        samples, sample_rate = kokoro.create(
            text,
            voice=request.get("voice") or "af_heart",
            speed=float(request.get("speed") or 1.0),
            lang=lang,
        )
        write_wav(request["out"], samples, sample_rate)
        return {
            "duration": len(samples) / sample_rate,
            "sampleRate": sample_rate,
            "phonemes": phoneme_counts(kokoro, request.get("words") or [], lang),
        }
    raise ValueError(f"unknown op: {op}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--voices", required=True)
    args = parser.parse_args()
    try:
        from kokoro_onnx import Kokoro

        kokoro = Kokoro(args.model, args.voices)
    except Exception as error:  # noqa: BLE001 - report any load failure to the worker
        reply({"ready": False, "error": f"{type(error).__name__}: {error}"})
        return
    reply({"ready": True})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        request_id = None
        try:
            request = json.loads(line)
            request_id = request.get("id")
            reply({"id": request_id, "ok": True, **handle(kokoro, request)})
        except Exception as error:  # noqa: BLE001 - one bad request must not stop the helper
            reply({"id": request_id, "ok": False, "error": f"{type(error).__name__}: {error}"})


if __name__ == "__main__":
    main()
