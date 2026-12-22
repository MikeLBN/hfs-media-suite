// Tests for the Media Suite helper, run by GitHub Actions on Windows: a fake the server and a fake MPC-HC on this machine.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

namespace MediaSuiteHelper.Tests
{
    static class TestMain
    {
        static int failed, passed;

        static void Check(bool ok, string what)
        {
            if (ok) { passed++; Console.WriteLine("  ok   " + what); }
            else { failed++; Console.WriteLine("  FAIL " + what); }
        }
        static void Equal<T>(T want, T got, string what)
        {
            Check(EqualityComparer<T>.Default.Equals(want, got), what + (EqualityComparer<T>.Default.Equals(want, got) ? "" : "  (wanted " + want + ", got " + got + ")"));
        }

        static int Main()
        {
            Settings.FolderOverride = Path.Combine(Path.GetTempPath(), "media-suite-tests-" + Guid.NewGuid().ToString("N"));
            Run("links", Links_);
            Run("updating the helper", Updater_);
            Run("QR codes", Qr_);
            Run("next episode order", NextEpisode_);
            Run("natural sort and clock", Natural_);
            Run("MPC-HC pages and settings", MpcParsing_);
            Run("share paths and home network", Paths_);
            Run("settings and password", Settings_);
            Run("streaming through the helper", Proxy_);
            Run("remote page access", RemoteAccess_);
            Run("the server through this PC", Site_);
            Run("remote commands", RemoteCommands_);
            Run("watching, continue watching and the next episode", EndToEnd_);
            Run("MPC-HC setup check", Setup_);
            Run("track lists from Matroska and MP4", Containers_);
            Run("subtitle files, languages and MPC-HC's track names", TrackNames_);
            Run("remote track lists and switching on older MPC-HC", TrackSwitching_);
            Console.WriteLine();
            Console.WriteLine(passed + " passed, " + failed + " failed");
            return failed == 0 ? 0 : 1;
        }

        static void Run(string name, Action test)
        {
            Console.WriteLine(name);
            try { test(); }
            catch (Exception e) { failed++; Console.WriteLine("  FAIL threw " + e); }
        }

        // ---------- pure pieces ----------
        static string LinkFor(object item) { return "hfsmedia://play/?d=" + Text.ToBase64Url(Json.Write(item)); }

        static void Links_()
        {
            var item = new Dictionary<string, object>
            {
                { "file", "/Series/Dark/Season%201/Dark%20S01E01.mkv" }, { "url", "http://myserver/Series/Dark/Season%201/Dark%20S01E01.mkv" },
                { "title", "Dark — Ünïcödé" }, { "subtitle", "S01E01 · Secrets" }, { "start", 125.5 }, { "progress", "http://myserver/~/media-suite/progress" },
            };
            var p = Links.Parse(LinkFor(item));
            Equal("/Series/Dark/Season%201/Dark%20S01E01.mkv", p.File, "file");
            Equal("Dark — Ünïcödé", p.Title, "unicode title survives base64url");
            Equal(125.5, p.Start, "start");
            Equal("http://myserver/~/media-suite/progress", p.Progress, "progress address kept");
            Equal("Dark — Ünïcödé · S01E01 · Secrets", p.Label, "label");

            item["progress"] = "http://evil.example/steal";
            Equal("", Links.Parse(LinkFor(item)).Progress, "progress on another server is dropped");
            item["url"] = "http://myserver/somewhere/else.mkv";
            Equal("http://myserver/Series/Dark/Season%201/Dark%20S01E01.mkv", Links.Parse(LinkFor(item)).Url, "url always matches the file");
            item["start"] = -5;
            Equal(0.0, Links.Parse(LinkFor(item)).Start, "negative start becomes 0");

            Check(Throws(() => Links.Parse("http://myserver/x")), "not a media link");
            Check(Throws(() => Links.Parse("hfsmedia://delete/?d=x")), "only play");
            Check(Throws(() => Links.Parse("hfsmedia://play/?d=!!!")), "damaged data");
            Check(Throws(() => Links.Parse(LinkFor(new Dictionary<string, object> { { "file", "/a.mkv" }, { "url", "file:///c:/a.mkv" } }))), "no http address");
            Check(Throws(() => Links.Parse(LinkFor(new Dictionary<string, object> { { "file", "a.mkv" }, { "url", "http://myserver/a.mkv" } }))), "relative file");

            // the "open a link" pill on "this pc"
            Func<object, string> openLink = o => "hfsmedia://open/?d=" + Text.ToBase64Url(Json.Write(o));
            Equal("open", Links.Action(openLink(new Dictionary<string, object>())), "open links are told apart");
            Equal("play", Links.Action(LinkFor(item)), "play links are told apart");
            string origin, url;
            Links.ParseOpen(openLink(new Dictionary<string, object> { { "server", "http://myserver" }, { "url", "https://youtu.be/abc?t=5" } }), out origin, out url);
            Equal("http://myserver", origin, "open: the server that asked");
            Equal("https://youtu.be/abc?t=5", url, "open: the web link");
            foreach (var bad in new[] { "file:///c:/windows/system32/calc.exe", "/dub c:\\x", "https://a.b/x\" /add", "https://user:pw@a.b/", "https://localhost/x", "javascript:alert(1)", "https://a.b/x y" })
                Check(Throws(() => Links.ParseOpen(openLink(new Dictionary<string, object> { { "server", "http://myserver" }, { "url", bad } }), out origin, out url)), "open refuses " + bad);
            Check(Throws(() => Links.ParseOpen(openLink(new Dictionary<string, object> { { "url", "https://youtu.be/abc" } }), out origin, out url)), "open needs the server");
            Links.ParseOpen(openLink(new Dictionary<string, object> { { "server", "http://myserver" }, { "url", "http://myserver/Movies/Alien%20(1979).mkv" } }), out origin, out url);
            Equal("http://myserver/Movies/Alien%20(1979).mkv", url, "open: a link to the server itself, plain name and all");
            var own = Links.FileItem(origin, url);
            Check(own != null && own.File == "/Movies/Alien%20(1979).mkv" && own.Url == "http://myserver/Movies/Alien%20(1979).mkv" && own.Title == "Alien (1979)", "the server's own file plays with the helper's login");
            Check(Links.FileItem("http://myserver", "https://youtu.be/abc") == null, "other sites stay web links");
            Check(Links.FileItem("http://myserver", "http://myserver/~/media-suite/catalog") == null && Links.FileItem("http://myserver", "http://myserver/Movies/") == null, "only files, not the server's own pages or folders");
            Check(Throws(() => Links.ParseOpen(openLink(new Dictionary<string, object> { { "server", "http://myserver" }, { "url", "http://other/x.mkv" } }), out origin, out url)), "a plain name works only for the server itself");
            Func<object, string> musicLink = o => "hfsmedia://music/?d=" + Text.ToBase64Url(Json.Write(o));
            Equal("music", Links.Action(musicLink(new Dictionary<string, object>())), "music links are told apart");
            bool add;
            var songs = Links.ParseMusic(musicLink(new Dictionary<string, object> { { "server", "http://myserver" }, { "append", true }, { "files", new List<object> {
                new Dictionary<string, object> { { "file", "/music/A/01%20One.flac" }, { "title", "One" } },
                new Dictionary<string, object> { { "file", "/music/A/02%20Two.flac" } },
                new Dictionary<string, object> { { "file", "https://evil.example/x.mp3" } },
                new Dictionary<string, object> { { "file", "/~/media-suite/catalog" } },
                new Dictionary<string, object> { { "file", "/music/a\" /add c:\\x" } } } } }), out origin, out add);
            Check(origin == "http://myserver" && add && songs.Count == 2, "music: the server's own files only");
            Check(songs.Count == 2 && songs[0].Url == "http://myserver/music/A/01%20One.flac" && songs[0].Title == "One" && songs[1].Title == "02 Two", "with their titles (or the file name)");
            Check(Throws(() => Links.ParseMusic(musicLink(new Dictionary<string, object> { { "server", "http://myserver" }, { "files", new List<object>() } }), out origin, out add)), "music needs songs");
            Func<object, string> updateLink = o => "hfsmedia://update/?d=" + Text.ToBase64Url(Json.Write(o));
            Equal("update", Links.Action(updateLink(new Dictionary<string, object>())), "update links are told apart");
            Equal("http://myserver", Links.ParseUpdate(updateLink(new Dictionary<string, object> { { "server", "http://myserver/media/" } })), "update: from the server that asked");
            Check(Throws(() => Links.ParseUpdate(updateLink(new Dictionary<string, object>()))), "update needs a server");
        }

