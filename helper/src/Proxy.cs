// the server through this PC: http://<this PC>:<remote port + 1>/media on a phone or another computer at home shows the
// the server media page, and its "this pc" plays here, in MPC-HC on the PC running the helper. With a login saved in the
// helper for that server, everything through here is already signed in as that account (no sign-in page); without one,
// you sign in as usual.
// Everything is passed through to the server as it is; the helper only answers /~/media-suite-pc/… itself:
//   ping            the page asks whether the helper answers (and where its remote is)
//   play, open      Play / "open a link" on this PC, for a browser signed in to the server (checked with the server)
//   music           the music page's "this pc": songs as one playlist in MPC-HC here
//   update          the media page's "update the helper": the MediaSuiteHelper.exe that the server carries replaces this one
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Text;
using System.Threading;

namespace MediaSuiteHelper
{
    class SiteProxy
    {
        public int Port { get; private set; }
        public int RemotePort;                       // the remote's port, for the page's "its remote is at …"
        public Func<string> Upstream;                // the server address (http://myserver or https://…), "" when not known yet
        public Action<PlayItem, string> Play;        // the item (addresses on the server) and the browser's cookie
        public Action<string> OpenWeb;
        public Action<string, string> Update;        // the helper that the server carries replaces this one: the server's address, the browser's cookie
        public Action<List<PlayItem>, bool, string> Music; // songs (addresses on the server), add after what plays, the browser's cookie
        public Action<string> Unreachable;           // the server stopped answering at that address
        public Func<string, string[]> LoginFor;      // the helper's own login (user, password) for that server, or null
        public string MachineName = Environment.MachineName;
        TcpListener listener;
        volatile bool running;

        public SiteProxy(int port) { Port = port; }
        static SiteProxy() { ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12; } // for an https server

        public void Start()
        {
            try
            {
                listener = new TcpListener(IPAddress.IPv6Any, Port);
                listener.Server.SetSocketOption(SocketOptionLevel.IPv6, SocketOptionName.IPv6Only, false);
                listener.Start();
            }
            catch (Exception)
            {
                listener = new TcpListener(IPAddress.Any, Port);
                listener.Start();
            }
            running = true;
            new Thread(Accept) { IsBackground = true, Name = "site" }.Start();
            Log.Write("library through this PC on port " + Port);
        }

        public void Stop() { running = false; try { listener.Stop(); } catch { } }

        void Accept()
        {
            while (running)
            {
                TcpClient c;
                try { c = listener.AcceptTcpClient(); }
                catch { if (!running) return; Thread.Sleep(200); continue; }
                new Thread(() => Serve(c)) { IsBackground = true, Name = "site-req" }.Start(); // streams can run for hours
            }
        }

        void Serve(TcpClient c)
        {
            using (c)
            {
                try
                {
                    c.ReceiveTimeout = 15000; c.SendTimeout = 120000;
                    var stream = c.GetStream();
                    var req = MiniServer.Read(stream);
                    if (req == null) return;
                    req.Remote = ((IPEndPoint)c.Client.RemoteEndPoint).Address;
                    Handle(req, stream);
                }
                catch (IOException) { }
                catch (SocketException) { }
                catch (Exception e) { Log.Write("site: " + e.Message); }
            }
        }

        void Handle(Request req, Stream s)
        {
            // the same doors as the remote: the home network only, and only by this PC's own address (no other site's name)
            if (!Net.IsLocalClient(req.Remote)) { MiniServer.SendError(s, 403, "home network only"); return; }
            var host = req.Header("Host");
            if (!MiniServer.HostLooksLocal(host)) { MiniServer.SendError(s, 403, "open the library by this PC's address"); return; }
            var mine = "http://" + host.ToLowerInvariant();
            var up = Settings.OriginOf(Upstream != null ? Upstream() : "");
            if (req.Path.StartsWith("/~/media-suite-pc/")) { Local(req, s, mine, up); return; }
            if (up == null) { Page(s, 503, NoServerYet()); return; }
            Forward(req, s, mine, up);
        }

