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

# kokoro_onnx 0.3.9 cuts phonemes into batches of up to 510, then reads voice[len(tokens)] from a
# table of 510 rows: a batch of exactly 510 fails with "index 510 is out of bounds". It also
# does not cut a long run with no punctuation. Long text (a whole rewritten block) goes through
# split_phonemes instead, with room to spare.
MAX_BATCH = 400

_backends = {}


def cached_phonemizer(original):
    """phonemizer.phonemize() builds a new espeak backend on every call, which takes about
    0.5 s; kokoro_onnx calls it once per sentence and we once per word. Keep one backend per
    language and settings. Calls with other options go to the original function."""
    from phonemizer.backend import EspeakBackend
    from phonemizer.separator import Separator

    separator = Separator(phone="", syllable="", word=" ")

    def phonemize(text, language="en-us", preserve_punctuation=False, with_stress=False, **rest):
        if rest or not isinstance(text, (str, list)):
            return original(
                text,
                language,
                preserve_punctuation=preserve_punctuation,
                with_stress=with_stress,
                **rest,
            )
        key = (language, preserve_punctuation, with_stress)
        backend = _backends.get(key)
        if backend is None:
            backend = EspeakBackend(
                language, preserve_punctuation=preserve_punctuation, with_stress=with_stress
            )
            _backends[key] = backend
        lines = [text] if isinstance(text, str) else text
        out = backend.phonemize(lines, separator=separator, strip=False, njobs=1)
        return out[0] if isinstance(text, str) else out

    return phonemize


def split_phonemes(phonemes, limit=MAX_BATCH):
    """Batches of at most `limit` characters. A cut goes after a sentence stop when one is in the
    last two thirds of the batch, else after a comma or semicolon, else at a space."""
    batches = []
    rest = phonemes.strip()
    while len(rest) > limit:
        window = rest[:limit]
        cut = -1
        for marks in (".!?", ",;", " "):
            cut = max(window.rfind(mark) for mark in marks)
            if cut >= limit // 3:
                break
        if cut <= 0:
            cut = limit - 1
        batches.append(rest[: cut + 1].strip())
        rest = rest[cut + 1 :].strip()
    if rest:
        batches.append(rest)
    return batches


def batch_pause(batch, speed):
    """Seconds of silence after a batch: Kokoro trims each one, so the join needs its pause."""
    seconds = 0.3 if batch.rstrip()[-1:] in ".!?" else 0.12
    return round(seconds / max(0.5, speed), 3)


def synthesize(kokoro, text, voice, speed, lang):
    """Kokoro audio for text of any length."""
    import numpy as np

    phonemes = kokoro.tokenizer.phonemize(text, lang)
    batches = split_phonemes(phonemes)
    if len(batches) <= 1:
        return kokoro.create(text, voice=voice, speed=speed, lang=lang, phonemes=phonemes or None)
    parts = []
    sample_rate = 24000
    for i, batch in enumerate(batches):
        samples, sample_rate = kokoro.create("", voice=voice, speed=speed, lang=lang, phonemes=batch)
        parts.append(samples)
        if i < len(batches) - 1:
            gap = int(sample_rate * batch_pause(batch, speed))
            parts.append(np.zeros(gap, dtype=samples.dtype))
    return np.concatenate(parts), sample_rate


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
    """Phonemes per word, in one espeak call for the whole sentence."""
    import phonemizer

    try:
        normalized = [kokoro.tokenizer.normalize_text(word) or word for word in words]
        phonemes = phonemizer.phonemize(
            normalized, lang, preserve_punctuation=True, with_stress=True
        )
        return [len(STRESS.sub("", p)) for p in phonemes]
    except Exception:
        return [None] * len(words)


def handle(kokoro, request):
    op = request.get("op")
    if op == "voices":
        return {"voices": sorted(kokoro.get_voices())}
    if op == "synth":
        text = request["text"]
        lang = request.get("lang") or "en-us"
        samples, sample_rate = synthesize(
            kokoro,
            text,
            request.get("voice") or "af_heart",
            float(request.get("speed") or 1.0),
            lang,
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
        import kokoro_onnx.tokenizer as tokenizer
        import phonemizer

        fast = cached_phonemizer(phonemizer.phonemize)
        phonemizer.phonemize = fast
        tokenizer.phonemizer.phonemize = fast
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