        static void Qr_()
        {
            var keep = Qr.ForceMask;
            try
            {
                Qr.ForceMask = 2; // compared with the python qrcode library's matrix for the same text, level M, mask 2
                var m = Qr.Encode("http://192.168.1.14:13581/media/");
                Equal(29, m.GetLength(0), "a library address fits a version 3 code");
                Func<int, string> row = y => { var sb = new System.Text.StringBuilder(); for (int x = 0; x < 29; x++) sb.Append(m[y, x] ? '1' : '0'); return sb.ToString(); };
                int dark = 0; for (int y = 0; y < 29; y++) for (int x = 0; x < 29; x++) if (m[y, x]) dark++;
                Check(dark == 405 && row(8) == "10111110000110001110101111100" && row(20) == "10001110011010100100111110111", "the same modules as the reference");
                Qr.ForceMask = -1;
                Equal(53, Qr.Encode("http://[fe80::1234:5678:9abc:def0]:13581/media/" + new string('x', 120)).GetLength(0), "a long address takes a bigger code (version 9, as the reference)");
                Check(Throws(() => Qr.Encode(new string('x', 300))), "too long for a QR code here");
            }
            finally { Qr.ForceMask = keep; }
        }

        static void Updater_()
        {
            var dir = Path.Combine(Path.GetTempPath(), "media-suite-update-test-" + Guid.NewGuid().ToString("N").Substring(0, 6));
            Directory.CreateDirectory(dir);
            try
            {
                var exe = Path.Combine(dir, "MediaSuiteHelper.exe"); File.WriteAllText(exe, "old");
                var fresh = Path.Combine(dir, "new.exe"); File.WriteAllText(fresh, "new");
                File.WriteAllText(exe + ".old", "older still");
                Updater.Swap(fresh, exe);
                Check(File.ReadAllText(exe) == "new" && File.ReadAllText(exe + ".old") == "old", "the new helper takes the old one's place, the old one steps aside");
                Updater.AfterUpdate(new[] { "--updated", "999999" }, exe);
                Check(!File.Exists(exe + ".old"), "the new one clears the old copy");
                Check(Updater.JustUpdated(new[] { "--updated", "12" }) && !Updater.JustUpdated(new string[0]), "a restart after an update is told apart");
                Check(Throws(() => Updater.Check(fresh)), "a file that isn't a program isn't taken");
                Check(Throws(() => Updater.Check(typeof(TestMain).Assembly.Location)), "another program isn't taken either");
                Check(Throws(() => Updater.Swap(Path.Combine(dir, "missing.exe"), exe)) && File.ReadAllText(exe) == "new", "a failed swap leaves the helper as it was");
            }
            finally { try { Directory.Delete(dir, true); } catch { } }
        }

        static bool Throws(Action a) { try { a(); return false; } catch { return true; } }

        static CatalogEntry Ep(string file, int? season, int? episode, string series = "series:dark", string kind = "series")
        {
            return new CatalogEntry { File = file, Name = file, Dir = "/", Kind = kind, Label = "Dark", SeriesId = series, Season = season, Episode = episode };
        }

        static void NextEpisode_()
        {
            var all = new List<CatalogEntry>
            {
                Ep("/Series/Dark/S02/e1.mkv", 2, 1),
                Ep("/Series/Dark/S01/e10.mkv", 1, 10),
                Ep("/Series/Dark/S01/e9.mkv", 1, 9),
                Ep("/Series/Dark/S01/e10%20(1080p).mkv", 1, 10),
                Ep("/Series/Other/S01/e1.mkv", 1, 1, "series:other"),
                Ep("/Movies/Film.mkv", null, null, "", "movie"),
                Ep("/Series/Dark/Extras/making-of.mkv", 1, null),
            };
            string why;
            var ten = Library.Next(all, "/Series/Dark/S01/e9.mkv", out why);
            Check(ten.Season == 1 && ten.Episode == 10 && ten.File == "/Series/Dark/S01/e10%20(1080p).mkv", "9 -> 10 (the copy that sorts first by name, as the plugin does)");
            Equal("/Series/Dark/S02/e1.mkv", Library.Next(all, "/Series/Dark/S01/e10.mkv", out why).File, "10 -> next season, skipping the other copy of 10");
            Equal("/Series/Dark/S02/e1.mkv", Library.Next(all, "/Series/Dark/S01/e10 (1080p).mkv", out why).File, "an escaped path is the same file");
            Check(Library.Next(all, "/Series/Dark/S02/e1.mkv", out why) == null && why.StartsWith("the last"), "last episode: nothing next");
            Check(Library.Next(all, "/Movies/Film.mkv", out why) == null && why == "not a series episode", "a film: nothing next");
            Check(Library.Next(all, "/Nope.mkv", out why) == null, "unknown file: nothing next");
            Equal("/Series/Dark/S01/e9.mkv", Library.Previous(all, "/Series/Dark/S01/e10.mkv", out why).File, "previous of 10 is 9");
            Check(Library.Previous(all, "/Series/Dark/S01/e9.mkv", out why) == null, "nothing before the first");
            Equal("S01E09", Library.Code(all[2]), "episode code");

            var cat = Json.Obj("{\"items\":[{\"file\":\"/a.mkv\",\"kind\":\"series\",\"seriesId\":\"series:a\",\"season\":1,\"episode\":2,\"label\":\"A\"},{\"file\":\"/b.mkv\",\"kind\":\"movie\",\"seriesId\":null,\"season\":null,\"episode\":null}]}");
            var es = Library.Entries(cat);
            Check(es.Count == 2 && es[0].Episode == 2 && es[1].Episode == null && es[1].SeriesId == "", "catalog entries");
        }

        static void Natural_()
        {
            Check(Text.Natural("Episode 2", "Episode 10") < 0, "2 before 10");
            Check(Text.Natural("e010", "e9") > 0, "leading zeros");
            Check(Text.Natural("abc", "abc") == 0, "same");
            Equal("1:02:03", Text.Clock(3723), "clock with hours");
            Equal("4:05", Text.Clock(245), "clock");
        }

        const string Variables = "<html><body>\n<p id=\"file\">Dark S01E01.mkv</p>\n<p id=\"filepath\">\\\\myserver\\Series\\Dark\\Dark S01E01.mkv</p>\n<p id=\"state\">2</p>\n<p id=\"statestring\">Playing</p>\n<p id=\"position\">61500</p>\n<p id=\"duration\">3000000</p>\n<p id=\"volumelevel\">75</p>\n<p id=\"muted\">0</p>\n<p id=\"playbackrate\">1.25</p>\n</body></html>";

        static void MpcParsing_()
        {
            var st = new MpcStatus();
            Mpc.ParseVariables(Variables, st);
            Check(st.Reachable, "reachable");
            Equal(@"\\myserver\Series\Dark\Dark S01E01.mkv", st.FilePath, "file path");
            Equal(2, st.State, "state");
            Equal(61.5, st.Position, "position in seconds");
            Equal(3000.0, st.Duration, "duration");
            Equal(75, st.Volume, "volume");
            Equal(1.25, st.Rate, "rate");
            Mpc.ParseStatusJson("{\"state\":2,\"audio\":{\"tracks\":[{\"id\":2200,\"name\":\"English 5.1\"},{\"id\":2201,\"name\":\"German\"}],\"active\":1},\"subtitle\":{\"tracks\":[{\"id\":2300,\"name\":\"English\"},{\"id\":7,\"name\":\"bogus\"}],\"active\":-1}}", st);
            Check(st.Audio.Count == 2 && st.Audio[1].Name == "German" && st.ActiveAudio == 2201 && st.Subtitles.Count == 1 && st.ActiveSubtitle == -1, "tracks from status.json");
            Equal((int?)13600, Mpc.IniPort("[Settings]\r\nWebServerPort=13600\r\n"), "port from the ini");
            Equal((int?)null, Mpc.IniPort("[Other]\nWebServerPort=1\n"), "port only from [Settings]");
            Equal("\"\\\\s\\a b.mkv\" /start 90500 /sub \"C:\\t\\a b.srt\"", Mpc.Arguments(@"\\s\a b.mkv", 90.5, new[] { @"C:\t\a b.srt" }), "command line");
            Equal("\"x.mkv\"", Mpc.Arguments("x.mkv", 0.5, null), "no /start under a second");
        }