        // ---------- the helper's own answers ----------
        void Local(Request req, Stream s, string mine, string up)
        {
            var what = req.Path.Substring("/~/media-suite-pc/".Length);
            if (what == "ping" && req.Method == "GET")
            {
                var host = new Uri(mine).Host; // "[fe80::1]" keeps its brackets
                MiniServer.SendJson(s, 200, new Dictionary<string, object> {
                    { "helper", "media-suite" }, { "version", Program.Version }, { "name", MachineName },
                    { "remote", "http://" + (host.Contains(":") && !host.StartsWith("[") ? "[" + host + "]" : host) + ":" + RemotePort + "/" },
                    { "signedIn", HostUser(up) } }); // the account everything here is signed in as ("" when you sign in yourself)
                return;
            }
            if (what != "play" && what != "open" && what != "music" && what != "update") { MiniServer.SendError(s, 404, "not found"); return; }
            if (req.Method != "POST") { MiniServer.SendError(s, 405, "POST only"); return; }
            // only the page itself: a JSON request with HFS's header (other sites can't send those without asking), from this address
            var origin = req.Header("Origin");
            if (req.Header("x-hfs-anti-csrf") != "1" || !req.Header("Content-Type").StartsWith("application/json", StringComparison.OrdinalIgnoreCase)
                || (origin != "" && !string.Equals(origin, mine, StringComparison.OrdinalIgnoreCase)))
            { MiniServer.SendError(s, 403, "only the media page can ask this"); return; }
            if (up == null) { MiniServer.SendError(s, 503, NoServerYet()); return; }
            Dictionary<string, object> input;
            try { input = Json.Obj(Encoding.UTF8.GetString(req.Body)); }
            catch { MiniServer.SendError(s, 400, "invalid JSON"); return; }
            var cookie = req.Header("Cookie");
            string who;
            if (!SignedIn(up, cookie, AuthFor(req, up), out who)) { MiniServer.SendError(s, 403, "Sign in to HFS first"); return; }
            if (what == "update")
            {
                Log.Write("site: " + who + " updates the helper on this PC");
                if (Update != null) Update(up, cookie);
                MiniServer.SendJson(s, 200, new Dictionary<string, object> { { "ok", true } });
                return;
            }
            if (what == "music")
            {
                var songs = Links.Songs(Json.List(input, "files"), up);
                if (songs.Count == 0) { MiniServer.SendError(s, 400, "No songs to play"); return; }
                var append = input.ContainsKey("append") && input["append"] is bool && (bool)input["append"];
                Log.Write("site: " + who + " plays " + songs.Count + " song(s) on this PC");
                if (Music != null) Music(songs, append, cookie);
                MiniServer.SendJson(s, 200, new Dictionary<string, object> { { "ok", true }, { "sent", songs.Count } });
                return;
            }
            if (what == "open")
            {
                // one of the server's own files (by this PC's address or the server's): played like Play, with a login
                var own = Links.FileItem(Settings.OriginOf(mine), Json.Str(input, "url")) ?? Links.FileItem(up, Json.Str(input, "url"));
                if (own != null)
                {
                    try { own = ToServer(own, mine, up); } catch (FormatException e) { MiniServer.SendError(s, 400, e.Message); return; }
                    Log.Write("site: " + who + " plays " + own.File + " on this PC");
                    if (Play != null) Play(own, cookie);
                    MiniServer.SendJson(s, 200, new Dictionary<string, object> { { "ok", true } });
                    return;
                }
                var url = Links.WebLink(Json.Str(input, "url"));
                if (url == null) { MiniServer.SendError(s, 400, "That doesn't look like a web link"); return; }
                Log.Write("site: " + who + " opens a link on this PC");
                if (OpenWeb != null) OpenWeb(url);
                MiniServer.SendJson(s, 200, new Dictionary<string, object> { { "ok", true } });
                return;
            }
            PlayItem item;
            try { item = ToServer(PlayItem.From(input), mine, up); }
            catch (FormatException e) { MiniServer.SendError(s, 400, e.Message); return; }
            Log.Write("site: " + who + " plays " + item.File + " on this PC");
            if (Play != null) Play(item, cookie);
            MiniServer.SendJson(s, 200, new Dictionary<string, object> { { "ok", true } });
        }

        // the page's addresses are this PC's (the page came through here): the helper plays from the server itself
        public static PlayItem ToServer(PlayItem item, string mine, string up)
        {
            if (item.File == null || !item.File.StartsWith("/") || item.File.StartsWith("//")) throw new FormatException("The page didn't say which file to play.");
            item.Url = up + item.File;
            var p = item.Progress ?? "";
            var po = Settings.OriginOf(p);
            item.Progress = po != null && (po == mine.ToLowerInvariant() || po == up) ? up + new Uri(p).PathAndQuery : "";
            if (item.Start < 0 || double.IsNaN(item.Start) || double.IsInfinity(item.Start)) item.Start = 0;
            if (item.Title == "") item.Title = Path.GetFileNameWithoutExtension(Text.Unescape(item.File.Substring(item.File.LastIndexOf('/') + 1)));
            return item;
        }

