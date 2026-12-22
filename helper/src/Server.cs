// Talking to the server (HFS + the media-suite plugin), and working out the next episode the way the app does.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Text;

namespace MediaSuiteHelper
{
    class AuthRequiredException : Exception
    {
        public AuthRequiredException(string m) : base(m) { }
    }

    class HfsClient
    {
        public readonly string Origin;   // http://myserver
        public string User = "", Password = "";
        public string Cookie = "";      // a browser's HFS login, when the page came through this PC and the helper has none of its own

        public HfsClient(string origin) { Origin = origin.TrimEnd('/'); }

        static HfsClient()
        {
            // MPC-HC opens several connections at once while seeking; .NET's default is 2 per server
            ServicePointManager.DefaultConnectionLimit = 32;
            ServicePointManager.Expect100Continue = false;
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12; // an https server
        }

        public string Absolute(string pathOrUrl) { return pathOrUrl.StartsWith("/") ? Origin + pathOrUrl : pathOrUrl; }

        public HttpWebRequest Make(string method, string pathOrUrl, int timeoutMs)
        {
            var req = (HttpWebRequest)WebRequest.Create(Absolute(pathOrUrl));
            req.Method = method;
            req.Timeout = timeoutMs; req.ReadWriteTimeout = Math.Max(timeoutMs, 30000);
            req.AllowAutoRedirect = false;
            req.UserAgent = "media-suite-pc/" + Program.Version;
            req.Accept = "application/json, */*";
            if (!string.IsNullOrEmpty(User))
                req.Headers[HttpRequestHeader.Authorization] = "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes(User + ":" + Password));
            else if (!string.IsNullOrEmpty(Cookie)) req.Headers[HttpRequestHeader.Cookie] = Cookie;
            return req;
        }

        public string Call(string method, string path, object body)
        {
            var req = Make(method, path, 10000);
            if (body != null)
            {
                var bytes = Encoding.UTF8.GetBytes(Json.Write(body));
                req.ContentType = "application/json";
                req.Headers["x-hfs-anti-csrf"] = "1";
                req.ContentLength = bytes.Length;
                using (var s = req.GetRequestStream()) s.Write(bytes, 0, bytes.Length);
            }
            try
            {
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var r = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    return r.ReadToEnd();
            }
            catch (WebException e)
            {
                var resp = e.Response as HttpWebResponse;
                if (resp == null) throw;
                var code = (int)resp.StatusCode;
                string text = "";
                try { using (var r = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) text = r.ReadToEnd(); } catch { }
                resp.Close();
                if (code == 401 || code == 403) throw new AuthRequiredException("The server asked for a login (HTTP " + code + ")");
                var err = "";
                try { err = Json.Str(Json.Obj(text), "error"); } catch { }
                throw new WebException("HTTP " + code + (err != "" ? ": " + err : ""));
            }
        }

        // a quick question that tells whether the saved login works
        public void CheckLogin() { Call("GET", "/~/media-suite/progress?file=%2F", null); }

        public Dictionary<string, object> Catalog() { return Json.Obj(Call("GET", "/~/media-suite/catalog", null)); }

        // where you stopped: seconds, or 0 (also when it was watched to the end)
        public double ResumeAt(string file)
        {
            try
            {
                var d = Json.Obj(Call("GET", "/~/media-suite/progress?file=" + Uri.EscapeDataString(file), null));
                if (Json.Bool(d, "done")) return 0;
                var pos = Json.Num(d, "pos", 0);
                return pos > 0 ? pos : 0;
            }
            catch (AuthRequiredException) { throw; }
            catch { return 0; }
        }

        // tells the server that MPC-HC on this PC plays something for this account (or stopped), so its pages show controls for it;
        // the server reaches the remote at this PC's address on that port
        public void Player(string name, int port, bool playing)
        {
            var body = new Dictionary<string, object>();
            body["name"] = name; body["port"] = port; body["playing"] = playing;
            Call("POST", "/~/media-suite/player", body);
        }

