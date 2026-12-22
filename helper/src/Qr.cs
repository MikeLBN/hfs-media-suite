// A QR code of a short text (an address), drawn by the helper itself: byte mode, error correction level M,
// versions 1 to 10 (up to about 210 bytes). After Project Nayuki's QR code generator (MIT), cut down to what's needed.
using System;
using System.Collections.Generic;
using System.Text;

namespace MediaSuiteHelper
{
    static class Qr
    {
        // error correction blocks and codewords per block for level M, versions 1 to 10
        static readonly int[] Blocks = { 0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5 };
        static readonly int[] EccPerBlock = { 0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26 };

        public static int ForceMask = -1; // tests
        public static bool[,] Encode(string text)
        {
            var data = Encoding.UTF8.GetBytes(text ?? "");
            int ver = 0;
            for (int v = 1; v <= 10; v++)
                if (4 + (v < 10 ? 8 : 16) + data.Length * 8 <= DataCodewords(v) * 8) { ver = v; break; }
            if (ver == 0) throw new ArgumentException("That's too long for a QR code here.");

            // the bit stream: byte mode, the length, the bytes, then padding
            var bits = new List<bool>();
            Action<int, int> put = (val, len) => { for (int i = len - 1; i >= 0; i--) bits.Add(((val >> i) & 1) != 0); };
            put(4, 4);
            put(data.Length, ver < 10 ? 8 : 16);
            foreach (var b in data) put(b, 8);
            int capacity = DataCodewords(ver) * 8;
            put(0, Math.Min(4, capacity - bits.Count));
            put(0, (8 - bits.Count % 8) % 8);
            for (int pad = 0xEC; bits.Count < capacity; pad ^= 0xEC ^ 0x11) put(pad, 8);
            var codewords = new byte[bits.Count / 8];
            for (int i = 0; i < bits.Count; i++) if (bits[i]) codewords[i >> 3] |= (byte)(1 << (7 - (i & 7)));

            var all = Interleave(ver, codewords);
            var q = new Grid(ver);
            q.DrawFunctionPatterns();
            q.DrawCodewords(all);
            // the mask with the lowest penalty
            int best = 0; long bestPenalty = long.MaxValue;
            for (int m = 0; m < 8; m++)
            {
                q.ApplyMask(m); q.DrawFormat(m);
                var p = q.Penalty();
                if (p < bestPenalty) { best = m; bestPenalty = p; }
                q.ApplyMask(m); // undo
            }
            if (ForceMask >= 0) best = ForceMask;
            q.ApplyMask(best); q.DrawFormat(best);
            return q.Modules;
        }

        static int RawModules(int ver)
        {
            int result = (16 * ver + 128) * ver + 64;
            if (ver >= 2)
            {
                int numAlign = ver / 7 + 2;
                result -= (25 * numAlign - 10) * numAlign - 55;
                if (ver >= 7) result -= 36;
            }
            return result;
        }
        static int DataCodewords(int ver) { return RawModules(ver) / 8 - EccPerBlock[ver] * Blocks[ver]; }

        static byte[] Interleave(int ver, byte[] data)
        {
            int numBlocks = Blocks[ver], eccLen = EccPerBlock[ver], raw = RawModules(ver) / 8;
            int numShort = numBlocks - raw % numBlocks, shortLen = raw / numBlocks;
            var divisor = Divisor(eccLen);
            var blocks = new List<byte[]>();
            for (int i = 0, k = 0; i < numBlocks; i++)
            {
                int len = shortLen - eccLen + (i < numShort ? 0 : 1);
                var dat = new byte[len]; Array.Copy(data, k, dat, 0, len); k += len;
                var ecc = Remainder(dat, divisor);
                var block = new byte[shortLen + 1];
                Array.Copy(dat, block, len);
                Array.Copy(ecc, 0, block, block.Length - eccLen, eccLen);
                blocks.Add(block);
            }
            var result = new List<byte>();
            for (int i = 0; i < blocks[0].Length; i++)
                for (int j = 0; j < blocks.Count; j++)
                    if (i != shortLen - eccLen || j >= numShort) result.Add(blocks[j][i]);
            return result.ToArray();
        }

