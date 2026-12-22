// Settings live in %APPDATA%\MediaSuiteHelper\settings.json. The password is encrypted for this Windows user (DPAPI).
using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace MediaSuiteHelper
{
    static class Portable
    {
        public static string AppDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
        static bool? on;

        // the helper's own folder holds MPC-HC (and can be written to)
        public static bool On
        {
            get
            {
                if (!on.HasValue)
                {
                    var ok = MpcBeside(AppDir) != null;
                    if (ok)
                        try { var t = Path.Combine(AppDir, ".media-suite-write-test"); File.WriteAllText(t, ""); File.Delete(t); }
                        catch { ok = false; Log.Write("portable: MPC-HC's folder can't be written to; settings stay in AppData"); }
                    on = ok;
                }
                return on.Value;
            }
        }

        public static string MpcBeside(string dir)
        {
            if (string.IsNullOrEmpty(dir)) return null;
            foreach (var name in new[] { "mpc-hc64.exe", "mpc-hc.exe" })
            {
                var f = Path.Combine(dir, name);
                if (File.Exists(f)) return f;
            }
            return null;
        }
    }

    class Settings
    {
        public string Server = "";          // the address the helper's own login is for (learned from a page's link and the login)
        public string Found = "";           // where the helper last found the server by itself
        public string User = "";
        public string PasswordBlob = "";    // DPAPI, CurrentUser
        public string MpcPath = "";         // empty: find MPC-HC by itself
        public int RemotePort = 13580;
        public int SitePort;                // the server through this PC (the library); 0: the remote's port + 1
        public int LibraryPort { get { return SitePort > 0 ? SitePort : RemotePort + 1; } }
        public List<string> ApprovedServers = new List<string>();

        static readonly object gate = new object();
        public static string FolderOverride; // tests

        public static string Folder
        {
            get
            {
                var f = FolderOverride ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "MediaSuiteHelper");
                Directory.CreateDirectory(f);
                return f;
            }
        }
        // portable (the helper sits in MPC-HC's folder): the settings live next to it, so the folder can move between PCs
        static string FilePath
        {
            get
            {
                if (FolderOverride == null && Portable.On) return Path.Combine(Portable.AppDir, "MediaSuiteHelper.settings.json");
                return Path.Combine(Folder, "settings.json");
            }
        }

        public static Settings Load()
        {
            var s = new Settings();
            try
            {
                if (!File.Exists(FilePath)) return s;
                var d = Json.Obj(File.ReadAllText(FilePath, Encoding.UTF8));
                s.Server = Address(Json.Str(d, "server"));
                s.Found = Json.Str(d, "found");
                s.User = Json.Str(d, "user");
                s.PasswordBlob = Json.Str(d, "password");
                s.MpcPath = Json.Str(d, "mpcPath");
                var port = Json.Int(d, "remotePort");
                if (port.HasValue && port.Value > 0 && port.Value < 65536) s.RemotePort = port.Value;
                var site = Json.Int(d, "sitePort");
                if (site.HasValue && site.Value > 0 && site.Value < 65536) s.SitePort = site.Value;
                foreach (var o in Json.List(d, "approvedServers")) if (o is string) s.ApprovedServers.Add((string)o);
            }
            catch (Exception e) { Log.Write("settings: " + e.Message); }
            return s;
        }

        public void Save()
        {
            lock (gate)
            {
                var d = new Dictionary<string, object>();
                d["server"] = Server; d["found"] = Found; d["user"] = User; d["password"] = PasswordBlob;
                d["mpcPath"] = MpcPath; d["remotePort"] = RemotePort; d["sitePort"] = SitePort;
                d["approvedServers"] = ApprovedServers.ToArray();
                var tmp = FilePath + ".tmp";
                File.WriteAllText(tmp, Json.Write(d), Encoding.UTF8);
                if (File.Exists(FilePath)) File.Replace(tmp, FilePath, null); else File.Move(tmp, FilePath);
            }
        }

        public string Password
        {
            get
            {
                if (string.IsNullOrEmpty(PasswordBlob)) return "";
                try { return Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(PasswordBlob), null, DataProtectionScope.CurrentUser)); }
                catch { return ""; }
            }
            set
            {
                PasswordBlob = string.IsNullOrEmpty(value) ? "" :
                    Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(value), null, DataProtectionScope.CurrentUser));
            }
        }

        public bool IsApproved(string origin)
        {
            foreach (var a in ApprovedServers) if (string.Equals(a, origin, StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        // what people type in Settings: "myserver", "myserver:8080", "192.168.1.10", "http://myserver/" → "http://myserver…"
        public static string Address(string typed)
        {
            var t = (typed ?? "").Trim().TrimEnd('/');
            if (t == "") return "";
            if (!t.Contains("://")) t = "http://" + t;
            return OriginOf(t) ?? t;
        }

        // "http://myserver:80/x" -> "http://myserver"
        public static string OriginOf(string url)
        {
            Uri u;
            if (!Uri.TryCreate(url, UriKind.Absolute, out u) || (u.Scheme != "http" && u.Scheme != "https")) return null;
            return u.GetLeftPart(UriPartial.Authority).ToLowerInvariant();
        }
    }
}
