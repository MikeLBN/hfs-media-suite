// The audio and subtitle tracks of what MPC-HC is playing, for the remote.
// MPC-HC 2.8.1+ lists them itself (status.json). Older versions don't, so the helper reads them from the file:
// Matroska (.mkv/.webm) and MP4 (.mp4/.m4v/.mov), plus subtitle files next to the video.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Text;

namespace MediaSuiteHelper
{
    class MediaTrack
    {
        public string Kind = "";   // audio | subtitle
        public string Name = "", Lang = "", LangName = "", Codec = "";
        public int Channels;
        public bool Default, Forced, External;

        public string Label(int index)
        {
            var title = Name != "" ? Name : LangName != "" ? LangName : "Track " + (index + 1);
            var more = new List<string>();
            if (Name != "" && LangName != "" && Name.IndexOf(LangName, StringComparison.OrdinalIgnoreCase) < 0) more.Add(LangName);
            if (Codec != "") more.Add(Codec);
            if (Channels > 0) more.Add(ChannelText(Channels));
            if (Forced) more.Add("forced");
            if (External) more.Add("file");
            return more.Count == 0 ? title : title + " · " + string.Join(" ", more);
        }

        static string ChannelText(int c)
        {
            switch (c) { case 1: return "mono"; case 2: return "2.0"; case 6: return "5.1"; case 8: return "7.1"; default: return c + "ch"; }
        }
    }

    // random access to a file: on disk / a share, or on the server over HTTP ranges
    interface IRandomRead : IDisposable
    {
        long Length { get; }
        byte[] Read(long pos, int count); // fewer bytes at the end of the file
    }

