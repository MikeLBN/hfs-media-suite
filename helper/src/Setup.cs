// Checks what the helper relies on in MPC-HC, the way MPC-HC itself reads it: its settings come from the ini next
// to the exe when there is one, otherwise from the registry (HKCU\Software\MPC-HC\MPC-HC\Settings). Only reads.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace MediaSuiteHelper
{
    class SetupIssue
    {
        public string Problem, Fix;
        public override string ToString() { return Problem + " " + Fix; }
    }

    class SetupReport
    {
        public string Exe;           // MPC-HC, or null
        public string SettingsFrom;  // the ini file, or "the registry"
        public int Port = 13579;
        public bool WebOn;
        public string YtDlp;         // what MPC-HC will run for web links, or null
        public List<SetupIssue> Issues = new List<SetupIssue>();
        public bool Ok { get { return Issues.Count == 0; } }
        public string Key { get { return string.Join("|", Issues.Select(i => i.Problem)); } }

        public string Summary()
        {
            if (Exe == null) return "MPC-HC wasn't found on this PC.";
            var lines = new List<string> { "MPC-HC: " + Exe, "Its settings: " + SettingsFrom,
                "Web interface: " + (WebOn ? "on, port " + Port : "off"), "yt-dlp for web links: " + (YtDlp ?? "not found") };
            return string.Join("\n", lines);
        }
    }

    static class MpcSetup
    {
        // tests swap these
        public static Func<string, bool> FileExists = File.Exists;
        public static Func<IEnumerable<string>> PathDirs = SearchPath;
        public static Func<Dictionary<string, string>> Registry = ReadRegistry;

        // configured: the helper's MPC-HC setting (may be empty)
        public static SetupReport Check(string configured) { return CheckExe(Mpc.FindExe(configured)); }

        public static SetupReport CheckExe(string exe)
        {
            var r = new SetupReport { Exe = exe };
            if (exe == null)
            {
                r.Issues.Add(new SetupIssue { Problem = "MPC-HC wasn't found on this PC.", Fix = "Install MPC-HC (github.com/clsid2/mpc-hc/releases), or pick mpc-hc64.exe in the helper's Settings." });
                return r;
            }
            var dir = Path.GetDirectoryName(exe);
            string from;
            var s = ReadSettings(exe, out from);
            r.SettingsFrom = from;

            // the web interface: the remote, continue watching and the next episode all go through it
            r.WebOn = Flag(s, "EnableWebServer", false);
            int port;
            if (s.ContainsKey("WebServerPort") && int.TryParse(s["WebServerPort"], out port) && port > 0 && port < 65536) r.Port = port;
            if (!r.WebOn)
                r.Issues.Add(new SetupIssue { Problem = "MPC-HC's web interface is off, so the remote, continue watching and the next episode can't work.", Fix = "In MPC-HC: View → Options → Player → Web Interface, tick \"Listen on port\" (" + r.Port + ") and press OK." });

            // yt-dlp for web links (the "open a link" pill), found exactly where MPC-HC looks for it
            if (!Flag(s, "UseYDL", true))
                r.Issues.Add(new SetupIssue { Problem = "MPC-HC has web links turned off (UseYDL), so the \"open a link\" pill can't play YouTube and similar links.", Fix = "In MPC-HC: View → Options → Advanced, set UseYDL to true and press OK." });
            string configured;
            s.TryGetValue("YDLExePath", out configured);
            configured = (configured ?? "").Trim().Trim('"');
            if (configured != "")
            {
                var path = Environment.ExpandEnvironmentVariables(configured);
                r.YtDlp = Find(path, dir);
                if (r.YtDlp == null)
                    r.Issues.Add(new SetupIssue { Problem = "MPC-HC is set to run " + configured + " for web links, and it isn't there.", Fix = "In MPC-HC: View → Options → Advanced, correct YDLExePath (or clear it and put yt-dlp.exe in " + dir + ")." });
            }
            else
            {
                // MPC-HC runs yt-dlp.exe (or youtube-dl.exe) from its own folder, else whatever Windows finds on the PATH
                if (FileExists(Path.Combine(dir, "yt-dlp.exe"))) r.YtDlp = Path.Combine(dir, "yt-dlp.exe");
                else if (FileExists(Path.Combine(dir, "youtube-dl.exe"))) r.YtDlp = Path.Combine(dir, "youtube-dl.exe");
                else r.YtDlp = Find("yt-dlp.exe", dir);
                if (r.YtDlp == null)
                    r.Issues.Add(new SetupIssue { Problem = "yt-dlp wasn't found, so MPC-HC can't play YouTube and similar links from the \"open a link\" pill.", Fix = "Put yt-dlp.exe (github.com/yt-dlp/yt-dlp/releases) in " + dir + ", or run \"winget install yt-dlp.yt-dlp\" and restart MPC-HC." });
            }
            if (r.YtDlp != null && Path.GetFileName(r.YtDlp).ToLowerInvariant().Contains("youtube-dl"))
                r.Issues.Add(new SetupIssue { Problem = "MPC-HC uses youtube-dl for web links, which most sites no longer work with.", Fix = "Put yt-dlp.exe (github.com/yt-dlp/yt-dlp/releases) in " + dir + (configured != "" ? " and point YDLExePath in View → Options → Advanced to it." : ".") });
            return r;
        }

        // a full path as it is; a bare name the way Windows finds a program: MPC-HC's folder, then the PATH
        static string Find(string name, string mpcDir)
        {
            if (Path.IsPathRooted(name)) return FileExists(name) ? name : null;
            if (name.Contains("\\") || name.Contains("/")) { var p = Path.Combine(mpcDir, name); return FileExists(p) ? p : null; }
            var candidates = new List<string> { name };
            if (!Path.HasExtension(name)) candidates.Add(name + ".exe");
            foreach (var d in new[] { mpcDir }.Concat(PathDirs()))
                foreach (var c in candidates)
                {
                    string p;
                    try { p = Path.Combine(d, c); } catch { continue; }
                    if (FileExists(p)) return p;
                }
            return null;
        }

        static bool Flag(Dictionary<string, string> s, string key, bool missing)
        {
            string v;
            if (!s.TryGetValue(key, out v)) return missing;
            int n;
            return int.TryParse(v.Trim(), out n) ? n != 0 : missing;
        }

        // MPC-HC keeps its settings in <exe name>.ini next to the exe when that file exists ("portable"), otherwise in the registry
        public static Dictionary<string, string> ReadSettings(string exe, out string from)
        {
            var dir = Path.GetDirectoryName(exe);
            foreach (var ini in new[] { Path.Combine(dir, Path.GetFileNameWithoutExtension(exe) + ".ini"), Path.Combine(dir, "mpc-hc64.ini"), Path.Combine(dir, "mpc-hc.ini") }.Distinct(StringComparer.OrdinalIgnoreCase))
            {
                try
                {
                    if (!File.Exists(ini)) continue;
                    from = ini;
                    return IniSettings(File.ReadAllText(ini));
                }
                catch { }
            }
            from = "the registry";
            return Registry();
        }

        public static Dictionary<string, string> IniSettings(string text)
        {
            var d = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            bool inSettings = false;
            foreach (var raw in text.Split('\n'))
            {
                var line = raw.Trim().TrimStart('﻿');
                if (line.StartsWith("[")) { inSettings = line.Equals("[Settings]", StringComparison.OrdinalIgnoreCase); continue; }
                if (!inSettings) continue;
                var m = Regex.Match(line, @"^([^=;]+?)\s*=\s*(.*)$");
                if (m.Success) d[m.Groups[1].Value] = m.Groups[2].Value;
            }
            return d;
        }

        static Dictionary<string, string> ReadRegistry()
        {
            var d = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            try
            {
                using (var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\MPC-HC\MPC-HC\Settings"))
                    if (k != null)
                        foreach (var name in k.GetValueNames())
                        {
                            var v = k.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
                            if (v is int || v is string || v is long) d[name] = Convert.ToString(v, System.Globalization.CultureInfo.InvariantCulture);
                        }
            }
            catch { }
            return d;
        }

        // the PATH a newly started MPC-HC would get: this process's, plus the saved user and machine ones (winget adds to those)
        static IEnumerable<string> SearchPath()
        {
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var dirs = new List<string>();
            foreach (var t in new[] { EnvironmentVariableTarget.Process, EnvironmentVariableTarget.User, EnvironmentVariableTarget.Machine })
            {
                string p = null;
                try { p = Environment.GetEnvironmentVariable("PATH", t); } catch { }
                foreach (var part in (p ?? "").Split(';'))
                {
                    var x = Environment.ExpandEnvironmentVariables(part.Trim().Trim('"'));
                    if (x != "" && seen.Add(x)) dirs.Add(x);
                }
            }
            var sys = Environment.GetFolderPath(Environment.SpecialFolder.System);
            if (sys != "" && seen.Add(sys)) dirs.Add(sys);
            return dirs;
        }
    }
}