        public void SaveProgress(string progressUrl, string file, double pos, double dur)
        {
            var body = new Dictionary<string, object>();
            body["file"] = file; body["pos"] = Math.Round(pos, 1); body["dur"] = Math.Round(dur, 1);
            Call("POST", string.IsNullOrEmpty(progressUrl) ? "/~/media-suite/progress" : progressUrl, body);
        }

        public Dictionary<string, string> EpisodeTitles(string file)
        {
            var map = new Dictionary<string, string>();
            try
            {
                var d = Json.Obj(Call("GET", "/~/media-suite/episodes?file=" + Uri.EscapeDataString(file), null));
                foreach (var o in Json.List(d, "episodes"))
                {
                    var e = Json.O(o);
                    map[(Json.Int(e, "season") ?? 0) + ":" + (Json.Int(e, "episode") ?? 0)] = Json.Str(e, "title");
                }
            }
            catch (Exception e) { Log.Write("episode titles: " + e.Message); }
            return map;
        }

        // the size HFS reports for a file (to check the share copy is the same file), or -1
        public long Size(string path)
        {
            try
            {
                var req = Make("HEAD", path, 8000);
                using (var resp = (HttpWebResponse)req.GetResponse()) return resp.ContentLength;
            }
            catch (WebException e)
            {
                var resp = e.Response as HttpWebResponse;
                if (resp != null) { var code = (int)resp.StatusCode; resp.Close(); if (code == 401 || code == 403) throw new AuthRequiredException("HTTP " + code); }
                return -1;
            }
        }

        // where the server says the file sits on its Windows shares (plugin v39+): host, share and the path inside it; null when it doesn't know
        public string[] SharePath(string file)
        {
            var d = Json.Obj(Call("GET", "/~/media-suite/share-path?file=" + Uri.EscapeDataString(file), null));
            var share = Json.Str(d, "share"); var path = Json.Str(d, "path");
            if (share == "" || path == "") return null;
            return new[] { Json.Str(d, "host"), share, path };
        }

        // names of the files in an HFS folder (for subtitles next to a video)
        public List<string> FileNames(string folder)
        {
            var names = new List<string>();
            var d = Json.Obj(Call("GET", "/~/api/get_file_list?uri=" + Uri.EscapeDataString(folder), null));
            foreach (var o in Json.List(d, "list"))
            {
                var n = Json.Str(Json.O(o), "n");
                if (n != "" && !n.EndsWith("/")) names.Add(n);
            }
            return names;
        }

        public void Download(string path, string target)
        {
            var req = Make("GET", path, 15000);
            using (var resp = req.GetResponse())
            using (var s = resp.GetResponseStream())
            using (var f = File.Create(target)) s.CopyTo(f);
        }
    }

    // one video as the page hands it over (the same shape the Android app gets)
    class PlayItem
    {
        public string File = "", Url = "", Title = "", Subtitle = "", Progress = "";
        public double Start;

        public static PlayItem From(Dictionary<string, object> d)
        {
            return new PlayItem
            {
                File = Json.Str(d, "file"), Url = Json.Str(d, "url"), Title = Json.Str(d, "title"),
                Subtitle = Json.Str(d, "subtitle"), Progress = Json.Str(d, "progress"), Start = Json.Num(d, "start", 0),
            };
        }

        public string Label { get { return Subtitle != "" ? Title + " · " + Subtitle : Title; } }
    }

    class CatalogEntry
    {
        public string File, Name, Dir, Kind, Label, SeriesId;
        public int? Season, Episode;
    }

    static class Library
    {
        public static List<CatalogEntry> Entries(Dictionary<string, object> catalog)
        {
            var list = new List<CatalogEntry>();
            foreach (var o in Json.List(catalog, "items"))
            {
                var x = Json.O(o);
                var file = Json.Str(x, "file");
                if (file == "") continue;
                list.Add(new CatalogEntry
                {
                    File = file, Name = Json.Str(x, "name"), Dir = Json.Str(x, "dir"), Kind = Json.Str(x, "kind"),
                    Label = Json.Str(x, "label"), SeriesId = Json.Str(x, "seriesId"),
                    Season = Json.Int(x, "season"), Episode = Json.Int(x, "episode"),
                });
            }
            return list;
        }

