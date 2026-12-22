// A small HTTP server on port 13580 (no URL reservation needed):
//   /f/<id>/<name>   the file from HFS Media Suite helper when the share isn't reachable (this PC only, passes Range through)
//   /                the Media Suite remote for MPC-HC (this PC and the home network only)
//   /api/status, /api/cmd   what the remote page talks to
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;

namespace MediaSuiteHelper
{
    interface IRemote
    {
        Dictionary<string, object> Status();
        Dictionary<string, object> Command(Dictionary<string, object> input);
    }

    class ProxyTarget { public HfsClient Client; public string Path; }

    class Request
    {
        public string Method = "", Target = "", Path = "", Query = "";
        public Dictionary<string, string> Headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public byte[] Body = new byte[0];
        public IPAddress Remote;
        public string Header(string k) { string v; return Headers.TryGetValue(k, out v) ? v : ""; }
    }

    class MiniServer
    {
        public int Port { get; private set; }
        byte[] favicon; // the helper's icon, for the remote's browser tab
        public IRemote Remote;
        public string Page; // the remote page's HTML
        TcpListener listener;
        volatile bool running;
        static readonly ConcurrentDictionary<string, ProxyTarget> proxied = new ConcurrentDictionary<string, ProxyTarget>();

        public MiniServer(int port, IRemote remote)
        {
            Port = port; Remote = remote;
            Page = LoadPage();
        }

