// Plays a video from the server in MPC-HC and keeps an eye on it: continue watching, the up-next card, the next episode.
// Also answers the remote page, for whatever MPC-HC is playing.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace MediaSuiteHelper
{
    interface IUi
    {
        void Notice(string title, string text, bool error);
        void ShowUpNext(string label, int secondsLeft);
        void HideUpNext();
    }

    class Session
    {
        public PlayItem Item;
        public HfsClient Client;
        public string Target;          // what MPC-HC was given: a \\share path or the helper's own address
        public List<string> Subs = new List<string>(); // subtitle files handed to MPC-HC with it
        public DateTime OpenedAt;
        public bool Seen;              // MPC-HC has shown this file
        public double Pos, Dur;
        public int LastState = -1;
        public DateTime LastSave = DateTime.MinValue;
        public double LastSavedPos = -1;
        public bool StartChecked;
        public bool NextLooked; public PlayItem Next; public string NextWhy = "";
        public bool UpNextCancelled, UpNextShown, Ended;
        public DateTime EndSince = DateTime.MinValue;
    }

    partial class Controller : IRemote
    {
        public Mpc Mpc;
        public MiniServer Http;
        public IUi Ui;
        // the computer whose shares hold the files: the server the link came from (tests turn it off)
        public Func<HfsClient, string> ShareHost = c => { try { return new Uri(c.Origin).Host; } catch { return null; } };
        public int PollMs = 1000;
        public int SaveEverySeconds = 10;
        public int UpNextSeconds = 30;
        public TimeSpan UncTimeout = TimeSpan.FromSeconds(12); // a share that's asleep or not connected yet can take a while to answer
        DateTime sharesDownUntil = DateTime.MinValue;           // after a share didn't answer: stream for a while instead of waiting each time

        readonly object gate = new object();
        Session session;
        MpcStatus last = new MpcStatus();
        Thread loop;
        volatile bool running;
        readonly Dictionary<string, Tuple<DateTime, List<CatalogEntry>>> catalogs = new Dictionary<string, Tuple<DateTime, List<CatalogEntry>>>();

        public void Start()
        {
            running = true;
            loop = new Thread(Loop) { IsBackground = true, Name = "watch" };
            loop.Start();
        }
        public void Stop() { running = false; }

        public Session Current { get { lock (gate) return session; } }

        // ---------- starting playback ----------
        public void Play(PlayItem item, HfsClient client)
        {
            if (string.IsNullOrEmpty(item.File) || !item.File.StartsWith("/")) throw new ArgumentException("The link didn't say which file to play.");
            List<string> subs;
            var target = Resolve(item, client, out subs);
            Session old;
            lock (gate)
            {
                old = session;
                session = new Session { Item = item, Client = client, Target = target, OpenedAt = DateTime.UtcNow, Subs = subs };
                lastClient = client; announced = false;
            }
            if (old != null && !old.Ended) SaveFinal(old);
            Ui.HideUpNext();
            Mpc.Open(target, item.Start, subs);
        }

        // a web link from the page's "open a link" pill: MPC-HC opens it itself (with its yt-dlp)
        public void OpenWeb(string url)
        {
            Session old;
            lock (gate) { old = session; session = null; }
            if (old != null && !old.Ended) SaveFinal(old);
            Ui.HideUpNext();
            Mpc.Open(url, 0, null);
        }

        // music from the page's "this pc": the songs as one playlist in MPC-HC, each from the helper's own address on this PC
        // (it fetches them from the server with the helper's login, so MPC-HC never meets a sign-in); append adds them to the end
        public int PlayMusic(List<PlayItem> songs, HfsClient client, bool append)
        {
            if (songs == null || songs.Count == 0) throw new ArgumentException("No songs to play.");
            client.CheckLogin();
            var lines = new StringBuilder("#EXTM3U\r\n");
            foreach (var song in songs)
                lines.Append("#EXTINF:-1,").Append(song.Title.Replace("\r", " ").Replace("\n", " ")).Append("\r\n").Append(Http.AddProxy(client, song.File)).Append("\r\n");
            var dir = Path.Combine(Path.GetTempPath(), "MediaSuiteHelper", "music");
            Directory.CreateDirectory(dir);
            try { foreach (var old in Directory.GetFiles(dir, "media-suite-*.m3u8").OrderBy(f => f).Reverse().Skip(5)) File.Delete(old); } catch { }
            var list = Path.Combine(dir, "media-suite-" + DateTime.UtcNow.Ticks + ".m3u8");
            File.WriteAllText(list, lines.ToString(), new UTF8Encoding(true));
            if (!append)
            {
                Session old;
                lock (gate) { old = session; session = null; }
                if (old != null && !old.Ended) SaveFinal(old);
                Ui.HideUpNext();
            }
            lock (gate) { lastClient = client; announced = false; }
            Mpc.OpenList(list, append);
            Log.Write((append ? "added " : "playing ") + songs.Count + " song(s) in MPC-HC");
            return songs.Count;
        }

        // the share when it's there and holds the same file; otherwise the helper serves it from the server
        string Resolve(PlayItem item, HfsClient client, out List<string> subs)
        {
            subs = new List<string>();
            // MPC-HC opens a share path like any file, subtitles included; over http it doesn't load them
            var deadline = DateTime.UtcNow + UncTimeout + TimeSpan.FromSeconds(2); // an unreachable server costs one wait, not one per path
            var candidates = DateTime.UtcNow < sharesDownUntil ? new List<string>() : ShareCandidates(item, client);
            if (candidates.Count == 0 && DateTime.UtcNow < sharesDownUntil) Log.Write("the share didn't answer a moment ago; streaming");
            foreach (var unc in candidates)
            {
                long local = -1;
                var left = deadline - DateTime.UtcNow;
                if (left <= TimeSpan.Zero) { Log.Write("shares too slow; streaming"); sharesDownUntil = DateTime.UtcNow.AddMinutes(2); break; }
                var probe = Task.Run(() => { try { return File.Exists(unc) ? new FileInfo(unc).Length : -1L; } catch { return -1L; } });
                if (probe.Wait(left < UncTimeout ? left : UncTimeout)) local = probe.Result;
                else { Log.Write("no answer from the share in " + (int)UncTimeout.TotalSeconds + " s: " + unc); continue; }
                if (local < 0) { Log.Write("not on the share: " + unc); continue; }
                long remote = -1;
                try { remote = client.Size(item.File); } catch (AuthRequiredException) { throw; } catch { }
                if (remote < 0 || remote == local) { Log.Write("from the share: " + unc); return unc; }
                Log.Write("share copy differs in size (" + local + " vs " + remote + "); trying the next");
            }
            client.CheckLogin();
            subs = FetchSubtitles(item.File, client);
            var url = Http.AddProxy(client, item.File);
            Log.Write("streaming through the helper: " + item.File);
            return url;
        }

        // where the file may be on the server's shares: what the server says first (by the name the link used, then its own), then the old guess
        List<string> ShareCandidates(PlayItem item, HfsClient client)
        {
            var list = new List<string>();
            var host = ShareHost(client);
            if (string.IsNullOrEmpty(host)) return list;
            try
            {
                var sp = client.SharePath(item.File);
                if (sp != null) foreach (var h in new[] { host, sp[0] }) { var u = Library.UncFromShare(h, sp[1], sp[2]); if (u != null && !list.Contains(u, StringComparer.OrdinalIgnoreCase)) list.Add(u); }
            }
            catch (AuthRequiredException) { throw; }
            catch (Exception e) { Log.Write("share path: " + e.Message); }
            var guess = Library.UncPath(host, item.File);
            if (guess != null && !list.Contains(guess, StringComparer.OrdinalIgnoreCase)) list.Add(guess);
            return list;
        }

        static readonly string[] SubExt = { ".srt", ".ass", ".ssa", ".vtt", ".sub", ".idx", ".sup", ".smi" };

        // subtitles next to the video (same name, any language tag), copied to a temp folder for MPC-HC
        List<string> FetchSubtitles(string file, HfsClient client)
        {
            var list = new List<string>();
            try
            {
                var slash = file.LastIndexOf('/');
                var folder = file.Substring(0, slash + 1);
                var stem = Path.GetFileNameWithoutExtension(Text.Unescape(file.Substring(slash + 1))).ToLowerInvariant();
                var names = client.FileNames(folder).Where(n =>
                    SubExt.Contains(Path.GetExtension(n).ToLowerInvariant()) && n.ToLowerInvariant().StartsWith(stem)).Take(12).ToList();
                if (names.Count == 0) return list;
                var dir = Path.Combine(Path.GetTempPath(), "MediaSuiteHelper", "subs", Guid.NewGuid().ToString("N").Substring(0, 8));
                Directory.CreateDirectory(dir);
                foreach (var n in names)
                {
                    var target = Path.Combine(dir, n);
                    client.Download(folder + Uri.EscapeDataString(n), target);
                    list.Add(target);
                }
                Log.Write("subtitles: " + string.Join(", ", names));
            }
            catch (AuthRequiredException) { throw; }
            catch (Exception e) { Log.Write("subtitles: " + e.Message); }
            return list;
        }

        // ---------- watching ----------
        void Loop()
        {
            while (running)
            {
                try { Tick(); } catch (Exception e) { Log.Write("watch: " + e.Message); }
                Thread.Sleep(PollMs);
            }
        }

        public static bool Matches(Session s, MpcStatus st)
        {
            if (s == null || !st.Reachable || st.FilePath == "") return false;
            if (string.Equals(st.FilePath, s.Target, StringComparison.OrdinalIgnoreCase)) return true;
            var want = Text.Unescape(s.Target.Substring(s.Target.LastIndexOfAny(new[] { '/', '\\' }) + 1));
            var have = Text.Unescape(st.FilePath.Substring(st.FilePath.LastIndexOfAny(new[] { '/', '\\' }) + 1));
            return want != "" && string.Equals(want, have, StringComparison.OrdinalIgnoreCase);
        }

        // the account that last played something here from the server: its pages show controls while MPC-HC plays
        HfsClient lastClient;
        DateTime announcedAt = DateTime.MinValue;
        bool announced, announcing;
        public int AnnounceEverySeconds = 10;
        void Announce(MpcStatus st)
        {
            HfsClient c; lock (gate) c = lastClient;
            if (c == null || Http == null || announcing) return;
            var active = st.Reachable && (st.State == 1 || st.State == 2);
            var now = DateTime.UtcNow;
            if (active ? announced && (now - announcedAt).TotalSeconds < AnnounceEverySeconds : !announced) return;
            announcing = true; announcedAt = now; announced = active;
            ThreadPool.QueueUserWorkItem(delegate
            {
                try { c.Player(Environment.MachineName, Http.Port, active); }
                catch (Exception e) { Log.Write("now playing: " + e.Message); }
                finally { announcing = false; }
            });
        }

        public void Tick()
        {
            var st = Mpc.Status();
            Session s;
            lock (gate) { last = st; s = session; }
            Announce(st);
            if (s == null) return;
            var now = DateTime.UtcNow;
            bool mine = Matches(s, st);

            if (!mine)
            {
                // still starting up: MPC-HC may take a while to open a file from the share
                if (!s.Seen && (now - s.OpenedAt).TotalSeconds < 60) return;
                if (!s.Seen && !st.Reachable)
                    Ui.Notice("Turn on MPC-HC's web interface",
                        "In MPC-HC: View → Options → Player → Web Interface → Listen on port " + new Uri(Mpc.BaseUrl).Port + ". Without it, the server can't save where you stopped or start the next episode.", true);
                Finish(s, st.Reachable ? "MPC-HC moved on to something else" : "MPC-HC closed");
                return;
            }
            s.Seen = true;
            if (st.Duration > 0) s.Dur = st.Duration;
            var since = (now - s.OpenedAt).TotalSeconds;

            // MPC-HC sometimes ignores /start when it was already open: seek once ourselves
            if (!s.StartChecked && s.Item.Start > 1 && st.State >= 1 && s.Dur > 0)
            {
                if (st.Position < s.Item.Start - 15 && since < 30)
                {
                    if (since > 2) { Mpc.SeekSeconds(s.Item.Start, s.Dur); s.StartChecked = true; Log.Write("seeked to " + Text.Clock(s.Item.Start)); return; }
                }
                else s.StartChecked = true;
            }

            // a 0 right after a resume is MPC-HC still loading, not you going back to the start
            bool trustPos = !(s.Item.Start > 1 && st.Position < 1 && since < 20);
            if (trustPos && st.State >= 0 && (st.State >= 1 || st.Position > 0)) s.Pos = st.Position;
            s.LastState = st.State;

            if (s.Dur > 0 && trustPos && (now - s.LastSave).TotalSeconds >= SaveEverySeconds && Math.Abs(s.Pos - s.LastSavedPos) >= 1 && s.Pos > 0)
                Save(s, s.Pos);

            if (s.Dur <= 0) return;
            var left = s.Dur - s.Pos;

            // the next episode, looked up once near the end
            if (!s.NextLooked && left < 150) LookUpNext(s);

            if (s.Next != null && !s.UpNextCancelled && left <= UpNextSeconds && st.State == 2 && left > 1)
            {
                s.UpNextShown = true;
                Ui.ShowUpNext(s.Next.Label, (int)Math.Ceiling(left));
            }

            // the end: MPC-HC sits at the last second (stopped or paused) or stops back at 0 after playing to the end
            bool atEnd = left <= 1.5 && st.State != 2;
            bool stoppedAfterEnd = st.State == 0 && s.Dur - s.Pos <= 5;
            if (atEnd || stoppedAfterEnd)
            {
                if (s.EndSince == DateTime.MinValue) { s.EndSince = now; return; }
                if ((now - s.EndSince).TotalSeconds < 1) return;
                Ended(s, true);
            }
            else s.EndSince = DateTime.MinValue;
        }

        void LookUpNext(Session s)
        {
            s.NextLooked = true;
            try
            {
                var all = CatalogOf(s.Client);
                string why;
                var nx = Library.Next(all, s.Item.File, out why);
                s.NextWhy = why;
                Log.Write("next: " + why);
                if (nx != null) s.Next = ItemFor(s, nx);
            }
            catch (Exception e) { s.NextWhy = "couldn't read the library (" + e.Message + ")"; Log.Write("next: " + s.NextWhy); }
        }

        PlayItem ItemFor(Session s, CatalogEntry e)
        {
            var titles = s.Client.EpisodeTitles(e.File);
            string name;
            titles.TryGetValue((e.Season ?? 0) + ":" + (e.Episode ?? 0), out name);
            var code = Library.Code(e);
            return new PlayItem
            {
                File = e.File, Url = s.Client.Absolute(e.File),
                Title = s.Item.Title != "" ? s.Item.Title : e.Label,
                Subtitle = string.IsNullOrEmpty(name) ? code : code + " · " + name,
                Progress = s.Item.Progress,
                Start = s.Client.ResumeAt(e.File),
            };
        }

        List<CatalogEntry> CatalogOf(HfsClient c)
        {
            Tuple<DateTime, List<CatalogEntry>> hit;
            lock (catalogs)
                if (catalogs.TryGetValue(c.Origin, out hit) && (DateTime.UtcNow - hit.Item1).TotalMinutes < 10) return hit.Item2;
            var list = Library.Entries(c.Catalog());
            lock (catalogs) catalogs[c.Origin] = Tuple.Create(DateTime.UtcNow, list);
            Log.Write("library: " + list.Count + " files");
            return list;
        }

        void Save(Session s, double pos)
        {
            try
            {
                s.Client.SaveProgress(s.Item.Progress, s.Item.File, pos, s.Dur);
                s.LastSave = DateTime.UtcNow; s.LastSavedPos = pos;
            }
            catch (Exception e) { s.LastSave = DateTime.UtcNow; Log.Write("progress: " + e.Message); }
        }

        void SaveFinal(Session s)
        {
            if (s.Seen && s.Dur > 0 && s.Pos > 0 && Math.Abs(s.Pos - s.LastSavedPos) >= 1) Save(s, s.Pos);
        }

        void Finish(Session s, string why)
        {
            // played to the very end and MPC-HC closed itself or moved on: that's the end of the episode
            if (s.Seen && s.Dur > 0 && s.Dur - s.Pos <= 4) { Log.Write(why + " at the end"); Ended(s, true); return; }
            lock (gate) { if (session != s) return; session = null; }
            Ui.HideUpNext();
            SaveFinal(s);
            Log.Write(why + "; stopped watching " + s.Item.File + " at " + Text.Clock(s.Pos));
        }

        // the episode is over: mark it watched, then the next one (unless you said no on the card)
        void Ended(Session s, bool advance)
        {
            lock (gate) { if (session != s || s.Ended) return; s.Ended = true; session = null; }
            Ui.HideUpNext();
            Save(s, s.Dur);
            Log.Write("finished " + s.Item.File);
            if (!advance || s.UpNextCancelled) return;
            if (!s.NextLooked) LookUpNext(s);
            if (s.Next == null) { if (s.NextWhy.StartsWith("couldn't")) Ui.Notice("Next episode", "I " + s.NextWhy + ".", true); return; }
            PlaySafely(s.Next, s.Client);
        }

        void PlaySafely(PlayItem item, HfsClient client)
        {
            try { Play(item, client); }
            catch (Exception e) { Log.Write("play: " + e.Message); Ui.Notice("Couldn't play " + item.Label, e.Message, true); }
        }

        // the up-next card's buttons
        public void PlayNextNow()
        {
            Session s;
            lock (gate) s = session;
            if (s == null) return;
            if (!s.NextLooked) LookUpNext(s);
            if (s.Next == null) return;
            SaveFinal(s);
            lock (gate) { if (session != s) return; s.Ended = true; session = null; }
            PlaySafely(s.Next, s.Client);
        }

        public void CancelUpNext()
        {
            lock (gate) if (session != null) session.UpNextCancelled = true;
            Ui.HideUpNext();
        }

        void PlayPrevious(Session s)
        {
            try
            {
                string why;
                var pv = Library.Previous(CatalogOf(s.Client), s.Item.File, out why);
                if (pv == null) { Mpc.SeekPercent(0); return; }
                SaveFinal(s);
                lock (gate) { if (session != s) return; s.Ended = true; session = null; }
                PlaySafely(ItemFor(s, pv), s.Client);
            }
            catch (Exception e) { Log.Write("previous: " + e.Message); }
        }

        // ---------- the remote ----------
        public Dictionary<string, object> Status()
        {
            MpcStatus st; Session s;
            lock (gate) { st = last; s = session; }
            if (loop == null) st = Mpc.Status(); // tests / not started
            var mine = s != null && Matches(s, st);
            var d = new Dictionary<string, object>();
            d["reachable"] = st.Reachable;
            d["state"] = st.State;
            d["title"] = mine ? s.Item.Title : (st.File != "" ? Path.GetFileNameWithoutExtension(Text.Unescape(st.File)) : "");
            d["subtitle"] = mine ? s.Item.Subtitle : "";
            d["library"] = mine;
            d["via"] = mine ? (s.Target.StartsWith(@"\\") ? "share" : "stream") : ""; // streamed: MPC-HC may name tracks by format only
            d["position"] = Math.Round(st.Position, 1);
            d["duration"] = Math.Round(st.Duration, 1);
            d["volume"] = st.Volume;
            d["muted"] = st.Muted;
            d["rate"] = st.Rate;
            AddTracks(d, st, s);
            d["next"] = mine && s.Next != null ? s.Next.Label : null;
            d["machine"] = Environment.MachineName;
            return d;
        }

        public Dictionary<string, object> Command(Dictionary<string, object> input)
        {
            var result = new Dictionary<string, object>();
            bool ok = true;
            MpcStatus st; Session s;
            lock (gate) { st = last; s = session; }
            var cmd = Json.Str(input, "command").ToLowerInvariant();
            int id;
            if (cmd == "next" || cmd == "prev")
            {
                if (s != null && Matches(s, st))
                {
                    if (cmd == "next")
                    {
                        if (!s.NextLooked) LookUpNext(s);
                        if (s.Next != null) ThreadPool.QueueUserWorkItem(delegate { PlayNextNow(); });
                        else { ok = false; result["error"] = s.NextWhy == "" ? "nothing after this one" : s.NextWhy; }
                    }
                    else ThreadPool.QueueUserWorkItem(delegate { PlayPrevious(s); });
                }
                else ok = Mpc.Command(cmd == "next" ? MpcCmd.NextFile : MpcCmd.PrevFile);
            }
            else if (cmd != "" && MpcCmd.Named.TryGetValue(cmd, out id)) ok = Mpc.Command(id);
            else if (Json.Get(input, "seek") != null) ok = Mpc.SeekSeconds(Json.Num(input, "seek", 0), st.Duration);
            else if (Json.Get(input, "skip") != null) ok = Mpc.SeekSeconds(Math.Max(0, st.Position + Json.Num(input, "skip", 0)), st.Duration);
            else if (Json.Get(input, "volume") != null) ok = Mpc.SetVolume((int)Json.Num(input, "volume", st.Volume));
            else if (Json.Get(input, "track") != null)
            {
                string error;
                ok = SelectTrack(Json.Str(input, "track"), st, out error);
                if (!ok) result["error"] = error;
            }
            else if (Json.Get(input, "rate") != null)
            {
                var r = Json.Num(input, "rate", 1);
                if (MpcCmd.Rates.TryGetValue(r, out id)) ok = Mpc.Command(id); else { ok = false; result["error"] = "unsupported speed"; }
            }
            else { ok = false; result["error"] = "unknown command"; }
            result["ok"] = ok;
            if (!ok && !result.ContainsKey("error")) result["error"] = "MPC-HC didn't answer. Is its web interface on?";
            return result;
        }
    }
}