    class FileRandomRead : IRandomRead
    {
        readonly FileStream f;
        public FileRandomRead(string path) { f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 65536); }
        public long Length { get { return f.Length; } }
        public byte[] Read(long pos, int count)
        {
            if (pos >= f.Length || count <= 0) return new byte[0];
            f.Position = pos;
            var b = new byte[(int)Math.Min(count, f.Length - pos)];
            int got = 0;
            while (got < b.Length) { int n = f.Read(b, got, b.Length - got); if (n <= 0) break; got += n; }
            if (got < b.Length) Array.Resize(ref b, got);
            return b;
        }
        public void Dispose() { f.Dispose(); }
    }

    class HttpRandomRead : IRandomRead
    {
        readonly HfsClient client; readonly string path;
        readonly Dictionary<long, byte[]> blocks = new Dictionary<long, byte[]>();
        const int Block = 256 * 1024;
        long length = -1;
        public int Requests;

        public HttpRandomRead(HfsClient c, string p) { client = c; path = p; }
        public long Length { get { if (length < 0) length = client.Size(path); return length; } }

        public byte[] Read(long pos, int count)
        {
            var len = Length;
            if (len >= 0) count = (int)Math.Max(0, Math.Min(count, len - pos));
            var outp = new MemoryStream();
            long at = pos;
            while (outp.Length < count)
            {
                long b = at / Block * Block;
                var data = Get(b);
                int off = (int)(at - b);
                if (off >= data.Length) break;
                int n = (int)Math.Min(data.Length - off, count - outp.Length);
                outp.Write(data, off, n); at += n;
                if (data.Length < Block) break;
            }
            return outp.ToArray();
        }

        byte[] Get(long start)
        {
            byte[] hit;
            if (blocks.TryGetValue(start, out hit)) return hit;
            if (blocks.Count > 160) blocks.Clear();
            Requests++;
            var req = client.Make("GET", path, 15000);
            req.AddRange(start, start + Block - 1);
            using (var resp = (HttpWebResponse)req.GetResponse())
            using (var s = resp.GetResponseStream())
            {
                var ms = new MemoryStream();
                var buf = new byte[65536];
                int n;
                // a server that ignores Range sends the whole file: take only the block
                while (ms.Length < Block && (n = s.Read(buf, 0, (int)Math.Min(buf.Length, Block - ms.Length))) > 0) ms.Write(buf, 0, n);
                if ((int)resp.StatusCode == 200 && start > 0) { req.Abort(); throw new IOException("The server didn't answer a range request"); }
                if (ms.Length >= Block) req.Abort();
                blocks[start] = ms.ToArray();
                return blocks[start];
            }
        }

        public void Dispose() { }
    }

    static class TrackReader
    {
        public static List<MediaTrack> Read(IRandomRead r)
        {
            var head = r.Read(0, 16);
            if (head.Length >= 4 && head[0] == 0x1A && head[1] == 0x45 && head[2] == 0xDF && head[3] == 0xA3) return Matroska(r);
            if (head.Length >= 8)
            {
                var box = Encoding.ASCII.GetString(head, 4, 4);
                if (box == "ftyp" || box == "moov" || box == "mdat" || box == "free" || box == "wide" || box == "skip") return Mp4(r);
            }
            return null; // a container the helper can't read (avi, ts, …)
        }

        // ---------- Matroska ----------
        const uint EbmlHeader = 0x1A45DFA3, Segment = 0x18538067, SeekHead = 0x114D9B74, Seek = 0x4DBB, SeekID = 0x53AB, SeekPosition = 0x53AC,
            Tracks = 0x1654AE6B, TrackEntry = 0xAE, TrackType = 0x83, FlagDefault = 0x88, FlagForced = 0x55AA, Name = 0x536E,
            Language = 0x22B59C, LanguageIETF = 0x22B59D, CodecID = 0x86, Audio = 0xE1, Channels = 0x9F, Cluster = 0x1F43B675;

        // element id keeps its length marker; size drops it. -1: unknown size
        static bool ReadId(byte[] b, ref int p, out uint id)
        {
            id = 0;
            if (p >= b.Length) return false;
            int first = b[p], len = 1;
            while (len <= 4 && (first & (0x80 >> (len - 1))) == 0) len++;
            if (len > 4 || p + len > b.Length) return false;
            for (int i = 0; i < len; i++) id = (id << 8) | b[p + i];
            p += len; return true;
        }

        static bool ReadSize(byte[] b, ref int p, out long size)
        {
            size = 0;
            if (p >= b.Length) return false;
            int first = b[p], len = 1;
            while (len <= 8 && (first & (0x80 >> (len - 1))) == 0) len++;
            if (len > 8 || p + len > b.Length) return false;
            long v = first & (0xFF >> len);
            bool allOnes = v == (0xFF >> len);
            for (int i = 1; i < len; i++) { v = (v << 8) | b[p + i]; if (b[p + i] != 0xFF) allOnes = false; }
            p += len; size = allOnes ? -1 : v; return true;
        }

        static List<MediaTrack> Matroska(IRandomRead r)
        {
            long pos = 0;
            var head = r.Read(0, 64);
            int p = 0; uint id; long size;
            if (!ReadId(head, ref p, out id) || id != EbmlHeader || !ReadSize(head, ref p, out size)) return null;
            pos = p + size;
            var seg = r.Read(pos, 16); p = 0;
            if (!ReadId(seg, ref p, out id) || id != Segment || !ReadSize(seg, ref p, out size)) return null;
            long segStart = pos + p, segEnd = size < 0 ? r.Length : segStart + size;
            long tracksAt = -1;
            // walk the segment's top level until the tracks (or the first cluster, then ask the seek head)
            long at = segStart; long seekTracks = -1;
            for (int guard = 0; guard < 64 && at < segEnd; guard++)
            {
                var h = r.Read(at, 16); p = 0;
                if (!ReadId(h, ref p, out id) || !ReadSize(h, ref p, out size)) break;
                if (id == Tracks) { tracksAt = at; break; }
                if (id == SeekHead && size > 0 && size < 1 << 20)
                {
                    var sh = r.Read(at + p, (int)size);
                    seekTracks = FindSeek(sh, Tracks);
                }
                if (id == Cluster || size < 0) break;
                at += p + size;
            }
            if (tracksAt < 0 && seekTracks >= 0) tracksAt = segStart + seekTracks;
            if (tracksAt < 0) return null;
            var th = r.Read(tracksAt, 16); p = 0;
            if (!ReadId(th, ref p, out id) || id != Tracks || !ReadSize(th, ref p, out size) || size < 0 || size > 8 << 20) return null;
            var body = r.Read(tracksAt + p, (int)size);
            var list = new List<MediaTrack>();
            int q = 0;
            while (q < body.Length)
            {
                if (!ReadId(body, ref q, out id) || !ReadSize(body, ref q, out size) || size < 0 || q + size > body.Length) break;
                if (id == TrackEntry)
                {
                    var t = Entry(body, q, (int)size);
                    if (t != null) list.Add(t);
                }
                q += (int)size;
            }
            return list;
        }

        static long FindSeek(byte[] b, uint wanted)
        {
            int p = 0; uint id; long size;
            while (p < b.Length)
            {
                if (!ReadId(b, ref p, out id) || !ReadSize(b, ref p, out size) || size < 0 || p + size > b.Length) break;
                if (id == Seek)
                {
                    int q = p, end = p + (int)size; uint target = 0; long position = -1;
                    while (q < end)
                    {
                        uint cid; long csz;
                        if (!ReadId(b, ref q, out cid) || !ReadSize(b, ref q, out csz) || csz < 0 || q + csz > end) break;
                        if (cid == SeekID) { target = 0; for (int i = 0; i < csz; i++) target = (target << 8) | b[q + i]; }
                        if (cid == SeekPosition) position = UInt(b, q, (int)csz);
                        q += (int)csz;
                    }
                    if (target == wanted && position >= 0) return position;
                }
                p += (int)size;
            }
            return -1;
        }

        static long UInt(byte[] b, int p, int n) { long v = 0; for (int i = 0; i < n; i++) v = (v << 8) | b[p + i]; return v; }
        static string Str(byte[] b, int p, int n) { return Encoding.UTF8.GetString(b, p, n).TrimEnd('\0').Trim(); }

        static MediaTrack Entry(byte[] b, int start, int len)
        {
            int p = start, end = start + len;
            long type = 0; var t = new MediaTrack { Default = true, Lang = "eng" };
            string ietf = "", codec = "";
            while (p < end)
            {
                uint id; long size;
                if (!ReadId(b, ref p, out id) || !ReadSize(b, ref p, out size) || size < 0 || p + size > end) break;
                int n = (int)size;
                if (id == TrackType) type = UInt(b, p, n);
                else if (id == FlagDefault) t.Default = UInt(b, p, n) != 0;
                else if (id == FlagForced) t.Forced = UInt(b, p, n) != 0;
                else if (id == Name) t.Name = Str(b, p, n);
                else if (id == Language) t.Lang = Str(b, p, n);
                else if (id == LanguageIETF) ietf = Str(b, p, n);
                else if (id == CodecID) codec = Str(b, p, n);
                else if (id == Audio)
                {
                    int q = p;
                    while (q < p + n)
                    {
                        uint cid; long csz;
                        if (!ReadId(b, ref q, out cid) || !ReadSize(b, ref q, out csz) || csz < 0 || q + csz > p + n) break;
                        if (cid == Channels) t.Channels = (int)UInt(b, q, (int)csz);
                        q += (int)csz;
                    }
                }
                p += n;
            }
            if (type == 2) t.Kind = "audio"; else if (type == 0x11) t.Kind = "subtitle"; else return null;
            if (ietf != "") t.Lang = ietf;
            t.LangName = Languages.Name(t.Lang);
            t.Codec = Codecs.Short(codec);
            return t;
        }

        // ---------- MP4 ----------
        static List<MediaTrack> Mp4(IRandomRead r)
        {
            long at = 0, len = r.Length;
            for (int guard = 0; guard < 64 && at + 8 <= len; guard++)
            {
                var h = r.Read(at, 16);
                if (h.Length < 8) break;
                long size = (uint)((h[0] << 24) | (h[1] << 16) | (h[2] << 8) | h[3]);
                var type = Encoding.ASCII.GetString(h, 4, 4);
                int hdr = 8;
                if (size == 1 && h.Length >= 16) { size = (long)UInt(h, 8, 8); hdr = 16; }
                else if (size == 0) size = len - at;
                if (size < hdr) break;
                if (type == "moov")
                {
                    if (size > 64 << 20) return null;
                    var moov = r.Read(at + hdr, (int)(size - hdr));
                    var list = new List<MediaTrack>();
                    foreach (var trak in Boxes(moov, 0, moov.Length, "trak"))
                    {
                        var t = Trak(moov, trak.Item1, trak.Item2);
                        if (t != null) list.Add(t);
                    }
                    return list;
                }
                at += size;
            }
            return null;
        }

        static IEnumerable<Tuple<int, int>> Boxes(byte[] b, int start, int end, string wanted)
        {
            int p = start;
            while (p + 8 <= end)
            {
                long size = (uint)((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]);
                var type = Encoding.ASCII.GetString(b, p + 4, 4);
                int hdr = 8;
                if (size == 1 && p + 16 <= end) { size = UInt(b, p + 8, 8); hdr = 16; }
                else if (size == 0) size = end - p;
                if (size < hdr || p + size > end) yield break;
                if (type == wanted) yield return Tuple.Create(p + hdr, (int)(p + size));
                p += (int)size;
            }
        }

        static Tuple<int, int> Box(byte[] b, int start, int end, params string[] path)
        {
            var cur = Tuple.Create(start, end);
            foreach (var name in path)
            {
                cur = Boxes(b, cur.Item1, cur.Item2, name).FirstOrDefault();
                if (cur == null) return null;
            }
            return cur;
        }

        static MediaTrack Trak(byte[] b, int start, int end)
        {
            var hdlr = Box(b, start, end, "mdia", "hdlr");
            if (hdlr == null || hdlr.Item2 - hdlr.Item1 < 12) return null;
            var handler = Encoding.ASCII.GetString(b, hdlr.Item1 + 8, 4);
            var t = new MediaTrack();
            if (handler == "soun") t.Kind = "audio";
            else if (handler == "sbtl" || handler == "text" || handler == "subt" || handler == "clcp") t.Kind = "subtitle";
            else return null;

            var mdhd = Box(b, start, end, "mdia", "mdhd");
            if (mdhd != null)
            {
                int off = mdhd.Item1 + (b[mdhd.Item1] == 1 ? 4 + 8 + 8 + 4 + 8 : 4 + 4 + 4 + 4 + 4);
                if (off + 2 <= mdhd.Item2)
                {
                    int packed = (b[off] << 8) | b[off + 1];
                    var code = new string(new[] { (char)(((packed >> 10) & 31) + 0x60), (char)(((packed >> 5) & 31) + 0x60), (char)((packed & 31) + 0x60) });
                    if (code.All(c => c >= 'a' && c <= 'z')) t.Lang = code;
                }
            }
            var elng = Box(b, start, end, "mdia", "elng");
            if (elng != null && elng.Item2 - elng.Item1 > 4) t.Lang = Str(b, elng.Item1 + 4, elng.Item2 - elng.Item1 - 4);

            var stsd = Box(b, start, end, "mdia", "minf", "stbl", "stsd");
            if (stsd != null && stsd.Item1 + 16 <= stsd.Item2)
            {
                int e = stsd.Item1 + 8;
                var fourcc = Encoding.ASCII.GetString(b, e + 4, 4);
                t.Codec = Codecs.Short(fourcc);
                if (t.Kind == "audio" && e + 8 + 18 <= stsd.Item2) t.Channels = (b[e + 8 + 16] << 8) | b[e + 8 + 17];
            }
            // a track name, where the file has one (udta/name); hdlr's own name is usually just "SoundHandler"
            var name = Box(b, start, end, "udta", "name");
            if (name != null && name.Item2 > name.Item1) t.Name = Str(b, name.Item1, name.Item2 - name.Item1);
            if (t.Lang == "und") t.Lang = "";
            t.LangName = Languages.Name(t.Lang);
            return t;
        }

        // ---------- subtitle files next to a video ----------
        public static readonly string[] SubtitleExtensions = { ".srt", ".ass", ".ssa", ".vtt", ".sub", ".sup", ".smi" };

        // "Dark S01E01.en.forced.srt" next to "Dark S01E01.mkv"
        public static MediaTrack FromSubtitleFile(string videoName, string subName)
        {
            var stem = Path.GetFileNameWithoutExtension(videoName);
            var ext = Path.GetExtension(subName).ToLowerInvariant();
            if (!SubtitleExtensions.Contains(ext)) return null;
            var baseName = Path.GetFileNameWithoutExtension(subName);
            if (!baseName.StartsWith(stem, StringComparison.OrdinalIgnoreCase)) return null;
            var t = new MediaTrack { Kind = "subtitle", External = true, Codec = ext.TrimStart('.').ToUpperInvariant() };
            foreach (var tag in baseName.Substring(stem.Length).Split(new[] { '.', '_', ' ', '-' }, StringSplitOptions.RemoveEmptyEntries))
            {
                var low = tag.ToLowerInvariant();
                if (low == "forced") t.Forced = true;
                else if (low == "sdh" || low == "cc" || low == "hi") t.Name = "SDH";
                else if (t.Lang == "" && Languages.Name(low) != "") t.Lang = low;
            }
            t.LangName = Languages.Name(t.Lang);
            if (t.LangName == "" && t.Name == "") t.Name = Path.GetFileName(subName);
            return t;
        }
    }

    static class Languages
    {
        static Dictionary<string, string> names;
        static readonly Dictionary<string, string> bibliographic = new Dictionary<string, string>
        {
            { "ger", "deu" }, { "fre", "fra" }, { "dut", "nld" }, { "cze", "ces" }, { "chi", "zho" }, { "gre", "ell" }, { "rum", "ron" },
            { "slo", "slk" }, { "per", "fas" }, { "ice", "isl" }, { "mac", "mkd" }, { "alb", "sqi" }, { "arm", "hye" }, { "baq", "eus" },
            { "bur", "mya" }, { "geo", "kat" }, { "may", "msa" }, { "wel", "cym" }, { "tib", "bod" }, { "scc", "srp" }, { "scr", "hrv" },
        };

        public static string Name(string code)
        {
            if (string.IsNullOrEmpty(code)) return "";
            code = code.Trim().ToLowerInvariant();
            if (code == "und" || code == "zxx" || code == "mis" || code == "mul") return "";
            var dash = code.IndexOfAny(new[] { '-', '_' });
            if (dash > 0) code = code.Substring(0, dash);
            lock (bibliographic)
            {
                if (names == null)
                {
                    names = new Dictionary<string, string>();
                    foreach (var c in CultureInfo.GetCultures(CultureTypes.NeutralCultures))
                    {
                        if (c.Name == "") continue;
                        var english = c.EnglishName;
                        var paren = english.IndexOf(" (");
                        if (paren > 0) english = english.Substring(0, paren);
                        if (c.TwoLetterISOLanguageName.Length == 2 && !names.ContainsKey(c.TwoLetterISOLanguageName)) names[c.TwoLetterISOLanguageName] = english;
                        if (c.ThreeLetterISOLanguageName.Length == 3 && !names.ContainsKey(c.ThreeLetterISOLanguageName)) names[c.ThreeLetterISOLanguageName] = english;
                    }
                }
            }
            string alias, name;
            if (bibliographic.TryGetValue(code, out alias)) code = alias;
            return names.TryGetValue(code, out name) ? name : "";
        }
    }

    static class Codecs
    {
        public static string Short(string id)
        {
            if (string.IsNullOrEmpty(id)) return "";
            var u = id.ToUpperInvariant();
            if (u.StartsWith("A_EAC3") || u == "EC-3") return "E-AC3";
            if (u.StartsWith("A_AC3") || u == "AC-3") return "AC3";
            if (u.StartsWith("A_DTS")) return "DTS";
            if (u.StartsWith("A_TRUEHD") || u == "MLPA") return "TrueHD";
            if (u.StartsWith("A_AAC") || u == "MP4A") return "AAC";
            if (u.StartsWith("A_OPUS") || u == "OPUS") return "Opus";
            if (u.StartsWith("A_FLAC") || u == "FLAC") return "FLAC";
            if (u.StartsWith("A_MPEG/L3") || u == ".MP3") return "MP3";
            if (u.StartsWith("A_VORBIS")) return "Vorbis";
            if (u.StartsWith("A_PCM") || u == "LPCM" || u == "SOWT" || u == "TWOS") return "PCM";
            if (u == "S_TEXT/UTF8" || u == "S_TEXT/ASCII") return "SRT";
            if (u == "S_TEXT/ASS" || u == "S_ASS") return "ASS";
            if (u == "S_TEXT/SSA" || u == "S_SSA") return "SSA";
            if (u == "S_TEXT/WEBVTT" || u == "WVTT") return "WebVTT";
            if (u == "S_HDMV/PGS") return "PGS";
            if (u == "S_VOBSUB") return "VobSub";
            if (u == "S_DVBSUB") return "DVB";
            if (u == "TX3G") return "text";
            return "";
        }
    }

    // how well MPC-HC's name for the current track fits one of ours (0: not at all)
    static class TrackMatch
    {
        public static int Best(IList<MediaTrack> tracks, string reported)
        {
            if (string.IsNullOrEmpty(reported) || tracks.Count == 0) return -1;
            var low = reported.ToLowerInvariant();
            int best = -1, bestScore = 0; bool tie = false;
            for (int i = 0; i < tracks.Count; i++)
            {
                var t = tracks[i]; int s = 0;
                if (t.Name != "" && low.Contains(t.Name.ToLowerInvariant())) s += 4;
                if (t.LangName != "" && low.Contains(t.LangName.ToLowerInvariant())) s += 2;
                if (t.Lang != "" && (low.Contains("[" + t.Lang.ToLowerInvariant() + "]") || low.Contains("(" + t.Lang.ToLowerInvariant() + ")"))) s += 2;
                if (t.Codec != "" && low.Contains(t.Codec.ToLowerInvariant())) s += 1;
                if (s > bestScore) { bestScore = s; best = i; tie = false; }
                else if (s == bestScore && s > 0) tie = true;
            }
            return bestScore > 0 && !tie ? best : -1;
        }
    }
}