        static string LoadPage()
        {
            try
            {
                using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("remote.html"))
                    if (s != null) using (var r = new StreamReader(s, Encoding.UTF8)) return r.ReadToEnd();
            }
            catch { }
            return "<!doctype html><title>Media Suite remote</title><p>The remote page is missing from this build.";
        }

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
            var t = new Thread(Accept) { IsBackground = true, Name = "http" };
            t.Start();
            Log.Write("listening on port " + Port);
        }

        public void Stop() { running = false; try { listener.Stop(); } catch { } }

        public string AddProxy(HfsClient client, string path)
        {
            var id = Guid.NewGuid().ToString("N").Substring(0, 12);
            proxied[id] = new ProxyTarget { Client = client, Path = path };
            var name = path.Substring(path.LastIndexOf('/') + 1);
            return "http://127.0.0.1:" + Port + "/f/" + id + "/" + name;
        }

        // the server file behind one of the helper's own addresses (for reading its track list)
        public bool TryTarget(string url, out ProxyTarget target)
        {
            target = null;
            var prefix = "http://127.0.0.1:" + Port + "/f/";
            if (url == null || !url.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return false;
            var rest = url.Substring(prefix.Length);
            var slash = rest.IndexOf('/');
            return proxied.TryGetValue(slash < 0 ? rest : rest.Substring(0, slash), out target);
        }

        void Accept()
        {
            while (running)
            {
                TcpClient c;
                try { c = listener.AcceptTcpClient(); }
                catch { if (!running) return; Thread.Sleep(200); continue; }
                ThreadPool.QueueUserWorkItem(delegate { Serve(c); });
            }
        }

        void Serve(TcpClient c)
        {
            using (c)
            {
                try
                {
                    c.ReceiveTimeout = 15000; c.SendTimeout = 60000;
                    var stream = c.GetStream();
                    var req = Read(stream);
                    if (req == null) return;
                    req.Remote = ((IPEndPoint)c.Client.RemoteEndPoint).Address;
                    Handle(req, stream);
                }
                catch (IOException) { }      // the player closed the connection; normal while seeking
                catch (SocketException) { }
                catch (Exception e) { Log.Write("http: " + e.Message); }
            }
        }

        internal static Request Read(Stream s)
        {
            var head = new MemoryStream();
            int matched = 0;
            while (matched < 4)
            {
                int b = s.ReadByte();
                if (b < 0) return null;
                head.WriteByte((byte)b);
                if (head.Length > 32 * 1024) return null;
                matched = (b == '\r' && (matched == 0 || matched == 2)) || (b == '\n' && (matched == 1 || matched == 3)) ? matched + 1 : (b == '\r' ? 1 : 0);
            }
            var lines = Encoding.ASCII.GetString(head.ToArray()).Split(new[] { "\r\n" }, StringSplitOptions.None);
            var first = lines[0].Split(' ');
            if (first.Length < 3) return null;
            var req = new Request { Method = first[0].ToUpperInvariant(), Target = first[1] };
            var q = req.Target.IndexOf('?');
            req.Path = q < 0 ? req.Target : req.Target.Substring(0, q);
            req.Query = q < 0 ? "" : req.Target.Substring(q + 1);
            for (int i = 1; i < lines.Length; i++)
            {
                var k = lines[i].IndexOf(':');
                if (k > 0) req.Headers[lines[i].Substring(0, k).Trim()] = lines[i].Substring(k + 1).Trim();
            }
            int len;
            if (int.TryParse(req.Header("Content-Length"), out len) && len > 0)
            {
                if (len > 64 * 1024) return null;
                var body = new byte[len];
                int got = 0;
                while (got < len) { int n = s.Read(body, got, len - got); if (n <= 0) return null; got += n; }
                req.Body = body;
            }
            return req;
        }

        internal static void Send(Stream s, int code, string type, byte[] body, Dictionary<string, string> extra)
        {
            var sb = new StringBuilder();
            sb.Append("HTTP/1.1 ").Append(code).Append(' ').Append(Reason(code)).Append("\r\n");
            sb.Append("Content-Type: ").Append(type).Append("\r\n");
            sb.Append("Content-Length: ").Append(body.Length).Append("\r\n");
            sb.Append("Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n");
            if (extra != null) foreach (var kv in extra) sb.Append(kv.Key).Append(": ").Append(kv.Value).Append("\r\n");
            sb.Append("\r\n");
            var h = Encoding.ASCII.GetBytes(sb.ToString());
            s.Write(h, 0, h.Length);
            s.Write(body, 0, body.Length);
        }

        internal static void SendJson(Stream s, int code, object o) { Send(s, code, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(Json.Write(o)), null); }
        internal static void SendError(Stream s, int code, string msg)
        {
            var d = new Dictionary<string, object>(); d["error"] = msg; SendJson(s, code, d);
        }

        internal static string Reason(int code)
        {
            switch (code)
            {
                case 200: return "OK"; case 206: return "Partial Content"; case 204: return "No Content";
                case 400: return "Bad Request"; case 403: return "Forbidden"; case 404: return "Not Found";
                case 405: return "Method Not Allowed"; case 416: return "Range Not Satisfiable";
                case 502: return "Bad Gateway"; default: return "Status";
            }
        }

        // a page on the internet must not drive the remote through your browser: only plain addresses (IP, localhost, this PC's name)
        internal static bool HostLooksLocal(string host)
        {
            if (host == "") return false;
            if (host.StartsWith("["))
            {
                var end = host.IndexOf(']');
                host = end > 0 ? host.Substring(1, end - 1) : host;
            }
            else
            {
                var colon = host.LastIndexOf(':');
                if (colon > 0) host = host.Substring(0, colon);
            }
            IPAddress ip;
            if (IPAddress.TryParse(host, out ip)) return true;
            host = host.TrimEnd('.').ToLowerInvariant();
            var me = Environment.MachineName.ToLowerInvariant();
            return host == "localhost" || host == me || host == me + ".local" || host == me + ".lan" || host == me + ".home";
        }

        void Handle(Request req, Stream s)
        {
            var remote = req.Remote.IsIPv4MappedToIPv6 ? req.Remote.MapToIPv4() : req.Remote;
            if (req.Path.StartsWith("/f/"))
            {
                if (!IPAddress.IsLoopback(remote)) { SendError(s, 403, "this PC only"); return; }
                Proxy(req, s);
                return;
            }
            if (!Net.IsLocalClient(remote)) { SendError(s, 403, "home network only"); return; }
            if (!HostLooksLocal(req.Header("Host"))) { SendError(s, 403, "open the remote by this PC's address"); return; }

            // the media page asks whether the helper runs here before offering "this pc"; says nothing but that and the version
            if (req.Path == "/api/ping")
            {
                var cors = new Dictionary<string, string>();
                var origin = req.Header("Origin");
                if (origin != "" && origin != "null") { cors["Access-Control-Allow-Origin"] = origin; cors["Vary"] = "Origin"; }
                if (req.Method == "OPTIONS")
                {
                    cors["Access-Control-Allow-Methods"] = "GET";
                    cors["Access-Control-Allow-Private-Network"] = "true"; // Chrome's check for pages reaching this PC
                    cors["Access-Control-Max-Age"] = "600";
                    Send(s, 204, "text/plain", new byte[0], cors);
                    return;
                }
                if (req.Method != "GET") { SendError(s, 405, "GET only"); return; }
                Send(s, 200, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(Json.Write(new Dictionary<string, object> { { "helper", "media-suite" }, { "version", Program.Version } })), cors);
                return;
            }
            if (req.Method == "GET" && (req.Path == "/" || req.Path == "/remote" || req.Path == "/index.html"))
            {
                var extra = new Dictionary<string, string>();
                extra["Content-Security-Policy"] = "default-src 'self'; script-src 'unsafe-inline' 'self'; style-src 'unsafe-inline' 'self'; img-src 'self' data:; frame-ancestors 'none'";
                Send(s, 200, "text/html; charset=utf-8", Encoding.UTF8.GetBytes(Page), extra);
                return;
            }
            if (req.Path == "/favicon.ico")
            {
                if (favicon == null)
                    using (var res = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.ico"))
                    using (var ms = new MemoryStream()) { if (res != null) res.CopyTo(ms); favicon = ms.ToArray(); }
                if (favicon.Length == 0) Send(s, 204, "text/plain", favicon, null); else Send(s, 200, "image/x-icon", favicon, null);
                return;
            }
            if (req.Path == "/api/status" && req.Method == "GET") { SendJson(s, 200, Remote.Status()); return; }
            if (req.Path == "/api/cmd")
            {
                if (req.Method != "POST") { SendError(s, 405, "POST only"); return; }
                if (req.Header("x-media-suite") != "1") { SendError(s, 403, "header missing"); return; }
                Dictionary<string, object> input;
                try { input = Json.Obj(Encoding.UTF8.GetString(req.Body)); }
                catch { SendError(s, 400, "invalid JSON"); return; }
                SendJson(s, 200, Remote.Command(input));
                return;
            }
            SendError(s, 404, "not found");
        }

        static void Proxy(Request req, Stream s)
        {
            var parts = req.Path.Split('/'); // "", "f", id, name
            ProxyTarget t;
            if (parts.Length < 3 || !proxied.TryGetValue(parts[2], out t)) { SendError(s, 404, "unknown file"); return; }
            if (req.Method != "GET" && req.Method != "HEAD") { SendError(s, 405, "GET only"); return; }
            var up = t.Client.Make(req.Method, t.Path, 15000);
            up.ReadWriteTimeout = 120000;
            up.KeepAlive = false;
            var range = req.Header("Range");
            if (range.StartsWith("bytes=")) SetRange(up, range);
            HttpWebResponse resp;
            try { resp = (HttpWebResponse)up.GetResponse(); }
            catch (WebException e)
            {
                resp = e.Response as HttpWebResponse;
                if (resp == null) { SendError(s, 502, e.Message); return; }
            }
            using (resp)
            {
                var code = (int)resp.StatusCode;
                var sb = new StringBuilder();
                sb.Append("HTTP/1.1 ").Append(code).Append(' ').Append(Reason(code)).Append("\r\n");
                foreach (var h in new[] { "Content-Type", "Content-Range", "Last-Modified", "ETag" })
                    if (!string.IsNullOrEmpty(resp.Headers[h])) sb.Append(h).Append(": ").Append(resp.Headers[h]).Append("\r\n");
                if (resp.ContentLength >= 0) sb.Append("Content-Length: ").Append(resp.ContentLength).Append("\r\n");
                sb.Append("Accept-Ranges: bytes\r\nConnection: close\r\n\r\n");
                var h2 = Encoding.ASCII.GetBytes(sb.ToString());
                s.Write(h2, 0, h2.Length);
                if (req.Method == "HEAD") return;
                try { using (var body = resp.GetResponseStream()) body.CopyTo(s, 256 * 1024); }
                catch { up.Abort(); throw; } // MPC-HC hung up (a seek): stop the download instead of finishing it
            }
        }

        // "bytes=100-" / "bytes=100-199" (one range; that's what players ask for)
        static void SetRange(HttpWebRequest up, string header)
        {
            var spec = header.Substring(6).Split(',')[0].Trim();
            var dash = spec.IndexOf('-');
            if (dash < 0) return;
            long from, to;
            var a = spec.Substring(0, dash); var b = spec.Substring(dash + 1);
            if (a == "") { if (long.TryParse(b, out to)) up.AddRange(-to); return; }
            if (!long.TryParse(a, out from)) return;
            if (b != "" && long.TryParse(b, out to)) up.AddRange(from, to); else up.AddRange(from);
        }
    }
}