        // the helper's login for this server, as a header ("" without one)
        string HostAuth(string up)
        {
            var l = up != null && LoginFor != null ? LoginFor(up) : null;
            if (l == null || l.Length < 2 || string.IsNullOrEmpty(l[0])) return "";
            return "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes(l[0] + ":" + (l[1] ?? "")));
        }
        string HostUser(string up)
        {
            var l = up != null && LoginFor != null ? LoginFor(up) : null;
            return l != null && l.Length >= 2 && !string.IsNullOrEmpty(l[0]) ? l[0] : "";
        }
        // what goes to the server: the browser's own Authorization if it sent one, otherwise the helper's login
        string AuthFor(Request req, string up) { var a = req.Header("Authorization"); return a != "" ? a : HostAuth(up); }

        // the server says whether this browser's login (or the helper's) is good, and whose it is
        static bool SignedIn(string up, string cookie, string auth, out string who)
        {
            who = "";
            if (string.IsNullOrEmpty(cookie) && string.IsNullOrEmpty(auth)) return false;
            try
            {
                var r = (HttpWebRequest)WebRequest.Create(up + "/~/media-suite/whoami");
                r.Method = "GET"; r.Timeout = 10000; r.AllowAutoRedirect = false; r.Proxy = null;
                r.UserAgent = "media-suite-pc/" + Program.Version; r.Accept = "application/json";
                if (!string.IsNullOrEmpty(cookie)) r.Headers["Cookie"] = cookie;
                if (!string.IsNullOrEmpty(auth)) r.Headers["Authorization"] = auth;
                using (var resp = (HttpWebResponse)r.GetResponse())
                using (var rd = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    who = Json.Str(Json.Obj(rd.ReadToEnd()), "user");
                    return resp.StatusCode == HttpStatusCode.OK && who != "";
                }
            }
            catch (WebException e) { if (e.Response != null) e.Response.Close(); return false; }
            catch (Exception) { return false; }
        }

        // ---------- passing everything else through ----------
        static readonly HashSet<string> dropRequest = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
            "Host", "Connection", "Keep-Alive", "Proxy-Connection", "Proxy-Authorization", "TE", "Upgrade", "Transfer-Encoding",
            "Content-Length", "Origin", "Referer", "X-Media-Suite-PC", "Forwarded", "X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto", "Authorization" };

        void Forward(Request req, Stream s, string mine, string up)
        {
            var target = new Uri(up);
            var sb = new StringBuilder();
            sb.Append(req.Method).Append(' ').Append(req.Target).Append(" HTTP/1.1\r\n");
            sb.Append("Host: ").Append(target.IsDefaultPort ? target.Host : target.Host + ":" + target.Port).Append("\r\n");
            foreach (var kv in req.Headers)
                if (!dropRequest.Contains(kv.Key)) sb.Append(kv.Key).Append(": ").Append(kv.Value).Append("\r\n");
            // the server sees its own address, as if the page were opened there
            if (req.Header("Origin") != "") sb.Append("Origin: ").Append(RewriteOrigin(req.Header("Origin"), mine, up)).Append("\r\n");
            if (req.Header("Referer") != "") sb.Append("Referer: ").Append(RewriteOrigin(req.Header("Referer"), mine, up)).Append("\r\n");
            sb.Append("X-Media-Suite-PC: ").Append(SafeName(MachineName)).Append("\r\n");
            var auth = AuthFor(req, up); // already signed in as the helper's account, unless the browser brings its own
            if (auth != "") sb.Append("Authorization: ").Append(auth.Replace("\r", "").Replace("\n", "")).Append("\r\n");
            if (req.Body.Length > 0 || req.Method == "POST" || req.Method == "PUT") sb.Append("Content-Length: ").Append(req.Body.Length).Append("\r\n");
            sb.Append("Connection: close\r\n\r\n");

            TcpClient conn;
            try { conn = new TcpClient(); conn.Connect(target.Host, target.Port); }
            catch (Exception e) { Log.Write("site: " + up + ": " + e.Message); if (Unreachable != null) Unreachable(up); Page(s, 502, NotReachable()); return; }
            using (conn)
            {
                conn.ReceiveTimeout = 600000; conn.SendTimeout = 60000;
                Stream u = conn.GetStream();
                if (target.Scheme == "https")
                {
                    var ssl = new SslStream(u, false);
                    try { ssl.AuthenticateAsClient(target.Host, null, SslProtocols.Tls12 | SslProtocols.Tls11 | SslProtocols.Tls, true); }
                    catch (Exception e) { Page(s, 502, "The server's secure connection failed: " + e.Message); return; }
                    u = ssl;
                }
                using (u)
                {
                    var head = Encoding.ASCII.GetBytes(sb.ToString());
                    u.Write(head, 0, head.Length);
                    if (req.Body.Length > 0) u.Write(req.Body, 0, req.Body.Length);
                    u.Flush();

                    var respHead = ReadHead(u);
                    if (respHead == null) { Page(s, 502, "The server closed the connection"); return; }
                    var outHead = Encoding.ASCII.GetBytes(RewriteResponseHead(respHead, mine, up));
                    s.Write(outHead, 0, outHead.Length);
                    u.CopyTo(s, 64 * 1024); // the body as it comes (chunks, compression and all); the server closes when done
                }
            }
        }