        static void Paths_()
        {
            Equal(@"\\myserver\Series\Dark\Season 1\Dark S01E01.mkv", Library.UncPath("myserver", "/Series/Dark/Season%201/Dark%20S01E01.mkv"), "share path");
            Check(Library.UncPath("myserver", "/Series/%2E%2E/secret.txt") == null, "no ..");
            Check(Library.UncPath("myserver", "/a.mkv") == null, "needs a share and a file");
            Check(Library.UncPath("", "/Series/a.mkv") == null, "no host, no share");
            Check(Library.UncPath("myserver", "/Series/a%5Cb.mkv") == null, "no backslash inside a name");
            Equal(@"\\myserver\Media\Series\Dark\Dark S01E01.mkv", Library.UncFromShare("myserver", "Media", @"Series\Dark\Dark S01E01.mkv"), "share path from the server");
            Equal(@"\\192.168.1.5\D\Movies\a.mkv", Library.UncFromShare("192.168.1.5", "D", "Movies/a.mkv"), "an address works too");
            Check(Library.UncFromShare("myserver", "Media", @"..\secret.txt") == null, "no .. from the server either");
            Check(Library.UncFromShare("myserver", @"Me\dia", "a.mkv") == null, "a share name is one name");
            Check(Library.UncFromShare("", "Media", "a.mkv") == null && Library.UncFromShare("myserver", "Media", "") == null, "all three parts needed");
            Check(Net.IsLocalClient(IPAddress.Parse("192.168.1.20")), "192.168 is home");
            Check(Net.IsLocalClient(IPAddress.Parse("10.0.0.5")), "10/8 is home");
            Check(Net.IsLocalClient(IPAddress.Parse("100.100.1.1")), "Tailscale is home");
            Check(Net.IsLocalClient(IPAddress.Parse("::ffff:192.168.0.2")), "mapped IPv4");
            Check(Net.IsLocalClient(IPAddress.Parse("fe80::1")), "link-local IPv6");
            Check(!Net.IsLocalClient(IPAddress.Parse("8.8.8.8")), "internet isn't home");
            Check(!Net.IsLocalClient(IPAddress.Parse("172.32.0.1")), "172.32 isn't private");
            Check(!Net.IsLocalClient(IPAddress.Parse("2001:db8::1")), "public IPv6 isn't home");
        }

