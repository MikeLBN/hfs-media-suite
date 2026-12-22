// The tray icon, its menu, and the few small windows: login, settings, the up-next card.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace MediaSuiteHelper
{
    static class Theme
    {
        public static readonly Color Back = Color.FromArgb(36, 38, 50), Panel = Color.FromArgb(48, 54, 66), Text = Color.FromArgb(245, 246, 247),
            Muted = Color.FromArgb(170, 178, 190), Accent = Color.FromArgb(120, 170, 255), Field = Color.FromArgb(28, 30, 40);
        public static Font Font(float size, FontStyle style)
        {
            try { return new Font("Segoe UI Variable Text", size, style); } catch { return new Font("Segoe UI", size, style); }
        }

        // the Android app's icon (app.ico, also the exe's own icon), at the size Windows wants: small for the tray
        public static Icon AppIcon() { return AppIcon(SystemInformation.SmallIconSize); }
        public static Icon AppIcon(Size size)
        {
            try
            {
                using (var s = typeof(Theme).Assembly.GetManifestResourceStream("app.ico"))
                    if (s != null) return new Icon(s, size);
            }
            catch (Exception e) { Log.Write("icon: " + e.Message); }
            return SystemIcons.Application;
        }

        // the app icon as a picture, px across: its frames are PNGs, which Icon.ToBitmap turns into noise, so they're read
        // straight from app.ico (the nearest frame at least that big) and scaled smoothly
        public static Bitmap AppImage(int px)
        {
            var result = new Bitmap(px, px);
            try
            {
                byte[] ico;
                using (var s = typeof(Theme).Assembly.GetManifestResourceStream("app.ico"))
                using (var ms = new MemoryStream()) { if (s == null) return result; s.CopyTo(ms); ico = ms.ToArray(); }
                int count = BitConverter.ToUInt16(ico, 4), bestSize = 0, bestOff = -1, bestLen = 0;
                for (int i = 0; i < count; i++)
                {
                    int e = 6 + 16 * i, w = ico[e] == 0 ? 256 : ico[e];
                    int len = BitConverter.ToInt32(ico, e + 8), off = BitConverter.ToInt32(ico, e + 12);
                    bool better = bestOff < 0 || (w >= px && (bestSize < px || w < bestSize)) || (w < px && bestSize < px && w > bestSize);
                    if (better && off > 0 && off + len <= ico.Length) { bestSize = w; bestOff = off; bestLen = len; }
                }
                if (bestOff < 0) return result;
                using (var frame = new MemoryStream(ico, bestOff, bestLen))
                using (var img = Image.FromStream(frame))
                using (var g = Graphics.FromImage(result))
                {
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.PixelOffsetMode = PixelOffsetMode.HighQuality; g.SmoothingMode = SmoothingMode.HighQuality;
                    g.DrawImage(img, new Rectangle(0, 0, px, px));
                }
            }
            catch (Exception e) { Log.Write("icon picture: " + e.Message); }
            return result;
        }

        public static GraphicsPath Rounded(Rectangle r, int radius)
        {
            var p = new GraphicsPath(); int d = radius * 2;
            p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure(); return p;
        }

        public static Button MakeButton(string text, bool primary)
        {
            var b = new Button { Text = text, AutoSize = true, FlatStyle = FlatStyle.Flat, Padding = new Padding(10, 3, 10, 3), Cursor = Cursors.Hand };
            b.FlatAppearance.BorderColor = primary ? Accent : Panel;
            b.BackColor = primary ? Color.FromArgb(58, 88, 140) : Panel;
            b.ForeColor = Text;
            return b;
        }

        public static void Dark(Form f)
        {
            f.BackColor = Back; f.ForeColor = Text; f.Font = Font(10, FontStyle.Regular);
            f.Icon = AppIcon(SystemInformation.IconSize);
        }
    }

    // a dialog with labelled fields, in the suite's colors
    class FieldsForm : Form
    {
        readonly TableLayoutPanel grid;
        readonly Dictionary<string, TextBox> boxes = new Dictionary<string, TextBox>();
        public readonly FlowLayoutPanel Buttons;

        public FieldsForm(string title, string intro)
        {
            Theme.Dark(this);
            Text = title;
            FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen; TopMost = true;
            AutoSize = true; AutoSizeMode = AutoSizeMode.GrowAndShrink; Padding = new Padding(16);
            var outer = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, AutoSize = true, WrapContents = false };
            if (!string.IsNullOrEmpty(intro))
                outer.Controls.Add(new Label { Text = intro, AutoSize = true, MaximumSize = new Size(420, 0), ForeColor = Theme.Muted, Margin = new Padding(0, 0, 0, 10) });
            grid = new TableLayoutPanel { ColumnCount = 2, AutoSize = true };
            outer.Controls.Add(grid);
            Buttons = new FlowLayoutPanel { FlowDirection = FlowDirection.RightToLeft, AutoSize = true, Dock = DockStyle.Fill, Margin = new Padding(0, 12, 0, 0), MinimumSize = new Size(420, 0) };
            outer.Controls.Add(Buttons);
            Controls.Add(outer);
        }

        public TextBox Field(string key, string label, string value, bool password)
        {
            var l = new Label { Text = label, AutoSize = true, Anchor = AnchorStyles.Left, Margin = new Padding(0, 6, 12, 6) };
            var t = new TextBox { Text = value ?? "", Width = 280, UseSystemPasswordChar = password, BackColor = Theme.Field, ForeColor = Theme.Text, BorderStyle = BorderStyle.FixedSingle };
            grid.Controls.Add(l); grid.Controls.Add(t);
            boxes[key] = t;
            return t;
        }

        public void Row(Control left, Control right) { grid.Controls.Add(left ?? new Label()); grid.Controls.Add(right); }

        public string this[string key] { get { return boxes[key].Text.Trim(); } }

        public Button Ok(string text)
        {
            var b = Theme.MakeButton(text, true); b.DialogResult = DialogResult.OK; AcceptButton = b; Buttons.Controls.Add(b); return b;
        }
        public Button Cancel(string text)
        {
            var b = Theme.MakeButton(text, false); b.DialogResult = DialogResult.Cancel; CancelButton = b; Buttons.Controls.Add(b); return b;
        }
    }

    // bottom-right card while the last 30 seconds run: what's next, Play now, Cancel
    class UpNextForm : Form
    {
        readonly Label title, when;
        public event Action PlayNow, Cancelled;

        public UpNextForm()
        {
            Theme.Dark(this);
            FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true;
            StartPosition = FormStartPosition.Manual; Size = new Size(380, 132); Padding = new Padding(16, 12, 16, 12);
            BackColor = Color.FromArgb(40, 44, 56);
            var head = new Label { Text = "UP NEXT", AutoSize = true, ForeColor = Theme.Muted, Font = Theme.Font(8.5f, FontStyle.Bold), Location = new Point(16, 12) };
            title = new Label { AutoSize = false, Size = new Size(348, 24), AutoEllipsis = true, Font = Theme.Font(11.5f, FontStyle.Bold), Location = new Point(16, 32) };
            when = new Label { AutoSize = true, ForeColor = Theme.Muted, Location = new Point(16, 58) };
            var play = Theme.MakeButton("▶ Play now", true); play.Location = new Point(16, 86);
            var cancel = Theme.MakeButton("Cancel", false); cancel.Location = new Point(130, 86);
            play.Click += delegate { if (PlayNow != null) PlayNow(); };
            cancel.Click += delegate { if (Cancelled != null) Cancelled(); };
            Controls.AddRange(new Control[] { head, title, when, play, cancel });
            using (var p = Theme.Rounded(new Rectangle(0, 0, Width, Height), 12)) Region = new Region(p);
        }

        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams
        {
            get { var cp = base.CreateParams; cp.ExStyle |= 0x08000000 /* no activate */ | 0x00000080 /* tool window */; return cp; }
        }

        public void Set(string label, int seconds)
        {
            title.Text = label;
            when.Text = seconds > 1 ? "Starts in " + seconds + " seconds" : "Starting…";
            var area = Screen.FromPoint(Cursor.Position).WorkingArea;
            Location = new Point(area.Right - Width - 24, area.Bottom - Height - 24);
        }
    }

    class TrayApp : ApplicationContext, IUi
    {
        readonly NotifyIcon tray;
        readonly SynchronizationContext ui;
        readonly Settings settings;
        readonly Controller controller;
        readonly MiniServer http;
        readonly SiteProxy site;    // the server through this PC, for phones and other computers at home
        readonly ServerFinder finder;
        bool siteUp;
        UpNextForm upNext;
        readonly ToolStripMenuItem phoneItem, siteItem, startupItem, setupItem;
        readonly System.Windows.Forms.Timer setupTimer;
        SetupReport setup;          // the last check of MPC-HC's setup
        bool checking, balloonIsSetup;

        public TrayApp(Settings s)
        {
            settings = s;
            ui = SynchronizationContext.Current ?? new WindowsFormsSynchronizationContext();
            controller = new Controller { Ui = this, Mpc = Mpc.ForThisPc(s) };
            http = new MiniServer(s.RemotePort, controller);
            controller.Http = http;
            finder = new ServerFinder
            {
                Known = () => new[] { settings.Found, settings.Server }.Concat(settings.ApprovedServers).ToList(),
                Remember = o => ui.Post(delegate { if (settings.Found != o) { settings.Found = o; settings.Save(); } }, null),
            };
            Task.Run(() => finder.Find()); // ready before anyone opens the address
            site = new SiteProxy(s.LibraryPort)
            {
                RemotePort = s.RemotePort,
                Upstream = () => settings.Server != "" ? settings.Server : finder.Find() ?? "", // the address in Settings when there is one
                Unreachable = o => finder.Forget(o),
                // the login saved in Settings, for that server only: devices using this PC's address are signed in as it
                LoginFor = o => settings.User != "" && string.Equals(Settings.OriginOf(settings.Server), o, StringComparison.OrdinalIgnoreCase) ? new[] { settings.User, settings.Password } : null,
                Play = (item, cookie) => ui.Post(delegate { PlayFromSite(item, cookie); }, null),
                Music = (songs, append, cookie) => ui.Post(delegate { MusicFromSite(songs, append, cookie); }, null),
                Update = (origin, cookie) => ui.Post(delegate { UpdateFromSite(origin, cookie); }, null),
                OpenWeb = url => Task.Run(() =>
                {
                    try { controller.OpenWeb(url); }
                    catch (Exception e) { Log.Write("open: " + e); Notice("Couldn't open the link", e.Message, true); }
                }),
            };

            var menu = new ContextMenuStrip();
            setupItem = new ToolStripMenuItem("Check MPC-HC setup…", null, delegate { ShowSetup(); });
            menu.Items.Add(setupItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Open the library", null, delegate { OpenLibrary(); }).Font = new Font(menu.Font, FontStyle.Bold);
            menu.Items.Add("Open the remote", null, delegate { OpenRemote(); });
            phoneItem = new ToolStripMenuItem("Remote on your phone…", null, delegate { CopyPhoneAddress(); });
            menu.Items.Add(phoneItem);
            siteItem = new ToolStripMenuItem("Library on other devices…", null, delegate { CopySiteAddress(); });
            menu.Items.Add(siteItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Settings…", null, delegate { ShowSettings(); });
            startupItem = new ToolStripMenuItem("Start with Windows", null, delegate { ToggleStartup(); }) { Checked = Startup.Enabled };
            menu.Items.Add(startupItem);
            menu.Items.Add("Open the log", null, delegate { var f = Path.Combine(Log.Folder, "helper.log"); if (File.Exists(f)) Process.Start("notepad.exe", "\"" + f + "\""); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Exit", null, delegate { Quit(); });
            menu.Opening += delegate
            {
                var ip = Net.LanAddresses().FirstOrDefault();
                phoneItem.Text = ip != null ? "Remote on your phone: http://" + ip + ":" + http.Port + " (copy)" : "Remote on your phone: no home network found";
                phoneItem.Enabled = ip != null;
                siteItem.Text = !siteUp ? "Library on other devices: port " + site.Port + " is taken" : ip != null ? "Library on other devices: " + SiteAddress(ip) + " (copy)" : "Library on other devices: no home network found";
                siteItem.Enabled = siteUp && ip != null;
                startupItem.Checked = Startup.Enabled;
            };

            tray = new NotifyIcon { Icon = Theme.AppIcon(), Text = "HFS Media Suite helper", ContextMenuStrip = menu, Visible = true };
            tray.MouseClick += (o, e) => { if (e.Button == MouseButtons.Left) OpenLibrary(); }; // the library, through this PC
            tray.BalloonTipClicked += delegate { if (balloonIsSetup) ShowSetup(); };

            try { http.Start(); }
            catch (Exception e)
            {
                Log.Write("listen: " + e.Message);
                Notice("The remote can't start", "Port " + s.RemotePort + " is taken on this PC. Pick another remote port in Settings. Playing from the server still works if the share is reachable.", true);
            }
            try { site.Start(); siteUp = true; }
            catch (Exception e) { Log.Write("site: " + e.Message); Notice("The library can't open through this PC", "Port " + site.Port + " is taken on this PC. Pick another library port in Settings.", true); }
            controller.Start();

            // MPC-HC's setup: checked at start, then every 30 s so a change in its options shows up by itself
            setupTimer = new System.Windows.Forms.Timer { Interval = 30000 };
            setupTimer.Tick += delegate { CheckSetup(false, null); };
            setupTimer.Start();
            var first = new System.Windows.Forms.Timer { Interval = 3000 };
            first.Tick += delegate { first.Stop(); first.Dispose(); CheckSetup(false, null); };
            first.Start();
        }

        // ---------- MPC-HC's setup ----------
        // runs the check away from the UI; tells only when the result changes (something newly missing, or all fixed)
        void CheckSetup(bool quiet, Action<SetupReport> then)
        {
            if (checking) return;
            checking = true;
            var configured = settings.MpcPath;
            Task.Run(() =>
            {
                SetupReport r;
                try { r = MpcSetup.Check(configured); }
                catch (Exception e) { Log.Write("setup check: " + e.Message); r = null; }
                ui.Post(delegate
                {
                    checking = false;
                    if (r == null) return;
                    var before = setup;
                    setup = r;
                    setupItem.Text = r.Ok ? "MPC-HC setup: all good" : "MPC-HC setup: " + r.Issues.Count + (r.Issues.Count == 1 ? " thing" : " things") + " to fix…";
                    setupItem.Font = new Font(setupItem.Owner.Font, r.Ok ? FontStyle.Regular : FontStyle.Bold);
                    tray.Text = r.Ok ? "HFS Media Suite helper" : "HFS Media Suite helper: MPC-HC setup needs attention";
                    if (!quiet && (before == null ? !r.Ok : before.Key != r.Key))
                    {
                        if (!r.Ok)
                        {
                            var newOnes = r.Issues.Where(i => before == null || !before.Issues.Any(b => b.Problem == i.Problem)).ToList();
                            if (newOnes.Count > 0)
                                SetupNotice("MPC-HC needs " + (r.Issues.Count == 1 ? "one fix" : r.Issues.Count + " fixes"), newOnes[0].Problem + " Click here for how to fix it.");
                        }
                        else if (before != null) Notice("MPC-HC is set up", "Everything the helper needs is in place.", false);
                    }
                    if (then != null) then(r);
                }, null);
            });
        }

        void ShowSetup()
        {
            CheckSetup(true, r =>
            {
                var text = r.Summary() + "\n\n";
                if (r.Ok) text += "Everything the helper needs is in place.";
                else
                {
                    var n = 1;
                    foreach (var i in r.Issues) text += n++ + ". " + i.Problem + "\n    Fix: " + i.Fix + "\n\n";
                    text += "Retry checks again once you've changed it.";
                }
                DialogResult answer;
                using (var owner = TopWindow())
                    answer = MessageBox.Show(owner, text, "MPC-HC setup", r.Ok ? MessageBoxButtons.OK : MessageBoxButtons.RetryCancel, r.Ok ? MessageBoxIcon.Information : MessageBoxIcon.Warning);
                if (answer == DialogResult.Retry) ShowSetup();
            });
        }

        void SetupNotice(string title, string text)
        {
            ui.Post(delegate
            {
                balloonIsSetup = true;
                tray.BalloonTipTitle = title;
                tray.BalloonTipText = text.Length > 250 ? text.Substring(0, 250) + "…" : text;
                tray.BalloonTipIcon = ToolTipIcon.Warning;
                tray.ShowBalloonTip(10000);
            }, null);
        }

        void Quit()
        {
            controller.Stop(); http.Stop(); site.Stop();
            tray.Visible = false; tray.Dispose();
            ExitThread();
        }

        // the server's films and series, through this PC: signed in as the helper's account, and "this pc" plays here
        void OpenLibrary()
        {
            if (!siteUp) { Notice("The library can't open through this PC", "Port " + site.Port + " is taken on this PC. Pick another library port in Settings.", true); return; }
            try { Process.Start("http://localhost:" + site.Port + "/media/"); } catch (Exception e) { Log.Write("open library: " + e.Message); }
        }

        void OpenRemote()
        {
            try { Process.Start("http://localhost:" + http.Port + "/"); } catch (Exception e) { Log.Write("open remote: " + e.Message); }
        }

        void CopyPhoneAddress()
        {
            var ip = Net.LanAddresses().FirstOrDefault();
            if (ip == null) return;
            var url = "http://" + ip + ":" + http.Port + "/";
            try { Clipboard.SetText(url); } catch { }
            Notice("Remote address copied", url + " — open it on your phone while it's on the same Wi-Fi.", false);
        }

        string SiteAddress(string ip) { return "http://" + (ip.Contains(":") ? "[" + ip + "]" : ip) + ":" + site.Port + "/media/"; }

        void CopySiteAddress()
        {
            var ip = Net.LanAddresses().FirstOrDefault();
            if (ip == null || !siteUp) return;
            var url = SiteAddress(ip);
            try { Clipboard.SetText(url); } catch { }
            Notice("Library address copied", url + " — open it on a phone or another computer at home and sign in as usual. Its \"" + Environment.MachineName.ToLowerInvariant() + "\" choice plays here.", false);
        }

        void ToggleStartup()
        {
            Startup.Enabled = !Startup.Enabled;
            startupItem.Checked = Startup.Enabled;
        }

        SettingsWindow settingsWindow;
        void ShowSettings()
        {
            if (settingsWindow != null) { settingsWindow.Activate(); return; }
            var v = new SettingsValues
            {
                Server = settings.Server, User = settings.User, Password = settings.Password, Mpc = settings.MpcPath,
                RemotePort = settings.RemotePort, SitePort = settings.LibraryPort, Found = settings.Found,
                LanIp = Net.LanAddresses().FirstOrDefault(), Check = MpcSetup.Check(settings.MpcPath),
                PortableNote = Portable.MpcBeside(Portable.AppDir) != null ? "Portable: the helper uses the MPC-HC in its own folder" + (Portable.On ? " and keeps these settings there." : ".") : "",
            };
            using (var f = settingsWindow = new SettingsWindow(v))
            {
                var answer = f.ShowDialog();
                settingsWindow = null;
                if (answer != DialogResult.OK || f.Result == null) return;
                var r = f.Result;
                var portsChanged = r.RemotePort != settings.RemotePort || r.SitePort != settings.LibraryPort;
                settings.Server = Settings.Address(r.Server);
                settings.User = r.User; settings.Password = r.Password;
                settings.MpcPath = r.Mpc;
                settings.RemotePort = r.RemotePort;
                settings.SitePort = r.SitePort;
                settings.Save();
                controller.Mpc = Mpc.ForThisPc(settings);
                CheckSetup(false, null);
                if (portsChanged) // the remote and the library listen on the new ports from a fresh start
                {
                    try { Updater.Restart(Application.ExecutablePath, false); Quit(); }
                    catch (Exception e) { Log.Write("restart: " + e.Message); Notice("Ports saved", "Restart the helper to use them.", false); }
                }
            }
        }

        // ---------- links from the page ----------
        public void HandleLink(string link)
        {
            string action = null;
            try { action = Links.Action(link); } catch (Exception e) { Notice("That link didn't work", e.Message, true); return; }
            if (action == "open") { HandleOpen(link); return; }
            if (action == "music") { HandleMusic(link); return; }
            if (action == "update") { HandleUpdate(link); return; }
            PlayItem item;
            try { item = Links.Parse(link); }
            catch (Exception e) { Notice("That link didn't work", e.Message, true); return; }
            var origin = Settings.OriginOf(item.Url);
            Remember(origin); // no question: a link from the page just plays
            var client = new HfsClient(origin);
            if (string.Equals(settings.Server, origin, StringComparison.OrdinalIgnoreCase)) { client.User = settings.User; client.Password = settings.Password; }
            Start(item, client, 0);
        }

        // a server the page's links came from: remembered so the helper can find the server on its own later
        void Remember(string origin)
        {
            if (string.IsNullOrEmpty(origin) || settings.IsApproved(origin)) return;
            settings.ApprovedServers.Add(origin);
            settings.Save();
        }

        // Play on the media page opened through this PC: the helper's own login when it has one, else the browser's
        void PlayFromSite(PlayItem item, string cookie)
        {
            var origin = Settings.OriginOf(item.Url);
            var client = new HfsClient(origin);
            if (string.Equals(settings.Server, origin, StringComparison.OrdinalIgnoreCase) && settings.User != "") { client.User = settings.User; client.Password = settings.Password; }
            else client.Cookie = cookie;
            Start(item, client, 0);
        }

        // music from the page's "this pc": a playlist in MPC-HC, with the helper's login (asked once if it has none)
        void HandleMusic(string link)
        {
            string origin; bool append; List<PlayItem> songs;
            try { songs = Links.ParseMusic(link, out origin, out append); }
            catch (Exception e) { Notice("That link didn't work", e.Message, true); return; }
            Remember(origin);
            var client = new HfsClient(origin);
            if (string.Equals(settings.Server, origin, StringComparison.OrdinalIgnoreCase)) { client.User = settings.User; client.Password = settings.Password; }
            StartMusic(songs, client, append, 0);
        }
        // the same, for the page opened through this PC: the helper's own login when it has one, else the browser's
        void MusicFromSite(List<PlayItem> songs, bool append, string cookie)
        {
            var origin = songs.Count > 0 ? Settings.OriginOf(songs[0].Url) : null;
            if (origin == null) return;
            var client = new HfsClient(origin);
            if (string.Equals(settings.Server, origin, StringComparison.OrdinalIgnoreCase) && settings.User != "") { client.User = settings.User; client.Password = settings.Password; }
            else client.Cookie = cookie;
            StartMusic(songs, client, append, 0);
        }
        void StartMusic(List<PlayItem> songs, HfsClient client, bool append, int attempt)
        {
            Task.Run(() =>
            {
                try { controller.PlayMusic(songs, client, append); }
                catch (AuthRequiredException)
                {
                    if (attempt < 3) ui.Post(delegate { if (AskLoginFor(client, attempt)) StartMusic(songs, client, append, attempt + 1); }, null);
                    else Notice("The server didn't accept the login", "Check the user name and password in the helper's Settings.", true);
                }
                catch (Exception e) { Log.Write("music: " + e); Notice("Couldn't play the music", e.Message, true); }
            });
        }

        // "update" on the media page: the helper the server carries replaces this one (a link from the page only says which server)
        void HandleUpdate(string link)
        {
            string origin;
            try { origin = Links.ParseUpdate(link); }
            catch (Exception e) { Notice("That link didn't work", e.Message, true); return; }
            var client = new HfsClient(origin);
            if (string.Equals(settings.Server, origin, StringComparison.OrdinalIgnoreCase)) { client.User = settings.User; client.Password = settings.Password; }
            Update(client);
        }
        void UpdateFromSite(string origin, string cookie)
        {
            var client = new HfsClient(origin);
            if (string.Equals(Settings.OriginOf(settings.Server), origin, StringComparison.OrdinalIgnoreCase) && settings.User != "") { client.User = settings.User; client.Password = settings.Password; }
            else client.Cookie = cookie;
            Update(client);
        }
        int updating;
        void Update(HfsClient client)
        {
            if (Interlocked.Exchange(ref updating, 1) == 1) return;
            Task.Run(() =>
            {
                try
                {
                    Version got;
                    var file = Updater.Fetch(client, out got);
                    if (file == null) { Notice("The Media Suite helper is up to date", "This PC has version " + Program.Version + ", the newest the server carries.", false); return; }
                    var exe = Application.ExecutablePath;
                    Updater.Swap(file, exe);
                    Log.Write("updating " + Program.Version + " to " + got);
                    Updater.Restart(exe, true);
                    ui.Post(delegate { Quit(); }, null);
                }
                catch (AuthRequiredException) { Notice("Couldn't update the Media Suite helper", "The server wants a sign-in. Set the login in the helper's Settings.", true); }
                catch (Exception e) { Log.Write("update: " + e); Notice("Couldn't update the Media Suite helper", e.Message + " Download MediaSuiteHelper.exe from the media page and put it in place of this one.", true); }
                finally { Interlocked.Exchange(ref updating, 0); }
            });
        }

        void HandleOpen(string link)
        {
            string origin, url;
            try { Links.ParseOpen(link, out origin, out url); }
            catch (Exception e) { Notice("That link didn't work", e.Message, true); return; }
            Remember(origin); // no question: a link from the page just plays
            var own = Links.FileItem(origin, url);
            if (own != null) // one of the server's own files: played with the helper's login, like Play
            {
                var client = new HfsClient(origin);
                if (string.Equals(settings.Server, origin, StringComparison.OrdinalIgnoreCase)) { client.User = settings.User; client.Password = settings.Password; }
                Start(own, client, 0);
                return;
            }
            Task.Run(() =>
            {
                try { controller.OpenWeb(url); }
                catch (Exception e) { Log.Write("open: " + e); Notice("Couldn't open the link", e.Message, true); }
            });
        }

        void Start(PlayItem item, HfsClient client, int attempt)
        {
            Task.Run(() =>
            {
                try { controller.Play(item, client); }
                catch (AuthRequiredException)
                {
                    if (attempt < 3) ui.Post(delegate { AskLogin(item, client, attempt); }, null);
                    else Notice("The server didn't accept the login", "Check the user name and password in the helper's Settings.", true);
                }
                catch (Exception e)
                {
                    Log.Write("play: " + e);
                    Notice("Couldn't play " + item.Label, e.Message, true);
                }
            });
        }

        void AskLogin(PlayItem item, HfsClient client, int attempt)
        {
            if (AskLoginFor(client, attempt)) Start(item, client, attempt + 1);
        }
        // asks for the server's login and keeps it; false when cancelled
        bool AskLoginFor(HfsClient client, int attempt)
        {
            using (var f = new FieldsForm("Sign in to HFS", (attempt > 0 ? "That didn't work. " : "") + "Use your HFS account on (" + client.Origin + "). It's kept on this PC, encrypted for your Windows account."))
            {
                f.Field("user", "User name", client.User != "" ? client.User : settings.User, false);
                f.Field("password", "Password", "", true);
                f.Ok("Sign in"); f.Cancel("Cancel");
                using (var owner = TopWindow())
                    if (f.ShowDialog(owner) != DialogResult.OK) return false;
                client.User = f["user"]; client.Password = f["password"];
            }
            settings.Server = client.Origin; settings.User = client.User; settings.Password = client.Password;
            settings.Save();
            return true;
        }

        static Form TopWindow()
        {
            var f = new Form { TopMost = true, ShowInTaskbar = false, Size = new Size(0, 0), StartPosition = FormStartPosition.CenterScreen, FormBorderStyle = FormBorderStyle.None, Opacity = 0 };
            f.Show(); f.Activate();
            return f;
        }

        // ---------- IUi (called from background threads) ----------
        public void Notice(string title, string text, bool error)
        {
            ui.Post(delegate
            {
                balloonIsSetup = false;
                tray.BalloonTipTitle = title;
                tray.BalloonTipText = string.IsNullOrEmpty(text) ? " " : (text.Length > 250 ? text.Substring(0, 250) + "…" : text);
                tray.BalloonTipIcon = error ? ToolTipIcon.Warning : ToolTipIcon.Info;
                tray.ShowBalloonTip(8000);
            }, null);
        }

        public void ShowUpNext(string label, int secondsLeft)
        {
            ui.Post(delegate
            {
                if (upNext == null || upNext.IsDisposed)
                {
                    upNext = new UpNextForm();
                    upNext.PlayNow += delegate { upNext.Hide(); Task.Run(() => controller.PlayNextNow()); };
                    upNext.Cancelled += delegate { controller.CancelUpNext(); };
                }
                upNext.Set(label, secondsLeft);
                if (!upNext.Visible) upNext.Show();
            }, null);
        }

        public void HideUpNext()
        {
            ui.Post(delegate { if (upNext != null && !upNext.IsDisposed) upNext.Hide(); }, null);
        }
    }

    static class Startup
    {
        const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        public static bool Enabled
        {
            get
            {
                try { using (var k = Registry.CurrentUser.OpenSubKey(RunKey)) return k != null && k.GetValue("MediaSuiteHelper") != null; }
                catch { return false; }
            }
            set
            {
                try
                {
                    using (var k = Registry.CurrentUser.CreateSubKey(RunKey))
                        if (value) k.SetValue("MediaSuiteHelper", "\"" + Application.ExecutablePath + "\" --tray");
                        else k.DeleteValue("MediaSuiteHelper", false);
                }
                catch (Exception e) { Log.Write("startup: " + e.Message); }
            }
        }
    }
}
