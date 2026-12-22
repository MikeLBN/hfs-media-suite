// MPC-HC on this PC: where it is, its web interface (read and commands only), and opening files.
// The helper only ever reads MPC-HC's settings; it never writes them.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace MediaSuiteHelper
{
    class MpcTrack { public int Id; public string Name; }

    class MpcStatus
    {
        public bool Reachable;          // the web interface answered
        public string File = "";        // file name as MPC-HC shows it
        public string FilePath = "";    // full path or URL
        public int State = -1;          // -1 nothing open, 0 stopped, 1 paused, 2 playing
        public double Position;         // seconds
        public double Duration;         // seconds
        public int Volume = 100;
        public bool Muted;
        public double Rate = 1;
        public List<MpcTrack> Audio = new List<MpcTrack>();
        public List<MpcTrack> Subtitles = new List<MpcTrack>();
        public int ActiveAudio = -1, ActiveSubtitle = -1;   // MPC-HC's own track ids (status.json), -1 none
        public string AudioName = "", SubtitleName = "";   // what variables.html says is on now, where MPC-HC reports it
    }

    static class MpcCmd
    {
        public const int Exit = 816, Fullscreen = 830, Play = 887, Pause = 888, PlayPause = 889, Stop = 890,
            Back = 899, Forward = 900, VolUp = 907, VolDown = 908, Mute = 909,
            PrevFile = 919, NextFile = 920,
            AudioNext = 952, AudioPrev = 953, SubNext = 954, SubPrev = 955, SubToggle = 956,
            SubEarlier = 24000, SubLater = 24001;

        public static readonly Dictionary<string, int> Named = new Dictionary<string, int>
        {
            { "play", Play }, { "pause", Pause }, { "playpause", PlayPause }, { "stop", Stop }, { "exit", Exit },
            { "back", Back }, { "forward", Forward }, { "fullscreen", Fullscreen },
            { "volup", VolUp }, { "voldown", VolDown }, { "mute", Mute },
            { "audionext", AudioNext }, { "audioprev", AudioPrev },
            { "subnext", SubNext }, { "subprev", SubPrev }, { "subtoggle", SubToggle },
            { "subearlier", SubEarlier }, { "sublater", SubLater },
        };

        public static readonly Dictionary<double, int> Rates = new Dictionary<double, int>
        {
            { 0.5, 5002 }, { 0.75, 5003 }, { 0.9, 5004 }, { 1, 5005 }, { 1.1, 5006 }, { 1.25, 5007 }, { 1.5, 5008 }, { 2, 5010 },
        };
    }

    class Mpc
    {
        public string BaseUrl;   // http://127.0.0.1:13579
        public Func<string> ExeFinder;
        public Action<string, double, IList<string>> Launcher; // tests: instead of starting MPC-HC
        public Action<string, bool> ListLauncher;              // tests: instead of starting MPC-HC with a playlist

        public Mpc(int port) { BaseUrl = "http://127.0.0.1:" + port; }

        public static Mpc ForThisPc(Settings s)
        {
            var exe = FindExe(s.MpcPath);
            var m = new Mpc(FindPort(exe));
            m.ExeFinder = delegate { return FindExe(s.MpcPath); };
            return m;
        }

        // ---------- finding MPC-HC ----------
        public static string FindExe(string configured)
        {
            if (!string.IsNullOrEmpty(configured) && File.Exists(configured)) return configured;
            var beside = Portable.MpcBeside(Portable.AppDir); // portable: the MPC-HC in the helper's own folder comes first
            if (beside != null) return beside;
            foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
                foreach (var view in new[] { RegistryView.Registry64, RegistryView.Registry32 })
                {
                    try
                    {
                        using (var root = RegistryKey.OpenBaseKey(hive == Registry.CurrentUser ? RegistryHive.CurrentUser : RegistryHive.LocalMachine, view))
                        using (var k = root.OpenSubKey(@"Software\MPC-HC\MPC-HC"))
                        {
                            var p = k == null ? null : k.GetValue("ExePath") as string;
                            if (!string.IsNullOrEmpty(p) && File.Exists(p)) return p;
                        }
                    }
                    catch { }
                }
            try
            {
                foreach (var name in new[] { "mpc-hc64", "mpc-hc" })
                    foreach (var p in Process.GetProcessesByName(name))
                    {
                        try { var f = p.MainModule.FileName; if (File.Exists(f)) return f; } catch { }
                    }
            }
            catch { }
            var dirs = new List<string>();
            foreach (var env in new[] { "ProgramW6432", "ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA" })
            {
                var d = Environment.GetEnvironmentVariable(env);
                if (!string.IsNullOrEmpty(d)) dirs.Add(d);
            }
            foreach (var d in dirs)
                foreach (var rel in new[] { @"MPC-HC\mpc-hc64.exe", @"MPC-HC\mpc-hc.exe", @"MPC-HC x64\mpc-hc64.exe", @"K-Lite Codec Pack\MPC-HC64\mpc-hc64.exe", @"K-Lite Codec Pack\MPC-HC\mpc-hc.exe", @"Programs\MPC-HC\mpc-hc64.exe" })
                {
                    var f = Path.Combine(d, rel);
                    if (File.Exists(f)) return f;
                }
            return null;
        }

        // the port MPC-HC's web interface listens on: its ini next to the exe when it keeps settings there, else the registry
        public static int FindPort(string exe)
        {
            try
            {
                if (!string.IsNullOrEmpty(exe))
                {
                    var dir = Path.GetDirectoryName(exe);
                    foreach (var ini in new[] { Path.Combine(dir, Path.GetFileNameWithoutExtension(exe) + ".ini"), Path.Combine(dir, "mpc-hc64.ini"), Path.Combine(dir, "mpc-hc.ini") })
                    {
                        if (!File.Exists(ini)) continue;
                        var port = IniPort(File.ReadAllText(ini));
                        if (port.HasValue) return port.Value;
                    }
                }
            }
            catch { }
            try
            {
                using (var k = Registry.CurrentUser.OpenSubKey(@"Software\MPC-HC\MPC-HC\Settings"))
                {
                    var v = k == null ? null : k.GetValue("WebServerPort");
                    if (v is int && (int)v > 0 && (int)v < 65536) return (int)v;
                }
            }
            catch { }
            return 13579;
        }

        public static int? IniPort(string text)
        {
            bool inSettings = false;
            foreach (var raw in text.Split('\n'))
            {
                var line = raw.Trim();
                if (line.StartsWith("[")) { inSettings = line.Equals("[Settings]", StringComparison.OrdinalIgnoreCase); continue; }
                if (!inSettings) continue;
                var m = Regex.Match(line, @"^WebServerPort\s*=\s*(\d+)$", RegexOptions.IgnoreCase);
                int p;
                if (m.Success && int.TryParse(m.Groups[1].Value, out p) && p > 0 && p < 65536) return p;
            }
            return null;
        }

        // ---------- web interface ----------
        string Get(string path, int timeoutMs)
        {
            var req = (HttpWebRequest)WebRequest.Create(BaseUrl + path);
            req.Timeout = timeoutMs; req.ReadWriteTimeout = timeoutMs;
            req.Proxy = null;
            req.KeepAlive = false;
            using (var resp = (HttpWebResponse)req.GetResponse())
            using (var r = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                return r.ReadToEnd();
        }

        public MpcStatus Status()
        {
            var st = new MpcStatus();
            string html;
            try { html = Get("/variables.html", 1500); }
            catch { return st; }
            ParseVariables(html, st);
            try { ParseStatusJson(Get("/status.json", 1500), st); } catch { } // MPC-HC 2.8.1+: track lists
            return st;
        }

        public static void ParseVariables(string html, MpcStatus st)
        {
            var v = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (Match m in Regex.Matches(html, @"<p\s+id=""([^""]+)""\s*>(.*?)</p>", RegexOptions.Singleline | RegexOptions.IgnoreCase))
                v[m.Groups[1].Value] = WebUtility.HtmlDecode(m.Groups[2].Value).Trim();
            st.Reachable = v.Count > 0;
            string s;
            if (v.TryGetValue("file", out s)) st.File = s;
            if (v.TryGetValue("filepath", out s)) st.FilePath = s;
            st.State = (int)Num(v, "state", -1);
            st.Position = Num(v, "position", 0) / 1000.0;
            st.Duration = Num(v, "duration", 0) / 1000.0;
            st.Volume = (int)Num(v, "volumelevel", 100);
            st.Muted = Num(v, "muted", 0) != 0;
            var rate = Num(v, "playbackrate", 1);
            st.Rate = rate > 0 ? rate : 1;
            if (v.TryGetValue("audiotrack", out s)) st.AudioName = s;
            if (v.TryGetValue("subtitletrack", out s)) st.SubtitleName = s;
            if (st.File == "" && st.FilePath != "") st.File = Path.GetFileName(st.FilePath);
        }

        static double Num(Dictionary<string, string> v, string k, double fallback)
        {
            string s; double d;
            return v.TryGetValue(k, out s) && double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out d) ? d : fallback;
        }

        public static void ParseStatusJson(string json, MpcStatus st)
        {
            var d = Json.Obj(json);
            foreach (var pair in new[] { "audio", "subtitle" })
            {
                var o = Json.O(Json.Get(d, pair));
                if (o == null) continue;
                var list = pair == "audio" ? st.Audio : st.Subtitles;
                foreach (var t in Json.List(o, "tracks"))
                {
                    var td = Json.O(t);
                    var id = Json.Int(td, "id");
                    int lo = pair == "audio" ? 2200 : 2300;
                    if (id.HasValue && id.Value >= lo && id.Value < lo + 100) list.Add(new MpcTrack { Id = id.Value, Name = Json.Str(td, "name") });
                }
                // "active" is the position in that list, not an id
                var active = Json.Int(o, "active") ?? -1;
                var activeId = active >= 0 && active < list.Count ? list[active].Id : -1;
                if (pair == "audio") st.ActiveAudio = activeId; else st.ActiveSubtitle = activeId;
            }
        }

        public bool Command(int id) { return Send("wm_command=" + id); }
        public bool SeekPercent(double percent)
        {
            percent = Math.Max(0, Math.Min(100, percent));
            return Send("wm_command=-1&percent=" + percent.ToString("0.###", CultureInfo.InvariantCulture));
        }
        public bool SeekSeconds(double seconds, double duration)
        {
            return duration > 0 && SeekPercent(seconds / duration * 100);
        }
        public bool SetVolume(int volume) { return Send("wm_command=-2&volume=" + Math.Max(0, Math.Min(100, volume))); }

        bool Send(string query)
        {
            try { Get("/command.html?" + query, 2000); return true; }
            catch (Exception e) { Log.Write("mpc command " + query + ": " + e.Message); return false; }
        }

        // ---------- opening ----------
        public static string Arguments(string target, double startSeconds, IList<string> subtitles)
        {
            var sb = new StringBuilder();
            sb.Append(Quote(target));
            if (startSeconds > 1) sb.Append(" /start ").Append(((long)(startSeconds * 1000)).ToString(CultureInfo.InvariantCulture));
            if (subtitles != null) foreach (var s in subtitles) sb.Append(" /sub ").Append(Quote(s));
            return sb.ToString();
        }

        static string Quote(string s) { return "\"" + (s ?? "").Replace("\"", "") + "\""; }

        // a playlist file; append: after what MPC-HC already has (its /add switch), else instead of it
        public void OpenList(string playlist, bool append)
        {
            if (ListLauncher != null) { ListLauncher(playlist, append); return; }
            var exe = ExeFinder != null ? ExeFinder() : null;
            if (exe == null) throw new InvalidOperationException("MPC-HC isn't installed on this PC, or the helper can't find it. Pick it in the helper's settings.");
            var psi = new ProcessStartInfo(exe, (append ? "/add " : "") + Quote(playlist)) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(exe) };
            Process.Start(psi);
        }

        public void Open(string target, double startSeconds, IList<string> subtitles)
        {
            if (Launcher != null) { Launcher(target, startSeconds, subtitles); return; }
            var exe = ExeFinder != null ? ExeFinder() : null;
            if (exe == null) throw new InvalidOperationException("MPC-HC isn't installed on this PC, or the helper can't find it. Pick it in the helper's settings.");
            var psi = new ProcessStartInfo(exe, Arguments(target, startSeconds, subtitles)) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(exe) };
            Process.Start(psi);
            Log.Write("opened in MPC-HC: " + target + (startSeconds > 1 ? " from " + Text.Clock(startSeconds) : ""));
        }
    }
}
