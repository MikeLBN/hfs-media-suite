// Media Suite helper — small shared pieces: JSON, the log, natural sort, base64url, LAN addresses.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace MediaSuiteHelper
{
    static class Json
    {
        static JavaScriptSerializer Make() { var j = new JavaScriptSerializer(); j.MaxJsonLength = 64 * 1024 * 1024; j.RecursionLimit = 64; return j; }

        public static object Parse(string s) { return Make().DeserializeObject(s); }
        public static Dictionary<string, object> Obj(string s) { return Parse(s) as Dictionary<string, object> ?? new Dictionary<string, object>(); }
        public static string Write(object o) { return Make().Serialize(o); }

        public static Dictionary<string, object> O(object o) { return o as Dictionary<string, object>; }
        public static object Get(Dictionary<string, object> d, string k) { object v; return d != null && d.TryGetValue(k, out v) ? v : null; }
        public static string Str(Dictionary<string, object> d, string k)
        {
            var v = Get(d, k);
            if (v == null) return "";
            if (v is string) return (string)v;
            if (v is IFormattable) return ((IFormattable)v).ToString(null, CultureInfo.InvariantCulture);
            return v.ToString();
        }
        public static double Num(Dictionary<string, object> d, string k, double fallback)
        {
            var v = Get(d, k);
            if (v == null) return fallback;
            try
            {
                if (v is string) { double x; return double.TryParse((string)v, NumberStyles.Float, CultureInfo.InvariantCulture, out x) ? x : fallback; }
                return Convert.ToDouble(v, CultureInfo.InvariantCulture);
            }
            catch { return fallback; }
        }
        public static int? Int(Dictionary<string, object> d, string k)
        {
            var v = Get(d, k);
            if (v == null) return null;
            double x = Num(d, k, double.NaN);
            if (double.IsNaN(x)) return null;
            return (int)x;
        }
        public static bool Bool(Dictionary<string, object> d, string k)
        {
            var v = Get(d, k);
            if (v is bool) return (bool)v;
            return v != null && (v.ToString() == "1" || v.ToString().ToLowerInvariant() == "true");
        }
        public static IList List(Dictionary<string, object> d, string k) { return Get(d, k) as IList ?? new object[0]; }
    }

    static class Log
    {
        static readonly object gate = new object();
        public static string Folder
        {
            get { var f = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MediaSuiteHelper"); Directory.CreateDirectory(f); return f; }
        }
        public static void Write(string line)
        {
            try
            {
                lock (gate)
                {
                    var file = Path.Combine(Folder, "helper.log");
                    if (File.Exists(file) && new FileInfo(file).Length > 512 * 1024)
                    {
                        var old = file + ".old"; if (File.Exists(old)) File.Delete(old); File.Move(file, old);
                    }
                    File.AppendAllText(file, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + line + Environment.NewLine, Encoding.UTF8);
                }
            }
            catch { }
        }
    }

    static class Text
    {
        static readonly Regex Chunks = new Regex(@"\d+|\D+");
        // "Episode 2" before "Episode 10", like the plugin's numeric collator
        public static int Natural(string a, string b)
        {
            var ra = Chunks.Matches((a ?? "").ToLowerInvariant());
            var rb = Chunks.Matches((b ?? "").ToLowerInvariant());
            for (int i = 0; i < Math.Min(ra.Count, rb.Count); i++)
            {
                string x = ra[i].Value, y = rb[i].Value;
                int c;
                if (char.IsDigit(x[0]) && char.IsDigit(y[0]))
                {
                    string tx = x.TrimStart('0'), ty = y.TrimStart('0');
                    c = tx.Length != ty.Length ? tx.Length.CompareTo(ty.Length) : string.CompareOrdinal(tx, ty);
                }
                else c = string.CompareOrdinal(x, y);
                if (c != 0) return c;
            }
            return ra.Count - rb.Count;
        }

        public static string FromBase64Url(string s)
        {
            s = (s ?? "").Replace('-', '+').Replace('_', '/').Trim();
            while (s.Length % 4 != 0) s += "=";
            return Encoding.UTF8.GetString(Convert.FromBase64String(s));
        }
        public static string ToBase64Url(string s)
        {
            return Convert.ToBase64String(Encoding.UTF8.GetBytes(s)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        }

        public static string Clock(double seconds)
        {
            if (double.IsNaN(seconds) || seconds < 0) seconds = 0;
            var t = (long)Math.Round(seconds);
            long h = t / 3600, m = t / 60 % 60, s = t % 60;
            return h > 0 ? string.Format("{0}:{1:00}:{2:00}", h, m, s) : string.Format("{0}:{1:00}", m, s);
        }

        // "%2F" and friends back to characters; HFS paths in the library are URL paths
        public static string Unescape(string s)
        {
            try { return Uri.UnescapeDataString(s ?? ""); } catch { return s ?? ""; }
        }
    }

    static class Net
    {
        // the phone may reach the remote only from the home network (and Tailscale's 100.64/10)
        public static bool IsLocalClient(IPAddress a)
        {
            if (a == null) return false;
            if (a.IsIPv4MappedToIPv6) a = a.MapToIPv4();
            if (IPAddress.IsLoopback(a)) return true;
            if (a.AddressFamily == AddressFamily.InterNetwork)
            {
                var b = a.GetAddressBytes();
                if (b[0] == 10) return true;
                if (b[0] == 172 && b[1] >= 16 && b[1] <= 31) return true;
                if (b[0] == 192 && b[1] == 168) return true;
                if (b[0] == 169 && b[1] == 254) return true;
                if (b[0] == 100 && b[1] >= 64 && b[1] <= 127) return true;
                return false;
            }
            if (a.AddressFamily == AddressFamily.InterNetworkV6)
            {
                if (a.IsIPv6LinkLocal || a.IsIPv6SiteLocal) return true;
                var b = a.GetAddressBytes();
                return (b[0] & 0xFE) == 0xFC; // fc00::/7
            }
            return false;
        }

        // this computer's home-network addresses, for the "remote on your phone" line
        public static List<string> LanAddresses()
        {
            var list = new List<string>();
            try
            {
                foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (ni.OperationalStatus != OperationalStatus.Up || ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                    var props = ni.GetIPProperties();
                    bool hasGateway = props.GatewayAddresses.Count > 0;
                    foreach (var ua in props.UnicastAddresses)
                    {
                        var a = ua.Address;
                        if (a.AddressFamily != AddressFamily.InterNetwork || IPAddress.IsLoopback(a)) continue;
                        if (!IsLocalClient(a) || a.GetAddressBytes()[0] == 169) continue;
                        var s = a.ToString();
                        if (hasGateway) list.Insert(0, s); else list.Add(s);
                    }
                }
            }
            catch { }
            return list;
        }
    }
}