        static int Mul(int x, int y)
        {
            int z = 0;
            for (int i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >> 7) * 0x11D); z ^= ((y >> i) & 1) * x; }
            return z;
        }
        static byte[] Divisor(int degree)
        {
            var result = new byte[degree]; result[degree - 1] = 1;
            int root = 1;
            for (int i = 0; i < degree; i++)
            {
                for (int j = 0; j < degree; j++)
                {
                    result[j] = (byte)Mul(result[j], root);
                    if (j + 1 < degree) result[j] ^= result[j + 1];
                }
                root = Mul(root, 0x02);
            }
            return result;
        }
        static byte[] Remainder(byte[] data, byte[] divisor)
        {
            var result = new byte[divisor.Length];
            foreach (var b in data)
            {
                int factor = b ^ result[0];
                Array.Copy(result, 1, result, 0, result.Length - 1);
                result[result.Length - 1] = 0;
                for (int i = 0; i < result.Length; i++) result[i] ^= (byte)Mul(divisor[i], factor);
            }
            return result;
        }

        class Grid
        {
            readonly int ver, size;
            public readonly bool[,] Modules;   // [y, x], true = dark
            readonly bool[,] fixedAt;
            public Grid(int v) { ver = v; size = v * 4 + 17; Modules = new bool[size, size]; fixedAt = new bool[size, size]; }

            void Set(int x, int y, bool dark) { Modules[y, x] = dark; fixedAt[y, x] = true; }

            public void DrawFunctionPatterns()
            {
                for (int i = 0; i < size; i++) { Set(6, i, i % 2 == 0); Set(i, 6, i % 2 == 0); }
                Finder(3, 3); Finder(size - 4, 3); Finder(3, size - 4);
                var pos = AlignPositions();
                for (int i = 0; i < pos.Count; i++)
                    for (int j = 0; j < pos.Count; j++)
                        if (!(i == 0 && j == 0 || i == 0 && j == pos.Count - 1 || i == pos.Count - 1 && j == 0)) Align(pos[i], pos[j]);
                DrawFormat(0); // reserves the area; drawn for real later
                if (ver >= 7)
                {
                    int rem = ver;
                    for (int i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >> 11) * 0x1F25);
                    long bits = (long)ver << 12 | (long)rem;
                    for (int i = 0; i < 18; i++)
                    {
                        bool bit = ((bits >> i) & 1) != 0;
                        int a = size - 11 + i % 3, b = i / 3;
                        Set(a, b, bit); Set(b, a, bit);
                    }
                }
            }
            void Finder(int x, int y)
            {
                for (int dy = -4; dy <= 4; dy++)
                    for (int dx = -4; dx <= 4; dx++)
                    {
                        int dist = Math.Max(Math.Abs(dx), Math.Abs(dy)), xx = x + dx, yy = y + dy;
                        if (xx >= 0 && xx < size && yy >= 0 && yy < size) Set(xx, yy, dist != 2 && dist != 4);
                    }
            }
            void Align(int x, int y)
            {
                for (int dy = -2; dy <= 2; dy++)
                    for (int dx = -2; dx <= 2; dx++) Set(x + dx, y + dy, Math.Max(Math.Abs(dx), Math.Abs(dy)) != 1);
            }
            List<int> AlignPositions()
            {
                var result = new List<int>();
                if (ver == 1) return result;
                int numAlign = ver / 7 + 2;
                int step = (int)Math.Ceiling((ver * 4 + 4) / (double)(numAlign * 2 - 2)) * 2;
                result.Add(6);
                for (int pos = size - 7; result.Count < numAlign; pos -= step) result.Insert(1, pos);
                return result;
            }
            public void DrawFormat(int mask)
            {
                int data = 0 << 3 | mask; // level M is 00
                int rem = data;
                for (int i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
                int bits = (data << 10 | rem) ^ 0x5412;
                Func<int, bool> bit = i => ((bits >> i) & 1) != 0;
                for (int i = 0; i <= 5; i++) Set(8, i, bit(i));
                Set(8, 7, bit(6)); Set(8, 8, bit(7)); Set(7, 8, bit(8));
                for (int i = 9; i < 15; i++) Set(14 - i, 8, bit(i));
                for (int i = 0; i < 8; i++) Set(size - 1 - i, 8, bit(i));
                for (int i = 8; i < 15; i++) Set(8, size - 15 + i, bit(i));
                Set(8, size - 8, true);
            }
            public void DrawCodewords(byte[] data)
            {
                int i = 0;
                for (int right = size - 1; right >= 1; right -= 2)
                {
                    if (right == 6) right = 5;
                    for (int vert = 0; vert < size; vert++)
                        for (int j = 0; j < 2; j++)
                        {
                            int x = right - j;
                            bool upward = ((right + 1) & 2) == 0;
                            int y = upward ? size - 1 - vert : vert;
                            if (!fixedAt[y, x] && i < data.Length * 8)
                            {
                                Modules[y, x] = ((data[i >> 3] >> (7 - (i & 7))) & 1) != 0;
                                i++;
                            }
                        }
                }
            }
            public void ApplyMask(int m)
            {
                for (int y = 0; y < size; y++)
                    for (int x = 0; x < size; x++)
                    {
                        if (fixedAt[y, x]) continue;
                        bool invert;
                        switch (m)
                        {
                            case 0: invert = (x + y) % 2 == 0; break;
                            case 1: invert = y % 2 == 0; break;
                            case 2: invert = x % 3 == 0; break;
                            case 3: invert = (x + y) % 3 == 0; break;
                            case 4: invert = (x / 3 + y / 2) % 2 == 0; break;
                            case 5: invert = x * y % 2 + x * y % 3 == 0; break;
                            case 6: invert = (x * y % 2 + x * y % 3) % 2 == 0; break;
                            default: invert = ((x + y) % 2 + x * y % 3) % 2 == 0; break;
                        }
                        if (invert) Modules[y, x] = !Modules[y, x];
                    }
            }
            // runs of five or more, 2x2 blocks, finder-like runs and the dark/light balance (the standard's rules)
            public long Penalty()
            {
                long result = 0; int dark = 0;
                for (int pass = 0; pass < 2; pass++)
                    for (int a = 0; a < size; a++)
                    {
                        int run = 0; bool color = false;
                        var line = new bool[size];
                        for (int b = 0; b < size; b++)
                        {
                            bool c = pass == 0 ? Modules[a, b] : Modules[b, a];
                            line[b] = c;
                            if (b > 0 && c == color) { run++; if (run == 5) result += 3; else if (run > 5) result++; }
                            else { color = c; run = 1; }
                        }
                        for (int b = 0; b + 7 <= size; b++) // 1:1:3:1:1 with four light modules on a side
                        {
                            if (line[b] && !line[b + 1] && line[b + 2] && line[b + 3] && line[b + 4] && !line[b + 5] && line[b + 6])
                            {
                                bool before = true, after = true;
                                for (int k = 1; k <= 4; k++) { if (b - k >= 0 && line[b - k]) before = false; if (b + 6 + k < size && line[b + 6 + k]) after = false; }
                                if (before || after) result += 40;
                            }
                        }
                    }
                for (int y = 0; y < size - 1; y++)
                    for (int x = 0; x < size - 1; x++)
                    {
                        bool c = Modules[y, x];
                        if (c == Modules[y, x + 1] && c == Modules[y + 1, x] && c == Modules[y + 1, x + 1]) result += 3;
                    }
                for (int y = 0; y < size; y++) for (int x = 0; x < size; x++) if (Modules[y, x]) dark++;
                int total = size * size;
                int kk = (Math.Abs(dark * 20 - total * 10) + total - 1) / total - 1;
                result += Math.Max(0, kk) * 10;
                return result;
            }
        }
    }
}
