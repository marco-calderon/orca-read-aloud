"""Tests for the parts of the Kokoro helper that need no model: python3 -m unittest worker/test_kokoro_server.py"""

import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))

from kokoro_server import batch_pause, split_phonemes  # noqa: E402


class SplitPhonemesTest(unittest.TestCase):
    def test_short_text_is_one_batch(self):
        self.assertEqual(split_phonemes("həlˈoʊ wˈɜːld.", 20), ["həlˈoʊ wˈɜːld."])

    def test_cuts_after_a_sentence_stop_first(self):
        text = "aaaa bbbb, cccc. dddd eeee, ffff gggg."
        self.assertEqual(
            split_phonemes(text, 20), ["aaaa bbbb, cccc.", "dddd eeee,", "ffff gggg."]
        )

    def test_cuts_at_a_comma_then_at_a_space(self):
        self.assertEqual(split_phonemes("aaaa bbbb, cccc dddd", 12), ["aaaa bbbb,", "cccc dddd"])
        self.assertEqual(split_phonemes("aaaa bbbb cccc dddd", 12), ["aaaa bbbb", "cccc dddd"])

    def test_cuts_a_long_run_with_no_space(self):
        self.assertEqual(split_phonemes("a" * 25, 10), ["a" * 10, "a" * 10, "a" * 5])

    def test_no_batch_reaches_the_limit_kokoro_breaks_on(self):
        # kokoro_onnx 0.3.9 reads voice[len(tokens)] from a table of 510 rows.
        text = ("wˈʌn tˈuː θɹˈiː " * 200).strip()
        batches = split_phonemes(text)
        self.assertTrue(all(0 < len(b) < 510 for b in batches))
        self.assertEqual(" ".join(batches), text)


class BatchPauseTest(unittest.TestCase):
    def test_longer_after_a_sentence_and_shorter_at_a_higher_speed(self):
        self.assertEqual(batch_pause("dʌn.", 1.0), 0.3)
        self.assertEqual(batch_pause("ənd,", 1.0), 0.12)
        self.assertEqual(batch_pause("dʌn.", 2.0), 0.15)


if __name__ == "__main__":
    unittest.main()