        static void Settings_()
        {
            var s = new Settings { Server = "http://myserver", User = "alice" };
            s.Password = "pä55 word";
            s.ApprovedServers.Add("http://myserver");
            s.Save();
            var t = Settings.Load();
            Equal("pä55 word", t.Password, "password round trip (DPAPI)");
            Check(!File.ReadAllText(Path.Combine(Settings.Folder, "settings.json")).Contains("55 word"), "password isn't stored in plain text");
            Check(t.IsApproved("HTTP://MYSERVER"), "approved server");
            Check(t.RemotePort == 13580 && t.LibraryPort == 13581, "the library is on the remote's port + 1 until it's set");
            t.RemotePort = 14000; Equal(14001, t.LibraryPort, "and follows a changed remote port");
            t.SitePort = 18080; t.Save();
            var u = Settings.Load();
            Check(u.RemotePort == 14000 && u.LibraryPort == 18080, "a library port of its own is kept");
            u.RemotePort = 13580; u.SitePort = 0; u.Save();
            int rp, sp;
            Check(SettingsValues.PortProblem("13580", "13581", out rp, out sp) == null && rp == 13580 && sp == 13581, "two good ports");
            Check(SettingsValues.PortProblem("13580", "13580", out rp, out sp) != null, "the same port twice is refused");
            Check(SettingsValues.PortProblem("80", "13581", out rp, out sp) != null && SettingsValues.PortProblem("13580", "x", out rp, out sp) != null && SettingsValues.PortProblem("13580", "70000", out rp, out sp) != null, "ports out of range or not numbers are refused");
            Check(Updater.JustRestarted(new[] { "--restarted", "5" }) && !Updater.JustUpdated(new[] { "--restarted", "5" }), "a restart for new ports isn't called an update");
            Equal("http://myserver:8080", Settings.OriginOf("http://Myserver:8080/x/y?z"), "origin");
            Equal((string)null, Settings.OriginOf("hfsmedia://play"), "origin is http only");
            var dir = Path.Combine(Path.GetTempPath(), "media-suite-portable-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            var keep = Portable.AppDir;
            try
            {
                Check(Portable.MpcBeside(dir) == null, "no MPC-HC beside the helper: not portable");
                File.WriteAllText(Path.Combine(dir, "mpc-hc64.exe"), "");
                Portable.AppDir = dir;
                Equal(Path.Combine(dir, "mpc-hc64.exe"), Mpc.FindExe(""), "portable: the MPC-HC in the helper's folder comes first");
                File.WriteAllText(Path.Combine(dir, "mpc-hc64.ini"), "[Settings]\r\nWebServerPort=13590\r\n");
                Equal(13590, Mpc.FindPort(Mpc.FindExe("")), "and its own ini says the web port");
            }
            finally { Portable.AppDir = keep; try { Directory.Delete(dir, true); } catch { } }
        }



        static void Setup_()
        {
            var dir = Path.Combine(Path.GetTempPath(), "media-suite-setup-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            var exe = Path.Combine(dir, "mpc-hc64.exe"); File.WriteAllText(exe, "");
            var onPath = Path.Combine(dir, "path"); Directory.CreateDirectory(onPath);
            var reg = new Dictionary<string, string>();
            MpcSetup.Registry = () => reg;
            MpcSetup.PathDirs = () => new[] { onPath };
            try
            {
                Equal(1, MpcSetup.CheckExe(null).Issues.Count, "no MPC-HC: one thing to fix");

                // registry, nothing set: web interface off (MPC-HC's default), no yt-dlp
                var r = MpcSetup.CheckExe(exe);
                Equal("the registry", r.SettingsFrom, "settings from the registry without an ini");
                Check(!r.WebOn && r.Issues.Any(i => i.Problem.Contains("web interface is off")), "web interface off by default");
                Check(r.Issues.Any(i => i.Problem.Contains("yt-dlp wasn't found") && i.Fix.Contains(dir)), "missing yt-dlp, fix names MPC-HC's folder");

                reg["EnableWebServer"] = "1"; reg["WebServerPort"] = "13600";
                File.WriteAllText(Path.Combine(onPath, "yt-dlp.exe"), "");
                r = MpcSetup.CheckExe(exe);
                Check(r.Ok, "all good: web interface on, yt-dlp on the PATH (" + string.Join("; ", r.Issues) + ")");
                Equal(13600, r.Port, "port from the registry");
                Equal(Path.Combine(onPath, "yt-dlp.exe"), r.YtDlp, "yt-dlp found on the PATH");

                File.WriteAllText(Path.Combine(dir, "yt-dlp.exe"), "");
                Equal(Path.Combine(dir, "yt-dlp.exe"), MpcSetup.CheckExe(exe).YtDlp, "MPC-HC's own folder comes first");

                reg["UseYDL"] = "0";
                Check(MpcSetup.CheckExe(exe).Issues.Any(i => i.Problem.Contains("UseYDL")), "web links turned off in MPC-HC");
                reg["UseYDL"] = "1";
                reg["YDLExePath"] = Path.Combine(dir, "tools", "yt-dlp.exe");
                Check(MpcSetup.CheckExe(exe).Issues.Any(i => i.Fix.Contains("YDLExePath")), "a YDLExePath that isn't there");
                reg["YDLExePath"] = "youtube-dl";
                File.WriteAllText(Path.Combine(onPath, "youtube-dl.exe"), "");
                Check(MpcSetup.CheckExe(exe).Issues.Any(i => i.Problem.Contains("youtube-dl")), "youtube-dl is flagged as outdated");

                // an ini next to the exe wins over the registry, as in MPC-HC
                File.WriteAllText(Path.Combine(dir, "mpc-hc64.ini"), "﻿[Settings]\r\nEnableWebServer=0\r\nWebServerPort=13579\r\nUseYDL=1\r\n[Other]\r\nEnableWebServer=1\r\n");
                r = MpcSetup.CheckExe(exe);
                Equal(Path.Combine(dir, "mpc-hc64.ini"), r.SettingsFrom, "settings from the ini");
                Check(!r.WebOn && r.Issues.Count == 1, "the ini's own values count (" + string.Join("; ", r.Issues) + ")");
            }
            finally
            {
                MpcSetup.Registry = () => new Dictionary<string, string>();
                try { Directory.Delete(dir, true); } catch { }
            }
        }

        // ---------- tracks ----------
        static byte[] Ebml(uint id, params byte[][] parts)
        {
            var body = parts.SelectMany(x => x).ToArray();
            var idb = new List<byte>();
            for (int sh = 24; sh >= 0; sh -= 8) { var v = (byte)(id >> sh); if (idb.Count > 0 || v != 0) idb.Add(v); }
            var size = new byte[8]; size[0] = 0x01;
            long n = body.Length; for (int i = 7; i >= 1; i--) { size[i] = (byte)n; n >>= 8; }
            return idb.Concat(size).Concat(body).ToArray();
        }
        static byte[] U(long v) { return new[] { (byte)v }; }
        static byte[] S(string v) { return Encoding.UTF8.GetBytes(v); }

        static byte[] Mkv(bool tracksAfterCluster)
        {
            var tracks = Ebml(0x1654AE6B,
                Ebml(0xAE, Ebml(0xD7, U(1)), Ebml(0x83, U(1)), Ebml(0x86, S("V_MPEGH/ISO/HEVC"))),
                Ebml(0xAE, Ebml(0xD7, U(2)), Ebml(0x83, U(2)), Ebml(0x86, S("A_AC3")), Ebml(0x22B59C, S("eng")), Ebml(0xE1, Ebml(0x9F, U(6)))),
                Ebml(0xAE, Ebml(0xD7, U(3)), Ebml(0x83, U(2)), Ebml(0x88, U(0)), Ebml(0x86, S("A_AAC")), Ebml(0x22B59C, S("fra")), Ebml(0x536E, S("Dubbing")), Ebml(0xE1, Ebml(0x9F, U(2)))),
                Ebml(0xAE, Ebml(0xD7, U(4)), Ebml(0x83, U(0x11)), Ebml(0x86, S("S_TEXT/UTF8")), Ebml(0x22B59C, S("fra")), Ebml(0x22B59D, S("fr-FR"))),
                Ebml(0xAE, Ebml(0xD7, U(5)), Ebml(0x83, U(0x11)), Ebml(0x86, S("S_HDMV/PGS")), Ebml(0x55AA, U(1))));
            var info = Ebml(0x1549A966, Ebml(0x2AD7B1, U(1)));
            var cluster = Ebml(0x1F43B675, new byte[300]);
            var header = Ebml(0x1A45DFA3, Ebml(0x4282, S("matroska")));
            byte[] segBody;
            if (!tracksAfterCluster) segBody = info.Concat(tracks).Concat(cluster).ToArray();
            else
            {
                // the seek head points past the first cluster to the tracks
                Func<long, byte[]> seekHead = at => Ebml(0x114D9B74, Ebml(0x4DBB, Ebml(0x53AB, new byte[] { 0x16, 0x54, 0xAE, 0x6B }), Ebml(0x53AC, BitConverter.GetBytes(at).Reverse().ToArray())));
                var sh = seekHead(0);
                segBody = sh.Concat(info).Concat(cluster).Concat(tracks).ToArray();
                var at2 = sh.Length + info.Length + cluster.Length;
                segBody = seekHead(at2).Concat(info).Concat(cluster).Concat(tracks).ToArray();
            }
            var unknown = new byte[] { 0x18, 0x53, 0x80, 0x67, 0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF };
            return header.Concat(unknown).Concat(segBody).ToArray();
        }

        static byte[] Box(string type, params byte[][] parts)
        {
            var body = parts.SelectMany(x => x).ToArray();
            var n = body.Length + 8;
            return new[] { (byte)(n >> 24), (byte)(n >> 16), (byte)(n >> 8), (byte)n }.Concat(Encoding.ASCII.GetBytes(type)).Concat(body).ToArray();
        }
        static byte[] Mp4Trak(string handler, string lang, string fourcc, int channels)
        {
            int packed = ((lang[0] - 0x60) << 10) | ((lang[1] - 0x60) << 5) | (lang[2] - 0x60);
            var mdhd = Box("mdhd", new byte[20], new[] { (byte)(packed >> 8), (byte)packed, (byte)0, (byte)0 });
            var hdlr = Box("hdlr", new byte[8], Encoding.ASCII.GetBytes(handler), new byte[13]);
            var entry = Box(fourcc, new byte[16], new[] { (byte)(channels >> 8), (byte)channels }, new byte[10]);
            var stsd = Box("stsd", new byte[] { 0, 0, 0, 0, 0, 0, 0, 1 }, entry);
            return Box("trak", Box("tkhd", new byte[84]), Box("mdia", mdhd, hdlr, Box("minf", Box("stbl", stsd))));
        }

        static List<MediaTrack> ReadBytes(byte[] b)
        {
            var f = Path.Combine(Path.GetTempPath(), "media-suite-track-" + Guid.NewGuid().ToString("N"));
            File.WriteAllBytes(f, b);
            try { using (var r = new FileRandomRead(f)) return TrackReader.Read(r); } finally { File.Delete(f); }
        }

        static void Containers_()
        {
            foreach (var after in new[] { false, true })
            {
                var t = ReadBytes(Mkv(after));
                var what = after ? " (tracks found through the seek head)" : "";
                Check(t != null && t.Count == 4, "mkv: 2 audio + 2 subtitles, video left out" + what);
                if (t == null || t.Count != 4) continue;
                Equal("English · AC3 5.1", t[0].Label(0), "mkv: default language and channels" + what);
                Check(t[0].Default && !t[1].Default, "mkv: default flag" + what);
                Equal("Dubbing · French AAC 2.0", t[1].Label(1), "mkv: named track" + what);
                Equal("French · SRT", t[2].Label(2), "mkv: IETF language wins" + what);
                Check(t[3].Forced && t[3].Codec == "PGS" && t[3].LangName == "English", "mkv: forced PGS, English by default" + what);
            }
            var mp4 = Box("ftyp", Encoding.ASCII.GetBytes("isom"), new byte[4]).Concat(Box("mdat", new byte[500]))
                .Concat(Box("moov", Box("mvhd", new byte[100]), Mp4Trak("vide", "und", "avc1", 0), Mp4Trak("soun", "fra", "mp4a", 2), Mp4Trak("soun", "eng", "ac-3", 6), Mp4Trak("sbtl", "eng", "tx3g", 0))).ToArray();
            var m = ReadBytes(mp4);
            Check(m != null && m.Count == 3, "mp4: moov after the data, 2 audio + 1 subtitle");
            if (m != null && m.Count == 3)
            {
                Equal("French · AAC 2.0", m[0].Label(0), "mp4: language, codec, channels");
                Equal("English · AC3 5.1", m[1].Label(1), "mp4: second audio");
                Check(m[2].Kind == "subtitle" && m[2].LangName == "English", "mp4: subtitle");
            }
            Check(ReadBytes(Encoding.ASCII.GetBytes("RIFF....AVI LIST")) == null, "avi: not read, no guesses");
        }

        static void TrackNames_()
        {
            var a = TrackReader.FromSubtitleFile("Dark S01E01.mkv", "Dark S01E01.en.forced.srt");
            Check(a != null && a.LangName == "English" && a.Forced && a.External, "en.forced.srt");
            Equal("French · SRT file", TrackReader.FromSubtitleFile("Dark S01E01.mkv", "Dark S01E01.fra.srt").Label(0), "fra.srt");
            Check(TrackReader.FromSubtitleFile("Dark S01E01.mkv", "Other.srt") == null, "another video's subtitles");
            Check(TrackReader.FromSubtitleFile("Dark S01E01.mkv", "Dark S01E01.nfo") == null, "not a subtitle");
            Equal("German", Languages.Name("ger"), "ger");
            Equal("French", Languages.Name("fr"), "fr");
            Equal("English", Languages.Name("en-US"), "en-US");
            Equal("", Languages.Name("und"), "und");
            var t = ReadBytes(Mkv(false));
            var audio = t.Where(x => x.Kind == "audio").ToList();
            Equal(1, TrackMatch.Best(audio, "Dubbing [fra] (aac 2.0)"), "MPC-HC's name -> the French track");
            Equal(0, TrackMatch.Best(audio, "English [eng] (ac3, 5.1)"), "MPC-HC's name -> the English track");
            Equal(-1, TrackMatch.Best(audio, "Audio 1"), "no clue: no guess");
        }

        static void TrackSwitching_()
        {
            var mpc = new FakeMpc(); mpc.Start();
            var file = Path.Combine(Path.GetTempPath(), "media-suite-switch-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(file);
            var video = Path.Combine(file, "Dark S01E01.mkv");
            File.WriteAllBytes(video, Mkv(false));
            File.WriteAllText(Path.Combine(file, "Dark S01E01.de.srt"), "1");
            try
            {
                var c = new Controller { Mpc = new Mpc(mpc.Port), Ui = new FakeUi(), StepDelayMs = 10, SettleMs = 60 };
                lock (mpc) { mpc.FilePath = video; mpc.State = 2; mpc.Pos = 10; mpc.Dur = 100; }
                c.Tick();
                Func<Dictionary<string, object>> status = () =>
                {
                    for (int i = 0; i < 50; i++) { var s1 = c.Status(); if ((string)s1["tracks"] != "loading") return s1; Thread.Sleep(100); }
                    return c.Status();
                };
                var st = status();
                Equal("file", (string)st["tracks"], "tracks read from the file");
                var audio = (object[])st["audio"]; var subs = (object[])st["subtitles"];
                Equal(2, audio.Length, "two audio tracks listed");
                Equal(4, subs.Length, "Off + 2 inside + the .de.srt file");
                Equal("a0", (string)st["activeAudio"], "the default audio is marked");
                Equal("s1", (string)st["activeSubtitle"], "the forced subtitle is marked");
                Equal("German · SRT file", (string)((Dictionary<string, object>)subs[3])["name"], "the subtitle file is listed after the ones inside");
                Func<string, bool> pick = id => { c.Tick(); return (bool)c.Command(Json.Obj("{\"track\":\"" + id + "\"}"))["ok"]; };

                Check(pick("a1"), "pick the French audio");
                lock (mpc) Equal(1, mpc.Commands.Count(x => x == "wm_command=952"), "one step to the second audio");
                Equal("a1", (string)status()["activeAudio"], "now marked");
                Check(pick("soff"), "subtitles off");
                lock (mpc) Check(mpc.Commands.Last() == "wm_command=956", "off with MPC-HC's toggle");
                Equal("soff", (string)status()["activeSubtitle"], "Off marked");
                lock (mpc) mpc.Commands.Clear();
                Check(pick("s0"), "turn the first subtitle on");
                lock (mpc) Check(mpc.Commands.SequenceEqual(new[] { "wm_command=956", "wm_command=954", "wm_command=954" }), "toggle on (back to the forced one), then step round to the first (" + string.Join(",", mpc.Commands) + ")");
                Equal("s0", (string)status()["activeSubtitle"], "first subtitle marked");
                Check(!pick("a9") && !pick("x1") && !pick("s-1"), "made-up tracks refused");

                // MPC-HC names the current audio, and it isn't the default one: follow it, and step until the asked one is on
                lock (mpc) { mpc.AudioNames = new List<string> { "English [eng] (ac3)", "Dubbing [fra] (aac)" }; mpc.AudioIndex = 1; mpc.Commands.Clear(); }
                c.Tick();
                Equal("a1", (string)status()["activeAudio"], "MPC-HC's own word on the current track");
                Check(pick("a0"), "pick English");
                lock (mpc) Check(mpc.AudioIndex == 0, "English is on in MPC-HC");

                // MPC-HC 2.8.1+ lists tracks itself: its ids are used as they are
                var sj = new MpcStatus();
                Mpc.ParseStatusJson("{\"audio\":{\"tracks\":[{\"id\":2200,\"name\":\"A\"},{\"id\":2201,\"name\":\"B\"}],\"active\":0},\"subtitle\":{\"tracks\":[],\"active\":-1}}", sj);
                Check(sj.ActiveAudio == 2200 && sj.Audio.Count == 2, "status.json parsed");
            }
            finally { mpc.Stop(); try { Directory.Delete(file, true); } catch { } }
        }

        // ---------- fakes ----------
        static int FreePort()
        {
            var l = new TcpListener(IPAddress.Loopback, 0); l.Start();
            var p = ((IPEndPoint)l.LocalEndpoint).Port; l.Stop(); return p;
        }

        class FakeHfs
        {
            public readonly int Port = FreePort();
            public string Origin { get { return "http://127.0.0.1:" + Port; } }
            public readonly byte[] Video = Enumerable.Range(0, 5000).Select(i => (byte)(i % 251)).ToArray();
            public readonly List<string> Posts = new List<string>();
            public readonly List<string> Players = new List<string>();
            public readonly Dictionary<string, string> Progress = new Dictionary<string, string>();
            public int Unauthorized;
            HttpListener l;

            public void Start()
            {
                l = new HttpListener();
                l.Prefixes.Add(Origin + "/");
                l.Start();
                new Thread(() => { while (l.IsListening) { try { var c = l.GetContext(); ThreadPool.QueueUserWorkItem(_ => Serve(c)); } catch { } } }) { IsBackground = true }.Start();
            }
            public void Stop() { try { l.Stop(); } catch { } }

            void Serve(HttpListenerContext c)
            {
                var req = c.Request; var resp = c.Response;
                try
                {
                    var auth = req.Headers["Authorization"] ?? "";
                    if (auth != "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes("alice:secret")))
                    {
                        lock (Posts) Unauthorized++;
                        resp.StatusCode = 401; resp.Close(); return;
                    }
                    var path = req.Url.AbsolutePath;
                    var query = req.QueryString;
                    if (path == "/~/media-suite/progress" && req.HttpMethod == "GET")
                    {
                        string v; lock (Posts) Progress.TryGetValue(query["file"] ?? "", out v);
                        Write(resp, v ?? "{}"); return;
                    }
                    if (path == "/~/media-suite/progress" && req.HttpMethod == "POST")
                    {
                        if (req.Headers["x-hfs-anti-csrf"] != "1") { resp.StatusCode = 403; resp.Close(); return; }
                        var body = new StreamReader(req.InputStream).ReadToEnd();
                        lock (Posts) Posts.Add(body);
                        Write(resp, "{\"ok\":true}"); return;
                    }
                    if (path == "/~/media-suite/catalog")
                    {
                        Write(resp, "{\"items\":[" +
                            "{\"file\":\"/Series/Dark/S01/Dark%20S01E01.mkv\",\"kind\":\"series\",\"seriesId\":\"series:dark\",\"season\":1,\"episode\":1,\"label\":\"Dark\"}," +
                            "{\"file\":\"/Series/Dark/S01/Dark%20S01E02.mkv\",\"kind\":\"series\",\"seriesId\":\"series:dark\",\"season\":1,\"episode\":2,\"label\":\"Dark\"}]}");
                        return;
                    }
                    if (path == "/~/media-suite/player" && req.HttpMethod == "POST")
                    {
                        string body; using (var r = new StreamReader(req.InputStream)) body = r.ReadToEnd();
                        lock (Posts) Players.Add(body);
                        Write(resp, "{\"ok\":true}"); return;
                    }
                    if (path == "/~/media-suite/episodes") { Write(resp, "{\"episodes\":[{\"season\":1,\"episode\":2,\"title\":\"Lies\"}]}"); return; }
                    if (path == "/~/api/get_file_list")
                    {
                        Write(resp, "{\"list\":[{\"n\":\"Dark S01E01.mkv\"},{\"n\":\"Dark S01E01.en.srt\"},{\"n\":\"Other.srt\"},{\"n\":\"Subs/\"}]}");
                        return;
                    }
                    if (path.EndsWith(".srt")) { Write(resp, "1\r\n00:00:01,000 --> 00:00:02,000\r\nHi\r\n"); return; }
                    if (path.EndsWith(".mkv"))
                    {
                        long from = 0, to = Video.Length - 1;
                        var range = req.Headers["Range"];
                        if (range != null && range.StartsWith("bytes="))
                        {
                            var parts = range.Substring(6).Split('-');
                            from = long.Parse(parts[0]);
                            if (parts[1] != "") to = long.Parse(parts[1]);
                            resp.StatusCode = 206;
                            resp.AddHeader("Content-Range", "bytes " + from + "-" + to + "/" + Video.Length);
                        }
                        resp.ContentType = "video/x-matroska";
                        resp.ContentLength64 = to - from + 1;
                        if (req.HttpMethod != "HEAD") resp.OutputStream.Write(Video, (int)from, (int)(to - from + 1));
                        resp.Close(); return;
                    }
                    resp.StatusCode = 404; resp.Close();
                }
                catch { try { resp.Abort(); } catch { } }
            }

            static void Write(HttpListenerResponse r, string text)
            {
                var b = Encoding.UTF8.GetBytes(text);
                r.ContentType = "application/json"; r.ContentLength64 = b.Length; r.OutputStream.Write(b, 0, b.Length); r.Close();
            }
        }

        class FakeMpc
        {
            public readonly int Port = FreePort();
            public string FilePath = ""; public int State = -1; public double Pos, Dur;
            public readonly List<string> Commands = new List<string>();
            public List<string> AudioNames; public int AudioIndex; // MPC-HC's names for the audio tracks, as variables.html reports them
            HttpListener l;

            public void Start()
            {
                l = new HttpListener();
                l.Prefixes.Add("http://127.0.0.1:" + Port + "/");
                l.Start();
                new Thread(() => { while (l.IsListening) { try { var c = l.GetContext(); Serve(c); } catch { } } }) { IsBackground = true }.Start();
            }
            public void Stop() { try { l.Stop(); } catch { } }

            void Serve(HttpListenerContext c)
            {
                string text;
                lock (this)
                {
                    if (c.Request.Url.AbsolutePath == "/variables.html")
                        text = "<p id=\"file\">" + WebUtility.HtmlEncode(FilePath == "" ? "" : FilePath.Substring(FilePath.LastIndexOfAny(new[] { '/', '\\' }) + 1)) + "</p>" +
                               "<p id=\"filepath\">" + WebUtility.HtmlEncode(FilePath) + "</p><p id=\"state\">" + State + "</p>" +
                               "<p id=\"position\">" + (long)(Pos * 1000) + "</p><p id=\"duration\">" + (long)(Dur * 1000) + "</p><p id=\"volumelevel\">50</p><p id=\"muted\">0</p><p id=\"playbackrate\">1</p>" +
                               (AudioNames != null ? "<p id=\"audiotrack\">" + WebUtility.HtmlEncode(AudioNames[AudioIndex]) + "</p>" : "");
                    else if (c.Request.Url.AbsolutePath == "/command.html")
                    {
                        var q = c.Request.Url.Query.TrimStart('?');
                        Commands.Add(q);
                        if (q == "wm_command=952" && AudioNames != null) AudioIndex = (AudioIndex + 1) % AudioNames.Count;
                        text = "OK";
                    }
                    else { c.Response.StatusCode = 404; c.Response.Close(); return; }
                }
                var b = Encoding.UTF8.GetBytes(text);
                c.Response.ContentLength64 = b.Length; c.Response.OutputStream.Write(b, 0, b.Length); c.Response.Close();
            }
        }

        class FakeUi : IUi
        {
            public readonly List<string> Notices = new List<string>();
            public string UpNext; public int UpNextSeconds; public int Hides;
            public void Notice(string title, string text, bool error) { lock (Notices) Notices.Add(title + ": " + text); }
            public void ShowUpNext(string label, int secondsLeft) { UpNext = label; UpNextSeconds = secondsLeft; }
            public void HideUpNext() { Hides++; }
        }

        static HttpWebResponse Fetch(string url, string method, string host, Dictionary<string, string> headers, string body, out string text)
        {
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = method; req.Proxy = null; req.Timeout = 10000;
            if (host != null) req.Host = host;
            if (headers != null) foreach (var kv in headers) { if (kv.Key == "Range") { var p = kv.Value.Substring(6).Split('-'); req.AddRange(long.Parse(p[0]), long.Parse(p[1])); } else req.Headers[kv.Key] = kv.Value; }
            if (body != null) { var b = Encoding.UTF8.GetBytes(body); req.ContentType = "application/json"; req.ContentLength = b.Length; using (var s = req.GetRequestStream()) s.Write(b, 0, b.Length); }
            HttpWebResponse resp;
            try { resp = (HttpWebResponse)req.GetResponse(); }
            catch (WebException e) { resp = (HttpWebResponse)e.Response; }
            using (var ms = new MemoryStream()) { resp.GetResponseStream().CopyTo(ms); text = Encoding.GetEncoding("ISO-8859-1").GetString(ms.ToArray()); }
            return resp;
        }

        static void Site_()
        {
            Check(Settings.Address("myserver") == "http://myserver" && Settings.Address(" myserver:8080/ ") == "http://myserver:8080"
                && Settings.Address("192.168.1.10") == "http://192.168.1.10" && Settings.Address("https://myserver.example/media/") == "https://myserver.example" && Settings.Address("") == "",
                "the server address in Settings works typed without http://");
            var remembered = new List<string>();
            var finder = new ServerFinder { Known = () => new[] { "", "https://s.example" }, Remember = o => remembered.Add(o), RetryAfterMs = 0,
                Probe = o => o == "https://s.example" };
            Check(finder.Candidates().Count == 1 && finder.Candidates().First() == "https://s.example", "the helper only tries servers it was given or has seen");
            Check(finder.Find() == "https://s.example" && remembered.Count == 1, "and remembers where it answered");
            finder.Probe = o => false; finder.Forget("https://s.example");
            Check(finder.Find() == null, "and says so when the server doesn't answer");
            Check(SiteProxy.FixCookie("hfs_http=abc; Path=/; Secure; HttpOnly; SameSite=None; Domain=myserver.example") == "hfs_http=abc; Path=/; HttpOnly; SameSite=Lax", "cookies lose Secure and the domain");
            var head = SiteProxy.RewriteResponseHead("HTTP/1.1 302 Found\r\nLocation: https://s.example/media/\r\nConnection: keep-alive\r\nStrict-Transport-Security: max-age=1\r\n\r\n", "http://10.0.0.5:13581", "https://s.example");
            Check(head.StartsWith("HTTP/1.1 302 Found\r\n") && head.Contains("Location: http://10.0.0.5:13581/media/\r\n") && !head.Contains("Strict") && head.EndsWith("Connection: close\r\n\r\n"), "redirects to the server point to this PC");
            Check(SiteProxy.SafeName("LIVING-ROOM <x>") == "LIVING-ROOMx", "the PC's name is plain");

            var upPort = FreePort();
            var up = "http://127.0.0.1:" + upPort;
            var l = new HttpListener(); l.Prefixes.Add(up + "/"); l.Start();
            new Thread(() =>
            {
                while (l.IsListening)
                {
                    HttpListenerContext c;
                    try { c = l.GetContext(); } catch { return; }
                    var q = c.Request; var r = c.Response;
                    var path = q.Url.AbsolutePath;
                    string body;
                    if (path == "/login") { r.StatusCode = 302; r.AddHeader("Location", up + "/media/"); body = ""; }
                    else if (path == "/~/media-suite/whoami")
                    {
                        var ok = (q.Headers["Cookie"] ?? "").Contains("hfs_http=abc") || q.Headers["Authorization"] == "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes("alice:pw"));
                        r.StatusCode = ok ? 200 : 403; body = ok ? "{\"user\":\"alice\"}" : "{\"error\":\"HFS login required\"}";
                    }
                    else
                    {
                        if (path == "/media/") r.AppendHeader("Set-Cookie", "hfs_http=abc; path=/; secure; httponly; samesite=none");
                        var posted = new StreamReader(q.InputStream).ReadToEnd();
                        body = Json.Write(new Dictionary<string, object> { { "host", q.Headers["Host"] ?? "" }, { "origin", q.Headers["Origin"] ?? "" },
                            { "pc", q.Headers["X-Media-Suite-PC"] ?? "" }, { "auth", q.Headers["Authorization"] ?? "" }, { "method", q.HttpMethod }, { "body", posted }, { "query", q.Url.Query } });
                    }
                    var b = Encoding.UTF8.GetBytes(body); r.ContentType = "application/json"; r.ContentLength64 = b.Length;
                    r.OutputStream.Write(b, 0, b.Length); r.Close();
                }
            }) { IsBackground = true }.Start();

            var played = new List<PlayItem>(); var cookies = new List<string>(); var opened = new List<string>();
            var music = new List<List<PlayItem>>();
            var hostLogin = false;
            var site = new SiteProxy(FreePort()) { RemotePort = 13580, Upstream = () => up, MachineName = "TESTPC",
                Music = (songs, add, ck) => { lock (music) music.Add(songs); },
                LoginFor = o => hostLogin && o == up ? new[] { "alice", "pw" } : null,
                Play = (it, ck) => { lock (played) { played.Add(it); cookies.Add(ck); } }, OpenWeb = u => { lock (opened) opened.Add(u); } };
            site.Start();
            try
            {
                var me = "http://127.0.0.1:" + site.Port;
                string text;
                var r = Fetch(me + "/media/?x=1", "GET", null, null, null, out text);
                Check((int)r.StatusCode == 200 && text.Contains("\"host\":\"127.0.0.1:" + upPort + "\"") && text.Contains("\"pc\":\"TESTPC\"") && text.Contains("?x=1"), "pages come from the server, which sees its own address and the PC's name");
                var cookie = r.Headers["Set-Cookie"] ?? "";
                Check(cookie.Contains("hfs_http=abc") && !cookie.ToLowerInvariant().Contains("secure") && cookie.Contains("SameSite=Lax"), "the login cookie works at this plain address");
                r = Fetch(me + "/login", "GET", null, null, null, out text);
                Check(r.ResponseUri.ToString() == me + "/media/", "the server's redirects stay on this PC's address");
                r = Fetch(me + "/echo", "POST", null, new Dictionary<string, string> { { "Origin", me } }, "{\"a\":1}", out text);
                Check(text.Contains("\"origin\":\"" + up + "\"") && text.Contains("\"method\":\"POST\"") && text.Contains("{\\\"a\\\":1}"), "posts reach the server with the server's own origin");
                r = Fetch(me + "/~/media-suite-pc/ping", "GET", null, null, null, out text);
                Check((int)r.StatusCode == 200 && text.Contains("\"name\":\"TESTPC\"") && text.Contains("\"remote\":\"http://127.0.0.1:13580/\""), "the page finds the helper and its remote");

                var item = "{\"file\":\"/Series/A%20B.mkv\",\"url\":\"" + me + "/Series/A%20B.mkv\",\"progress\":\"" + me + "/~/media-suite/progress\",\"title\":\"A\",\"start\":12}";
                var withCookie = new Dictionary<string, string> { { "x-hfs-anti-csrf", "1" }, { "Cookie", "hfs_http=abc" }, { "Origin", me } };
                r = Fetch(me + "/~/media-suite-pc/play", "POST", null, new Dictionary<string, string> { { "Cookie", "hfs_http=abc" } }, item, out text);
                Check((int)r.StatusCode == 403, "play needs the page's header");
                r = Fetch(me + "/~/media-suite-pc/play", "POST", null, new Dictionary<string, string> { { "x-hfs-anti-csrf", "1" } }, item, out text);
                Check((int)r.StatusCode == 403 && text.Contains("Sign in"), "and a HFS login");
                r = Fetch(me + "/~/media-suite-pc/play", "POST", null, new Dictionary<string, string> { { "x-hfs-anti-csrf", "1" }, { "Cookie", "hfs_http=abc" }, { "Origin", "http://evil.example" } }, item, out text);
                Check((int)r.StatusCode == 403, "other sites can't ask");
                r = Fetch(me + "/~/media-suite-pc/play", "POST", null, withCookie, item, out text);
                Check((int)r.StatusCode == 200 && played.Count == 1, "a signed-in page plays on this PC");
                if (played.Count == 1)
                {
                    Check(played[0].Url == up + "/Series/A%20B.mkv" && played[0].Progress == up + "/~/media-suite/progress" && played[0].Start == 12, "from the server itself, saving the position there");
                    Check(cookies[0] == "hfs_http=abc", "with the browser's login when the helper has none");
                }
                r = Fetch(me + "/~/media-suite-pc/play", "POST", null, withCookie, "{\"file\":\"//evil/x.mkv\"}", out text);
                Check((int)r.StatusCode == 400 && played.Count == 1, "only the server's own files");
                r = Fetch(me + "/~/media-suite-pc/open", "POST", null, withCookie, "{\"url\":\"https://youtu.be/abc\"}", out text);
                Check((int)r.StatusCode == 200 && opened.Count == 1 && opened[0] == "https://youtu.be/abc", "open a link plays here too");
                r = Fetch(me + "/~/media-suite-pc/open", "POST", null, withCookie, "{\"url\":\"file:///c:/x\"}", out text);
                Check((int)r.StatusCode == 400 && opened.Count == 1, "only web links");
                r = Fetch(me + "/media/", "GET", "myserver.evil.example", null, null, out text);
                Check((int)r.StatusCode == 403, "only by this PC's own address");
                r = Fetch(me + "/echo", "GET", null, null, null, out text);
                Check(text.Contains("\"auth\":\"\""), "no helper login: nothing added");
                hostLogin = true;
                r = Fetch(me + "/echo", "GET", null, null, null, out text);
                Check(text.Contains("\"auth\":\"Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes("alice:pw")) + "\""), "with the helper's login: the server sees it on every request");
                r = Fetch(me + "/~/media-suite-pc/ping", "GET", null, null, null, out text);
                Check(text.Contains("\"signedIn\":\"alice\""), "the page learns whose login this PC uses");
                r = Fetch(me + "/~/media-suite-pc/play", "POST", null, new Dictionary<string, string> { { "x-hfs-anti-csrf", "1" } }, item, out text);
                Check((int)r.StatusCode == 200 && played.Count == 2, "and plays without signing in in the browser");
                r = Fetch(me + "/~/media-suite-pc/open", "POST", null, new Dictionary<string, string> { { "x-hfs-anti-csrf", "1" } }, "{\"url\":\"" + me + "/Movies/A.mkv\"}", out text);
                Check((int)r.StatusCode == 200 && played.Count == 3 && played[2].Url == up + "/Movies/A.mkv" && opened.Count == 1, "a link to the server's own file plays with the login, not as a web link");
                r = Fetch(me + "/~/media-suite-pc/music", "POST", null, new Dictionary<string, string> { { "x-hfs-anti-csrf", "1" } }, "{\"files\":[{\"file\":\"/music/a.flac\",\"title\":\"A\"},{\"file\":\"c:/x.mp3\"}]}", out text);
                Check((int)r.StatusCode == 200 && music.Count == 1 && music[0].Count == 1 && music[0][0].Url == up + "/music/a.flac", "music from the page plays here, the server's files only");
            }
            finally { site.Stop(); l.Stop(); }
        }

        static void Proxy_()
        {
            var hfs = new FakeHfs(); hfs.Start();
            var http = new MiniServer(FreePort(), null); http.Start();
            try
            {
                var client = new HfsClient(hfs.Origin) { User = "alice", Password = "secret" };
                var url = http.AddProxy(client, "/Series/Dark/S01/Dark%20S01E01.mkv");
                Check(url.StartsWith("http://127.0.0.1:" + http.Port + "/f/") && url.EndsWith("/Dark%20S01E01.mkv"), "a local address for MPC-HC");
                string text;
                var r = Fetch(url, "GET", null, new Dictionary<string, string> { { "Range", "bytes=100-199" } }, null, out text);
                Equal(206, (int)r.StatusCode, "range answered with 206");
                Equal("bytes 100-199/5000", r.Headers["Content-Range"], "content range passed through");
                Check(Encoding.GetEncoding("ISO-8859-1").GetBytes(text).SequenceEqual(hfs.Video.Skip(100).Take(100)), "the right bytes");
                r = Fetch(url, "GET", null, null, null, out text);
                Equal(200, (int)r.StatusCode, "whole file");
                Equal(5000, text.Length, "whole length");
                r = Fetch(url.Replace("/f/", "/f/x"), "GET", null, null, null, out text);
                Equal(404, (int)r.StatusCode, "unknown id");
                Equal(5000L, client.Size("/Series/Dark/S01/Dark%20S01E01.mkv"), "size from HEAD");
                Check(Throws(() => new HfsClient(hfs.Origin).CheckLogin()), "no login: refused");
                try { new HfsClient(hfs.Origin).CheckLogin(); } catch (Exception e) { Check(e is AuthRequiredException, "no login: asks for one"); }
            }
            finally { http.Stop(); hfs.Stop(); }
        }

        class StubRemote : IRemote
        {
            public int Commands;
            public Dictionary<string, object> Status() { return new Dictionary<string, object> { { "reachable", true } }; }
            public Dictionary<string, object> Command(Dictionary<string, object> i) { Commands++; return new Dictionary<string, object> { { "ok", true } }; }
        }

        static void RemoteAccess_()
        {
            var stub = new StubRemote();
            var http = new MiniServer(FreePort(), stub); http.Start();
            try
            {
                var b = "http://127.0.0.1:" + http.Port;
                string text;
                var r = Fetch(b + "/", "GET", null, null, null, out text);
                Check((int)r.StatusCode == 200 && text.Contains("Media Suite remote"), "remote page");
                Check((r.Headers["Content-Security-Policy"] ?? "").Contains("frame-ancestors 'none'"), "page can't be framed");
                r = Fetch(b + "/favicon.ico", "GET", null, null, null, out text);
                Check((int)r.StatusCode == 200 && r.ContentType == "image/x-icon", "the helper's icon is built in and served to the remote's tab");
                Check(Theme.AppIcon(new System.Drawing.Size(32, 32)).Width == 32, "the icon has a 32 px image");
                r = Fetch(b + "/api/ping", "GET", null, new Dictionary<string, string> { { "Origin", "https://myserver.example" } }, null, out text);
                Check((int)r.StatusCode == 200 && text.Contains("\"helper\":\"media-suite\"") && r.Headers["Access-Control-Allow-Origin"] == "https://myserver.example", "the media page can see the helper runs");
                r = Fetch(b + "/api/ping", "OPTIONS", null, new Dictionary<string, string> { { "Origin", "https://myserver.example" }, { "Access-Control-Request-Private-Network", "true" } }, null, out text);
                Check((int)r.StatusCode == 204 && r.Headers["Access-Control-Allow-Private-Network"] == "true", "and the browser's preflight is answered");
                r = Fetch(b + "/api/status", "GET", null, new Dictionary<string, string> { { "Origin", "https://myserver.example" } }, null, out text);
                Check(string.IsNullOrEmpty(r.Headers["Access-Control-Allow-Origin"]), "other pages still can't read the remote's status");
                r = Fetch(b + "/api/status", "GET", null, null, null, out text);
                Check((int)r.StatusCode == 200 && text.Contains("\"reachable\":true"), "status");
                r = Fetch(b + "/api/status", "GET", "evil.example", null, null, out text);
                Equal(403, (int)r.StatusCode, "a web site's name (DNS rebinding) is refused");
                r = Fetch(b + "/api/status", "GET", Environment.MachineName, null, null, out text);
                Equal(200, (int)r.StatusCode, "this PC's own name works");
                r = Fetch(b + "/api/cmd", "POST", null, null, "{\"command\":\"play\"}", out text);
                Equal(403, (int)r.StatusCode, "command without the remote's header refused");
                r = Fetch(b + "/api/cmd", "POST", null, new Dictionary<string, string> { { "x-media-suite", "1" } }, "{\"command\":\"play\"}", out text);
                Check((int)r.StatusCode == 200 && stub.Commands == 1, "command with the header");
                r = Fetch(b + "/api/cmd", "GET", null, null, null, out text);
                Equal(405, (int)r.StatusCode, "commands are POST only");
            }
            finally { http.Stop(); }
        }

        static void RemoteCommands_()
        {
            var mpc = new FakeMpc(); mpc.Start();
            try
            {
                var c = new Controller { Mpc = new Mpc(mpc.Port), Ui = new FakeUi() };
                lock (mpc) { mpc.FilePath = @"C:\Videos\home.mp4"; mpc.State = 2; mpc.Pos = 30; mpc.Dur = 600; }
                c.Tick();
                var st = c.Status();
                Check((bool)st["reachable"] && (string)st["title"] == "home" && !(bool)st["library"] && (string)st["via"] == "", "status of something not from the server");
                Func<string, Dictionary<string, object>> cmd = j => c.Command(Json.Obj(j));
                Check((bool)cmd("{\"command\":\"playpause\"}")["ok"], "play/pause");
                Check(!(bool)cmd("{\"track\":5}")["ok"], "a made-up track is refused");
                Check(!(bool)cmd("{\"track\":\"m2301\"}")["ok"], "an MPC-HC id that MPC-HC didn't list is refused");
                Check((bool)cmd("{\"rate\":1.5}")["ok"], "speed");
                Check(!(bool)cmd("{\"rate\":3}")["ok"], "unsupported speed");
                Check((bool)cmd("{\"skip\":30}")["ok"], "skip");
                Check((bool)cmd("{\"volume\":40}")["ok"], "volume");
                Check((bool)cmd("{\"command\":\"next\"}")["ok"], "next file for a local video");
                Check(!(bool)cmd("{\"command\":\"format c:\"}")["ok"], "unknown command");
                string[] got; lock (mpc) got = mpc.Commands.ToArray();
                Check(got.SequenceEqual(new[] { "wm_command=889", "wm_command=5008", "wm_command=-1&percent=10", "wm_command=-2&volume=40", "wm_command=920" }),
                    "MPC-HC got: " + string.Join(" | ", got));
            }
            finally { mpc.Stop(); }
        }

        static void EndToEnd_()
        {
            var hfs = new FakeHfs(); hfs.Start();
            var mpc = new FakeMpc(); mpc.Start();
            var http = new MiniServer(FreePort(), null); http.Start();
            try
            {
                var ui = new FakeUi();
                var launches = new List<Tuple<string, double, IList<string>>>();
                var m = new Mpc(mpc.Port);
                m.Launcher = (target, start, subs) =>
                {
                    launches.Add(Tuple.Create(target, start, subs));
                    lock (mpc) { mpc.FilePath = target; mpc.State = 2; mpc.Pos = 0; mpc.Dur = 1200; }
                };
                var c = new Controller { Mpc = m, Ui = ui, Http = http, SaveEverySeconds = 0 };
                var client0 = new HfsClient(hfs.Origin);
                Equal("127.0.0.1", c.ShareHost(client0), "shares are looked for on the server the link came from");
                c.ShareHost = cl => ""; // no share in CI: stream through the helper
                http.Remote = c;
                c.OpenWeb("https://youtu.be/abc");
                Equal("https://youtu.be/abc", launches.Last().Item1, "a web link goes to MPC-HC as it is");
                Check(c.Current == null, "and isn't watched as a server file");
                launches.Clear();
                var client = new HfsClient(hfs.Origin) { User = "alice", Password = "secret" };
                var lists = new List<Tuple<string, bool>>();
                m.ListLauncher = (pl, add) => lists.Add(Tuple.Create(pl, add));
                var songs = Links.Songs(new List<object> { new Dictionary<string, object> { { "file", "/Series/Dark/S01/Dark%20S01E01.mkv" }, { "title", "Song one" } } }, hfs.Origin);
                Equal(1, c.PlayMusic(songs, client, false), "music: the songs go to MPC-HC");
                var m3u = lists.Count == 1 ? File.ReadAllText(lists[0].Item1) : "";
                Check(lists.Count == 1 && !lists[0].Item2 && m3u.Contains("#EXTINF:-1,Song one") && m3u.Contains("http://127.0.0.1:" + http.Port + "/f/"), "as a playlist of the helper's own signed-in addresses");
                c.PlayMusic(songs, client, true);
                Check(lists.Count == 2 && lists[1].Item2, "add to queue appends");
                hfs.Progress["/Series/Dark/S01/Dark%20S01E02.mkv"] = "{\"pos\":42,\"dur\":1200}";

                var item = new PlayItem { File = "/Series/Dark/S01/Dark%20S01E01.mkv", Url = hfs.Origin + "/Series/Dark/S01/Dark%20S01E01.mkv", Title = "Dark", Subtitle = "S01E01 · Secrets", Progress = hfs.Origin + "/~/media-suite/progress", Start = 300 };
                c.Play(item, client);
                Equal(1, launches.Count, "MPC-HC opened once");
                Check(launches[0].Item1.StartsWith("http://127.0.0.1:" + http.Port + "/f/"), "streamed through the helper");
                Equal(300.0, launches[0].Item2, "resumes where you stopped");
                Check(launches[0].Item3.Count == 1 && launches[0].Item3[0].EndsWith("Dark S01E01.en.srt") && File.Exists(launches[0].Item3[0]), "the matching subtitle came along");

                // MPC-HC ignored /start: still at 0 a few seconds in -> one seek to 5:00
                c.Current.OpenedAt = DateTime.UtcNow.AddSeconds(-5);
                lock (mpc) mpc.Pos = 0;
                c.Tick();
                lock (mpc) Check(mpc.Commands.Count(x => x.StartsWith("wm_command=-1&percent=25")) == 1, "seeked to the resume point once (" + string.Join(",", mpc.Commands) + ")");
                lock (mpc) mpc.Pos = 301;
                c.Tick();

                // playing along: continue watching gets saved
                c.Current.OpenedAt = DateTime.UtcNow.AddSeconds(-60);
                lock (mpc) mpc.Pos = 600;
                c.Tick();
                lock (hfs.Posts) Check(hfs.Posts.Any(p => p.Contains("\"pos\":600") && p.Contains("Dark%20S01E01")), "position saved for continue watching");
                for (int i = 0; i < 40; i++) { lock (hfs.Posts) if (hfs.Players.Count > 0) break; Thread.Sleep(50); }
                lock (hfs.Posts) Check(hfs.Players.Count >= 1 && hfs.Players[0].Contains("\"playing\":true") && hfs.Players[0].Contains("\"port\":" + http.Port), "the server hears that this PC plays, with the remote's port (" + string.Join(",", hfs.Players) + ")");

                var st = c.Status();
                Check((bool)st["library"] && (string)st["title"] == "Dark" && (string)st["subtitle"] == "S01E01 · Secrets", "the remote shows the library title");

                // the last 30 seconds: up-next card for E02, with its name
                lock (mpc) mpc.Pos = 1180;
                c.Tick();
                Equal("Dark · S01E02 · Lies", ui.UpNext, "up-next card");
                Check(ui.UpNextSeconds == 20, "countdown " + ui.UpNextSeconds);

                // the end: MPC-HC stops at the last second
                lock (mpc) { mpc.Pos = 1200; mpc.State = 1; }
                c.Tick();
                Thread.Sleep(1100);
                c.Tick();
                lock (hfs.Posts) Check(hfs.Posts.Any(p => p.Contains("\"pos\":1200")), "marked watched at the end");
                Equal(2, launches.Count, "next episode opened");
                Check(launches.Count == 2 && launches[1].Item1.EndsWith("/Dark%20S01E02.mkv"), "it was E02");
                Check(launches.Count == 2 && launches[1].Item2 == 42, "E02 resumes where it was left");
                Check(c.Current != null && c.Current.Item.Subtitle == "S01E02 · Lies", "now watching E02");

                // cancel on the card: E02 ends, nothing opens after it (it's also the last)
                c.CancelUpNext();
                lock (mpc) { mpc.Pos = 1200; mpc.State = 0; }
                c.Tick(); Thread.Sleep(1100); c.Tick();
                Equal(2, launches.Count, "nothing after a cancelled card");

                // you close MPC-HC halfway: the position is kept
                c.Play(item, client);
                c.Current.OpenedAt = DateTime.UtcNow.AddSeconds(-60);
                lock (mpc) { mpc.Pos = 700; mpc.State = 2; }
                c.Tick();
                int before; lock (hfs.Posts) before = hfs.Posts.Count;
                lock (mpc) { mpc.Pos = 705; }
                c.Tick();
                mpc.Stop();
                c.Tick();
                Check(c.Current == null, "closing MPC-HC ends the session");
                Equal(3, launches.Count, "closing halfway doesn't open the next one");
                lock (hfs.Posts) Check(hfs.Posts.Last().Contains("\"pos\":705"), "last position kept");
                Check(hfs.Unauthorized == 0, "every request carried the login");
            }
            finally { http.Stop(); mpc.Stop(); hfs.Stop(); }
        }
    }
}