        static string Key(string f) { return Text.Unescape(f ?? ""); }

        // the plugin's order: season, episode, then the file name; another copy of the same episode is skipped.
        // null: not a series episode, or nothing that way.
        public static CatalogEntry Next(List<CatalogEntry> all, string file, out string why) { return Step(all, file, 1, out why); }
        public static CatalogEntry Previous(List<CatalogEntry> all, string file, out string why) { return Step(all, file, -1, out why); }

        static CatalogEntry Step(List<CatalogEntry> all, string file, int step, out string why)
        {
            var me = all.FirstOrDefault(e => Key(e.File) == Key(file));
            if (me == null) { why = "this file isn't in the library"; return null; }
            if (me.Kind != "series" || string.IsNullOrEmpty(me.SeriesId) || !me.Episode.HasValue) { why = "not a series episode"; return null; }
            var eps = all.Where(e => e.SeriesId == me.SeriesId && e.Episode.HasValue).ToList();
            eps.Sort((a, b) =>
            {
                int c = (a.Season ?? 0).CompareTo(b.Season ?? 0);
                if (c == 0) c = a.Episode.Value.CompareTo(b.Episode.Value);
                return c != 0 ? c : Text.Natural(a.File, b.File);
            });
            int i = eps.IndexOf(me);
            for (int j = i + step; j >= 0 && j < eps.Count; j += step)
            {
                var e = eps[j];
                if ((e.Season ?? 0) == (me.Season ?? 0) && e.Episode == me.Episode) continue;
                why = (step > 0 ? "next" : "previous") + " from the library: " + Code(e);
                return e;
            }
            why = step > 0 ? "the last episode in the library (" + eps.Count + " found)" : "the first episode in the library";
            return null;
        }

        public static string Code(CatalogEntry e)
        {
            return string.Format(CultureInfo.InvariantCulture, "S{0:00}E{1:00}", e.Season ?? 0, e.Episode ?? 0);
        }

        // HFS path -> \\host\Share\folder\file, for the shares the server exposes under the same names (Movies, Series)
        // \\host\share\path from what the plugin said; null if any part looks wrong
        public static string UncFromShare(string host, string share, string path)
        {
            if (string.IsNullOrEmpty(host) || string.IsNullOrEmpty(share) || string.IsNullOrEmpty(path)) return null;
            if (host.IndexOfAny(new[] { '\\', '/', ':', '*', '?', '"', '<', '>', '|' }) >= 0 && !host.StartsWith("[")) return null;
            if (share.IndexOfAny(new[] { '\\', '/', ':', '*', '?', '"', '<', '>', '|' }) >= 0) return null;
            var parts = path.Split(new[] { '\\', '/' }, StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length == 0) return null;
            foreach (var p in parts) if (p == ".." || p == "." || p.IndexOfAny(new[] { ':', '*', '?', '"', '<', '>', '|' }) >= 0) return null;
            return @"\\" + host + @"\" + share + @"\" + string.Join(@"\", parts);
        }

        public static string UncPath(string host, string file)
        {
            if (string.IsNullOrEmpty(host) || string.IsNullOrEmpty(file)) return null;
            var parts = file.Split(new[] { '/' }, StringSplitOptions.RemoveEmptyEntries).Select(p => Text.Unescape(p)).ToArray();
            if (parts.Length < 2) return null;
            foreach (var p in parts) if (p == ".." || p == "." || p.IndexOfAny(new[] { '\\', ':', '*', '?', '"', '<', '>', '|' }) >= 0) return null;
            return @"\\" + host + @"\" + string.Join(@"\", parts);
        }
    }
}