        static string ReadHead(Stream u)
        {
            var head = new MemoryStream();
            int matched = 0;
            while (matched < 4)
            {
                var b = u.ReadByte();
                if (b < 0) return null;
                head.WriteByte((byte)b);
                if (head.Length > 64 * 1024) return null;
                matched = (b == '\r' && (matched == 0 || matched == 2)) || (b == '\n' && (matched == 1 || matched == 3)) ? matched + 1 : (b == '\r' ? 1 : 0);
            }
            return Encoding.GetEncoding("ISO-8859-1").GetString(head.ToArray());
        }

        // the server's answer, readable at this PC's address: cookies without "Secure"/domain (this address is plain http),
        // redirects to the server's own address pointed here, and one request per connection
        public static string RewriteResponseHead(string head, string mine, string up)
        {
            var lines = head.Split(new[] { "\r\n" }, StringSplitOptions.None);
            var sb = new StringBuilder();
            sb.Append(lines[0]).Append("\r\n");
            for (int i = 1; i < lines.Length; i++)
            {
                var line = lines[i];
                if (line == "") continue;
                var k = line.IndexOf(':');
                if (k <= 0) continue;
                var name = line.Substring(0, k).Trim(); var value = line.Substring(k + 1).Trim();
                switch (name.ToLowerInvariant())
                {
                    case "connection": case "keep-alive": case "strict-transport-security": case "alt-svc": continue;
                    case "set-cookie": value = FixCookie(value); break;
                    case "location": case "content-location": value = RewriteOrigin(value, up, mine); break;
                    case "content-security-policy": value = DropDirective(value, "upgrade-insecure-requests"); if (value == "") continue; break;
                }
                sb.Append(name).Append(": ").Append(value).Append("\r\n");
            }
            sb.Append("Connection: close\r\n\r\n");
            return sb.ToString();
        }

        public static string FixCookie(string v)
        {
            var parts = v.Split(';');
            var keep = new List<string>();
            for (int i = 0; i < parts.Length; i++)
            {
                var p = parts[i].Trim();
                if (i > 0)
                {
                    var low = p.ToLowerInvariant();
                    if (low == "secure" || low == "partitioned" || low.StartsWith("domain=")) continue;
                    if (low == "samesite=none") p = "SameSite=Lax";
                }
                if (p != "" || i == 0) keep.Add(p);
            }
            return string.Join("; ", keep);
        }

        static string RewriteOrigin(string value, string from, string to)
        {
            if (value.StartsWith(from, StringComparison.OrdinalIgnoreCase) && (value.Length == from.Length || value[from.Length] == '/' || value[from.Length] == '?'))
                return to + value.Substring(from.Length);
            return value;
        }

        static string DropDirective(string csp, string directive)
        {
            var keep = new List<string>();
            foreach (var d in csp.Split(';'))
                if (d.Trim() != "" && !d.Trim().Equals(directive, StringComparison.OrdinalIgnoreCase)) keep.Add(d.Trim());
            return string.Join("; ", keep);
        }

        // a fresh helper that hasn't been told where HFS is yet
        string NoServerYet() { return "The helper on " + MachineName + " doesn't know your HFS server yet. Enter its address in the helper's Settings (right-click its tray icon), or play something once from the media page on that PC."; }

        string NotReachable() { return "The server isn't reachable from " + MachineName + " right now."; }

        public static string SafeName(string name)
        {
            var sb = new StringBuilder();
            foreach (var ch in name ?? "") if (sb.Length < 40 && ch < 128 && (char.IsLetterOrDigit(ch) || ch == '-' || ch == '_' || ch == '.')) sb.Append(ch);
            return sb.Length > 0 ? sb.ToString() : "PC";
        }

        static void Page(Stream s, int code, string text)
        {
            var html = "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\"><title>HFS Media Suite</title>" +
                "<body style=\"font:15px/1.5 system-ui,sans-serif;background:#1d1f27;color:#f5f6f7;padding:32px;max-width:560px\"><p>" +
                WebUtility.HtmlEncode(text) + "</p>";
            MiniServer.Send(s, code, "text/html; charset=utf-8", Encoding.UTF8.GetBytes(html), null);
        }
    }
}
