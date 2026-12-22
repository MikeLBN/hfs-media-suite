// Media Suite helper for Windows: opens "Play on this PC" links (hfsmedia://) in MPC-HC and runs the Media Suite remote.
// One copy runs per Windows user; a second start hands its link to the first and quits.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace MediaSuiteHelper
{
    static partial class Program
    {
        const string PipeName = "MediaSuiteHelper-links";

        [STAThread]
        static int Main(string[] args)
        {
            string link = null;
            foreach (var a in args) if (a.StartsWith("hfsmedia:", StringComparison.OrdinalIgnoreCase)) link = a;

            var updated = Updater.JustUpdated(args);
            try { Updater.AfterUpdate(args, Application.ExecutablePath); } catch (Exception e) { Log.Write("after update: " + e.Message); }

            bool first;
            using (var mutex = new Mutex(true, @"Local\MediaSuiteHelper-single", out first))
            {
                if (!first)
                {
                    if (link != null) Hand(link);
                    return 0;
                }
                Log.Write("start " + Version + (link != null ? " with a link" : ""));
                Protocol.Register();
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                SynchronizationContext.SetSynchronizationContext(new WindowsFormsSynchronizationContext());
                var app = new TrayApp(Settings.Load());
                var ui = SynchronizationContext.Current;
                var listener = new Thread(delegate () { Listen(ui, app); }) { IsBackground = true, Name = "links" };
                listener.Start();
                if (link != null) ui.Post(delegate { app.HandleLink(link); }, null);
                else if (updated) app.Notice("Media Suite helper updated", "This PC now has version " + Version + ".", false);
                else if (Updater.JustRestarted(args)) app.Notice("Media Suite helper restarted", "It uses the new ports now.", false);
                else if (args.Length == 0) app.Notice("Media Suite helper is running", "Play on this PC now works in the media page on this computer. Right-click this icon for the remote and settings.", false);
                Application.Run(app);
                GC.KeepAlive(mutex);
            }
            return 0;
        }

        // the running copy gets the link
        static void Hand(string link)
        {
            for (int i = 0; i < 5; i++)
            {
                try
                {
                    using (var pipe = new NamedPipeClientStream(".", PipeName, PipeDirection.Out))
                    {
                        pipe.Connect(2000);
                        var bytes = Encoding.UTF8.GetBytes(link + "\n");
                        pipe.Write(bytes, 0, bytes.Length);
                        pipe.Flush();
                        return;
                    }
                }
                catch { Thread.Sleep(400); }
            }
        }

        static void Listen(SynchronizationContext ui, TrayApp app)
        {
            while (true)
            {
                try
                {
                    using (var pipe = new NamedPipeServerStream(PipeName, PipeDirection.In, 1, PipeTransmissionMode.Byte))
                    {
                        pipe.WaitForConnection();
                        using (var r = new StreamReader(pipe, Encoding.UTF8))
                        {
                            var line = r.ReadLine();
                            if (line != null && line.Length < 64 * 1024 && line.StartsWith("hfsmedia:", StringComparison.OrdinalIgnoreCase))
                                ui.Post(delegate { app.HandleLink(line.Trim()); }, null);
                        }
                    }
                }
                catch (Exception e) { Log.Write("pipe: " + e.Message); Thread.Sleep(1000); }
            }
        }
    }

    // hfsmedia://play/?d=<base64url of the page's JSON>
    static class Links
    {
        // "play" (a server file) or "open" (a web link from the page's "open a link" pill)
        public static string Action(string link)
        {
            Uri u;
            if (!Uri.TryCreate(link, UriKind.Absolute, out u) || u.Scheme != "hfsmedia") throw new FormatException("It isn't an HFS Media Suite link.");
            return u.Host.ToLowerInvariant();
        }

        // hfsmedia://update/?d={"server":"<server origin>"} → the server to fetch the new helper from
        public static string ParseUpdate(string link)
        {
            Uri u;
            if (!Uri.TryCreate(link, UriKind.Absolute, out u) || u.Scheme != "hfsmedia" || !string.Equals(u.Host, "update", StringComparison.OrdinalIgnoreCase)) throw new FormatException("It isn't an HFS Media Suite link.");
            string data = null;
            foreach (var part in u.Query.TrimStart('?').Split('&'))
                if (part.StartsWith("d=")) data = Uri.UnescapeDataString(part.Substring(2));
            if (string.IsNullOrEmpty(data)) throw new FormatException("The link is empty.");
            Dictionary<string, object> d;
            try { d = Json.Obj(Text.FromBase64Url(data)); }
            catch (Exception) { throw new FormatException("The link is damaged."); }
            var origin = Settings.OriginOf(Json.Str(d, "server"));
            if (origin == null) throw new FormatException("The link has no server address.");
            return origin;
        }

        // hfsmedia://open/?d={"server":"<server origin>","url":"https://…"} → the server that asked, and the web link
        public static void ParseOpen(string link, out string origin, out string url)
        {
            Uri u;
            if (!Uri.TryCreate(link, UriKind.Absolute, out u) || u.Scheme != "hfsmedia" || !string.Equals(u.Host, "open", StringComparison.OrdinalIgnoreCase)) throw new FormatException("It isn't an HFS Media Suite link.");
            string data = null;
            foreach (var part in u.Query.TrimStart('?').Split('&'))
                if (part.StartsWith("d=")) data = Uri.UnescapeDataString(part.Substring(2));
            if (string.IsNullOrEmpty(data)) throw new FormatException("The link is empty.");
            Dictionary<string, object> d;
            try { d = Json.Obj(Text.FromBase64Url(data)); }
            catch (Exception) { throw new FormatException("The link is damaged."); }
            origin = Settings.OriginOf(Json.Str(d, "server"));
            if (origin == null) throw new FormatException("The link has no server address.");
            var raw = Json.Str(d, "url");
            url = WebLink(raw) ?? SameServer(origin, raw); // a link to the server itself may have a plain name like "myserver"
            if (url == null) throw new FormatException("That doesn't look like a web link.");
        }

        // a link to one of the server's own files, so the helper plays it with its login (share or its local address),
        // never handing MPC-HC an address that would ask for a sign-in: the HFS path, or null for any other link
        public static string ServerFile(string origin, string url)
        {
            Uri u;
            if (origin == null || !Uri.TryCreate((url ?? "").Trim(), UriKind.Absolute, out u)) return null;
            if (!string.Equals(Settings.OriginOf(u.GetLeftPart(UriPartial.Authority)), origin, StringComparison.OrdinalIgnoreCase)) return null;
            var p = u.AbsolutePath;
            if (!p.StartsWith("/") || p.StartsWith("//") || p.StartsWith("/~/") || p.EndsWith("/") || u.Query != "" || u.UserInfo != "") return null;
            return p;
        }
        static string SameServer(string origin, string raw)
        {
            raw = (raw ?? "").Trim();
            if (raw.Length == 0 || raw.Length > 2048) return null;
            foreach (var c in raw) if (char.IsWhiteSpace(c) || char.IsControl(c) || "\"<>\\^`{|}".IndexOf(c) >= 0) return null;
            return ServerFile(origin, raw) != null ? new Uri(raw).AbsoluteUri : null;
        }
        public static PlayItem FileItem(string origin, string url)
        {
            var file = ServerFile(origin, url);
            if (file == null) return null;
            return new PlayItem { File = file, Url = origin + file, Title = Path.GetFileNameWithoutExtension(Text.Unescape(file.Substring(file.LastIndexOf('/') + 1))) };
        }

        // only a plain http(s) address goes to MPC-HC: never a switch, a file or anything with quotes
        public static string WebLink(string raw)
        {
            raw = (raw ?? "").Trim();
            if (raw.Length == 0 || raw.Length > 2048) return null;
            foreach (var c in raw) if (char.IsWhiteSpace(c) || char.IsControl(c) || "\"<>\\^`{|}".IndexOf(c) >= 0) return null;
            Uri u;
            if (!Uri.TryCreate(raw, UriKind.Absolute, out u) || (u.Scheme != "http" && u.Scheme != "https") || u.UserInfo != "" || !u.Host.Contains(".")) return null;
            return u.AbsoluteUri;
        }

        // hfsmedia://music/?d={"server":"<server origin>","files":[{"file":"/music/…","title":"…"}],"append":false}
        // → the server, the songs (the server's own files only) and whether they go after what MPC-HC already has
        public static List<PlayItem> ParseMusic(string link, out string origin, out bool append)
        {
            Uri u;
            if (!Uri.TryCreate(link, UriKind.Absolute, out u) || u.Scheme != "hfsmedia" || !string.Equals(u.Host, "music", StringComparison.OrdinalIgnoreCase)) throw new FormatException("It isn't an HFS Media Suite link.");
            string data = null;
            foreach (var part in u.Query.TrimStart('?').Split('&'))
                if (part.StartsWith("d=")) data = Uri.UnescapeDataString(part.Substring(2));
            if (string.IsNullOrEmpty(data)) throw new FormatException("The link is empty.");
            Dictionary<string, object> d;
            try { d = Json.Obj(Text.FromBase64Url(data)); }
            catch (Exception) { throw new FormatException("The link is damaged."); }
            origin = Settings.OriginOf(Json.Str(d, "server"));
            if (origin == null) throw new FormatException("The link has no server address.");
            append = d.ContainsKey("append") && d["append"] is bool && (bool)d["append"];
            var songs = Songs(Json.List(d, "files"), origin);
            if (songs.Count == 0) throw new FormatException("The link has no songs.");
            return songs;
        }
        // the songs a page asked for: server paths only (never another site, a disk path or a switch), at most 2000
        public static List<PlayItem> Songs(System.Collections.IList list, string origin)
        {
            var songs = new List<PlayItem>();
            foreach (var o in list)
            {
                var e = o as Dictionary<string, object>;
                if (e == null || songs.Count >= 2000) continue;
                var file = Json.Str(e, "file");
                if (!file.StartsWith("/") || file.StartsWith("//") || file.StartsWith("/~/") || file.Contains("\\") || file.Contains("\"") || file.EndsWith("/")) continue;
                bool bad = false;
                foreach (var c in file) if (char.IsControl(c) || char.IsWhiteSpace(c)) bad = true;
                if (bad) continue;
                var title = Json.Str(e, "title").Replace("\r", " ").Replace("\n", " ");
                if (title.Length > 200) title = title.Substring(0, 200);
                if (title == "") title = Path.GetFileNameWithoutExtension(Text.Unescape(file.Substring(file.LastIndexOf('/') + 1)));
                songs.Add(new PlayItem { File = file, Url = origin + file, Title = title });
            }
            return songs;
        }

        public static PlayItem Parse(string link)
        {
            Uri u;
            if (!Uri.TryCreate(link, UriKind.Absolute, out u) || u.Scheme != "hfsmedia") throw new FormatException("It isn't an HFS Media Suite link.");
            if (!string.Equals(u.Host, "play", StringComparison.OrdinalIgnoreCase)) throw new FormatException("This helper only knows how to play.");
            string data = null;
            foreach (var part in u.Query.TrimStart('?').Split('&'))
                if (part.StartsWith("d=")) data = Uri.UnescapeDataString(part.Substring(2));
            if (string.IsNullOrEmpty(data)) throw new FormatException("The link is empty.");
            PlayItem item;
            try { item = PlayItem.From(Json.Obj(Text.FromBase64Url(data))); }
            catch (Exception) { throw new FormatException("The link is damaged."); }
            var origin = Settings.OriginOf(item.Url);
            if (origin == null) throw new FormatException("The link has no server address.");
            if (!item.File.StartsWith("/")) throw new FormatException("The link doesn't say which file to play.");
            // continue watching goes back to the same server, nowhere else
            if (item.Progress != "" && Settings.OriginOf(item.Progress) != origin) item.Progress = "";
            if (Settings.OriginOf(item.Url) != origin || !new Uri(item.Url).AbsolutePath.Equals(new Uri(origin + item.File).AbsolutePath, StringComparison.OrdinalIgnoreCase))
                item.Url = origin + item.File;
            if (item.Start < 0 || double.IsNaN(item.Start) || double.IsInfinity(item.Start)) item.Start = 0;
            if (item.Title == "") item.Title = Path.GetFileNameWithoutExtension(Text.Unescape(item.File.Substring(item.File.LastIndexOf('/') + 1)));
            return item;
        }
    }

    static class Protocol
    {
        // HKCU only: no admin rights, nothing outside this Windows account
        public static void Register()
        {
            try
            {
                var exe = Application.ExecutablePath;
                using (var k = Registry.CurrentUser.CreateSubKey(@"Software\Classes\hfsmedia"))
                {
                    k.SetValue("", "URL:HFS Media Suite link");
                    k.SetValue("URL Protocol", "");
                    using (var icon = k.CreateSubKey("DefaultIcon")) icon.SetValue("", "\"" + exe + "\",0");
                    using (var cmd = k.CreateSubKey(@"shell\open\command")) cmd.SetValue("", "\"" + exe + "\" \"%1\"");
                }
            }
            catch (Exception e) { Log.Write("register: " + e.Message); }
        }
    }
}
