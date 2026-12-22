// Finds the HFS server when the helper needs it without a link in hand (the library on other devices, the remote):
// the address in Settings, the one that worked last time, and the servers whose pages sent links here are tried,
// and the first whose media plugin answers is used. What worked is remembered.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace MediaSuiteHelper
{
    class ServerFinder
    {
        public static readonly string[] Usual = new string[0];
        public Func<IEnumerable<string>> Known = () => new string[0];   // remembered, learned and approved addresses
        public Action<string> Remember = _ => { };
        public Func<string, bool> Probe = IsMediaServer;                   // tests swap this
        public int RetryAfterMs = 10000;

        static ServerFinder() { ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12; }
        readonly object gate = new object();
        string found;
        DateTime lastMiss = DateTime.MinValue;

        public string Current { get { return found; } }

        // the address now, looking it up when needed (callers wait at most a few seconds)
        public string Find()
        {
            var f = found;
            if (f != null) return f;
            lock (gate)
            {
                if (found != null) return found;
                if ((DateTime.UtcNow - lastMiss).TotalMilliseconds < RetryAfterMs) return null;
                var hit = Search();
                if (hit == null) { lastMiss = DateTime.UtcNow; return null; }
                found = hit;
                Log.Write("server found at " + hit);
                try { Remember(hit); } catch { }
                return hit;
            }
        }

        // the server stopped answering there: look again next time
        public void Forget(string origin)
        {
            lock (gate) { if (found == origin) { found = null; lastMiss = DateTime.MinValue; } }
        }

        public List<string> Candidates()
        {
            var list = new List<string>();
            Action<string> add = a => { var o = Settings.OriginOf(a ?? ""); if (o != null && !list.Contains(o)) list.Add(o); };
            var known = (Known() ?? new string[0]).ToList();
            if (known.Count > 0) add(known[0]);            // the one that worked last time
            foreach (var u in Usual) add(u);
            foreach (var k in known) add(k);
            return list;
        }

        // all at once; the first that answers, in the order above
        string Search()
        {
            var list = Candidates();
            var tasks = list.Select(o => Task.Run(() => { try { return Probe(o); } catch { return false; } })).ToArray();
            try { Task.WaitAll(tasks, 4000); } catch { }
            for (int i = 0; i < list.Count; i++) if (tasks[i].IsCompleted && !tasks[i].IsFaulted && tasks[i].Result) return list[i];
            return null;
        }

        // the server's media plugin answers this one, signed in or not
        public static bool IsMediaServer(string origin)
        {
            var r = (HttpWebRequest)WebRequest.Create(origin + "/~/media-suite/whoami");
            r.Method = "GET"; r.Timeout = 3000; r.ReadWriteTimeout = 3000; r.AllowAutoRedirect = false; r.Proxy = null;
            r.UserAgent = "media-suite-pc/" + Program.Version; r.Accept = "application/json";
            HttpWebResponse resp;
            try { resp = (HttpWebResponse)r.GetResponse(); }
            catch (WebException e) { resp = e.Response as HttpWebResponse; if (resp == null) return false; }
            using (resp)
            {
                var code = (int)resp.StatusCode;
                if (code != 200 && code != 401 && code != 403) return false;
                string text;
                using (var rd = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) text = rd.ReadToEnd();
                return text.Contains("HFS login required") || text.Contains("\"user\"");
            }
        }
    }
}
