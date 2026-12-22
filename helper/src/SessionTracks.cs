// The remote's audio and subtitle lists, for any MPC-HC version.
//   MPC-HC 2.8.1+: its own list and ids (status.json); picking one sends that track's id.
//   Older MPC-HC: the list comes from the file; picking one steps MPC-HC's "next audio/subtitle" until it's on,
//   checking MPC-HC's name for the current track (variables.html) where it reports one.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace MediaSuiteHelper
{
    class FileTracks
    {
        public string Key = "";
        public volatile bool Done;
        public int LastSub = -2; // the subtitle that was on before Off
        public List<MediaTrack> Audio = new List<MediaTrack>(), Subs = new List<MediaTrack>();
        public int ActiveAudio = -1;   // index into Audio; -1 unknown
        public int ActiveSub = -2;     // index into Subs; -1 off; -2 unknown
        public bool Readable;          // false: a container the helper can't read
    }

    partial class Controller
    {
        public int StepDelayMs = 150, SettleMs = 600;
        FileTracks fileTracks = new FileTracks();
        readonly object trackGate = new object();

        static bool LooksLikeDiskPath(string p)
        {
            return p.Length > 3 && ((char.IsLetter(p[0]) && p[1] == ':' && (p[2] == '\\' || p[2] == '/')) || p.StartsWith(@"\\"));
        }

        // the list for what MPC-HC has open now; read once per file, in the background
        FileTracks TracksFor(MpcStatus st, Session s)
        {
            if (st.FilePath == "") return null;
            FileTracks ft;
            lock (trackGate)
            {
                if (fileTracks.Key == st.FilePath) return fileTracks;
                ft = fileTracks = new FileTracks { Key = st.FilePath };
            }
            var path = st.FilePath;
            var subs = s != null && Matches(s, st) ? s.Subs.ToList() : null;
            Task.Run(() => Load(ft, path, subs));
            return ft;
        }

        void Load(FileTracks ft, string path, List<string> sessionSubs)
        {
            try
            {
                IRandomRead reader = null;
                var external = new List<MediaTrack>();
                var videoName = "";
                ProxyTarget target;
                if (Http != null && Http.TryTarget(path, out target))
                {
                    reader = new HttpRandomRead(target.Client, target.Path);
                    videoName = Text.Unescape(target.Path.Substring(target.Path.LastIndexOf('/') + 1));
                    if (sessionSubs != null) foreach (var f in sessionSubs) { var t = TrackReader.FromSubtitleFile(videoName, Path.GetFileName(f)); if (t != null) external.Add(t); }
                }
                else if (LooksLikeDiskPath(path))
                {
                    var open = Task.Run(() => File.Exists(path) ? (IRandomRead)new FileRandomRead(path) : null);
                    if (open.Wait(TimeSpan.FromSeconds(6))) reader = open.Result;
                    videoName = Path.GetFileName(path);
                    try
                    {
                        var dir = Path.GetDirectoryName(path);
                        var list = Task.Run(() => Directory.GetFiles(dir));
                        if (list.Wait(TimeSpan.FromSeconds(4)))
                            foreach (var f in list.Result.OrderBy(x => x, StringComparer.OrdinalIgnoreCase))
                            { var t = TrackReader.FromSubtitleFile(videoName, Path.GetFileName(f)); if (t != null) external.Add(t); }
                    }
                    catch { }
                }
                List<MediaTrack> inside = null;
                if (reader != null) using (reader) inside = TrackReader.Read(reader);
                ft.Readable = inside != null;
                if (inside != null)
                {
                    ft.Audio = inside.Where(t => t.Kind == "audio").ToList();
                    ft.Subs = inside.Where(t => t.Kind == "subtitle").ToList();
                }
                // MPC-HC lists subtitle files after the ones inside the video
                ft.Subs.AddRange(external);
                if (ft.Audio.Count > 0) { var d = ft.Audio.FindIndex(t => t.Default); ft.ActiveAudio = d >= 0 ? d : 0; }
                if (ft.Subs.Count > 0) { var f = ft.Subs.FindIndex(t => t.Forced); if (f < 0) f = ft.Subs.FindIndex(t => t.Default && !t.External); if (f >= 0) ft.ActiveSub = f; }
                Log.Write("tracks: " + ft.Audio.Count + " audio, " + ft.Subs.Count + " subtitles in " + videoName + (ft.Readable ? "" : " (container not read)"));
            }
            catch (Exception e) { Log.Write("tracks: " + e.Message); }
            finally { ft.Done = true; }
        }

        // MPC-HC's own word on what's on wins over our guess, where it gives one
        static void Follow(FileTracks ft, MpcStatus st)
        {
            var a = TrackMatch.Best(ft.Audio, st.AudioName);
            if (a >= 0) ft.ActiveAudio = a;
            var name = (st.SubtitleName ?? "").Trim();
            if (name != "" && ft.Subs.Count > 0)
            {
                var low = name.ToLowerInvariant();
                if (low == "-" || low.StartsWith("no subtitle") || low == "none" || low == "disabled") ft.ActiveSub = -1;
                else { var sIdx = TrackMatch.Best(ft.Subs, name); if (sIdx >= 0) ft.ActiveSub = sIdx; }
            }
        }

        void AddTracks(Dictionary<string, object> d, MpcStatus st, Session s)
        {
            var audio = new List<object>(); var subs = new List<object>();
            string activeAudio = "", activeSub = "";
            string source = "none";
            if (st.Audio.Count > 0 || st.Subtitles.Count > 0)
            {
                source = "mpc";
                foreach (var t in st.Audio) audio.Add(Track("m" + t.Id, t.Name));
                foreach (var t in st.Subtitles) subs.Add(Track("m" + t.Id, t.Name));
                if (st.ActiveAudio >= 0) activeAudio = "m" + st.ActiveAudio;
                if (st.ActiveSubtitle >= 0) activeSub = "m" + st.ActiveSubtitle;
            }
            else if (st.Reachable && st.State >= 0)
            {
                var ft = TracksFor(st, s);
                if (ft != null && !ft.Done) source = "loading";
                else if (ft != null)
                {
                    Follow(ft, st);
                    source = ft.Audio.Count + ft.Subs.Count > 0 ? "file" : "none";
                    for (int i = 0; i < ft.Audio.Count; i++) audio.Add(Track("a" + i, ft.Audio[i].Label(i)));
                    for (int i = 0; i < ft.Subs.Count; i++) subs.Add(Track("s" + i, ft.Subs[i].Label(i)));
                    if (ft.Subs.Count > 0) subs.Insert(0, Track("soff", "Off"));
                    if (ft.ActiveAudio >= 0) activeAudio = "a" + ft.ActiveAudio;
                    activeSub = ft.ActiveSub >= 0 ? "s" + ft.ActiveSub : ft.ActiveSub == -1 ? "soff" : "";
                }
            }
            d["audio"] = audio.ToArray();
            d["subtitles"] = subs.ToArray();
            d["activeAudio"] = activeAudio;
            d["activeSubtitle"] = activeSub;
            d["tracks"] = source;
        }

        static Dictionary<string, object> Track(string id, string name)
        {
            return new Dictionary<string, object> { { "id", id }, { "name", name } };
        }

        bool SelectTrack(string id, MpcStatus st, out string error)
        {
            error = "";
            int n;
            if (id.StartsWith("m") && int.TryParse(id.Substring(1), out n))
            {
                // only a track MPC-HC listed (2200–2399), so the remote can't send it arbitrary commands
                if (n >= 2200 && n < 2400 && (st.Audio.Any(t => t.Id == n) || st.Subtitles.Any(t => t.Id == n))) return Mpc.Command(n);
                error = "unknown track"; return false;
            }
            FileTracks ft;
            lock (trackGate) ft = fileTracks;
            if (ft == null || !ft.Done || ft.Key != st.FilePath) { error = "the track list isn't ready yet"; return false; }
            if (id == "soff")
            {
                if (ft.ActiveSub != -1) { if (!Mpc.Command(MpcCmd.SubToggle)) return Fail(out error); ft.LastSub = ft.ActiveSub; ft.ActiveSub = -1; }
                return true;
            }
            bool audio = id.StartsWith("a");
            if ((!audio && !id.StartsWith("s")) || !int.TryParse(id.Substring(1), out n)) { error = "unknown track"; return false; }
            var list = audio ? ft.Audio : ft.Subs;
            if (n < 0 || n >= list.Count) { error = "unknown track"; return false; }

            if (!audio && ft.ActiveSub == -1) { if (!Mpc.Command(MpcCmd.SubToggle)) return Fail(out error); Thread.Sleep(StepDelayMs); ft.ActiveSub = ft.LastSub >= 0 ? ft.LastSub : -2; } // MPC-HC turns back on the one that was on
            int cur = audio ? ft.ActiveAudio : ft.ActiveSub;
            if (cur < 0) cur = 0;
            int steps = (n - cur + list.Count) % list.Count;
            int cmd = audio ? MpcCmd.AudioNext : MpcCmd.SubNext;
            for (int i = 0; i < steps; i++) { if (!Mpc.Command(cmd)) return Fail(out error); Thread.Sleep(StepDelayMs); }
            if (audio) ft.ActiveAudio = n; else ft.ActiveSub = n;

            // where MPC-HC names the current track, keep stepping until it's the one asked for
            for (int extra = 0; extra < list.Count; extra++)
            {
                Thread.Sleep(SettleMs);
                var now = Mpc.Status();
                var reported = audio ? now.AudioName : now.SubtitleName;
                var at = TrackMatch.Best(list, reported);
                if (at < 0 || at == n) break;
                if (!Mpc.Command(cmd)) return Fail(out error);
            }
            return true;
        }

        static bool Fail(out string error) { error = "MPC-HC didn't answer. Is its web interface on?"; return false; }
    }
}
