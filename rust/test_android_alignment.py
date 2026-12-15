import unittest

from check_android_alignment import check_loads


class AlignmentTest(unittest.TestCase):
    segment = " LOAD 0x0020 0x4020 0x4020 0x020 0x020 R E "

    def test_multiple_segments(self):
        headers = self.segment + "0x4000\n LOAD 0x0 0x0 0x0 0x30 0x30 RW 0x10000"
        self.assertEqual(check_loads(headers), ["0x4000", "0x10000"])

    def test_one_misaligned_segment_fails(self):
        with self.assertRaises(ValueError):
            check_loads(self.segment + "0x4000\n" + self.segment + "0x1000")

    def test_invalid_segment_layout(self):
        for align in ("0x5000", "0x10000"):
            with self.subTest(align=align), self.assertRaises(ValueError):
                check_loads(self.segment + align)

    def test_missing_or_truncated_load(self):
        for headers in (" ELF Header", " LOAD 0x0 0x0 0x4000"):
            with self.subTest(headers=headers), self.assertRaises(ValueError):
                check_loads(headers)
