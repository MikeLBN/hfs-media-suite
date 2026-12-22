// The helper's Settings window: dark, in the suite's colors, in three cards (the server, MPC-HC, on your network),
// with the window's own title bar dark too. Sizes are in 96-dpi pixels, scaled to the screen.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace MediaSuiteHelper
{
    // what the window starts with and gives back
    class SettingsValues
    {
        public string Server = "", User = "", Password = "", Mpc = "";
        public int RemotePort, SitePort;
        public string Found = "";            // where the helper found the server by itself (the address box's hint)
        public string LanIp;                 // this PC on the home network, for the addresses shown
        public SetupReport Check;            // MPC-HC as the helper sees it now
        public string PortableNote = "";

        // the two ports: whole numbers 1024 to 65535, not the same; null when fine
        public static string PortProblem(string remote, string site, out int r, out int s)
        {
            r = s = 0;
            if (!int.TryParse((remote ?? "").Trim(), out r) || r < 1024 || r > 65535) return "The remote port must be a number from 1024 to 65535.";
            if (!int.TryParse((site ?? "").Trim(), out s) || s < 1024 || s > 65535) return "The library port must be a number from 1024 to 65535.";
            if (r == s) return "The remote and the library need different ports.";
            return null;
        }
    }

    class SettingsWindow : Form
    {
        static readonly Color CardColor = Color.FromArgb(44, 48, 62), Line = Color.FromArgb(66, 72, 88), Warn = Color.FromArgb(0xE0, 0x9A, 0x3A), Good = Color.FromArgb(0x7E, 0xC8, 0x8B);
        readonly float k;
        int S(int px) { return (int)Math.Round(px * k); }

        readonly TextBox server, user, password, mpc, remotePort, sitePort;
        readonly Label error;
        public SettingsValues Result;

        [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, string lParam);

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try { int on = 1; if (DwmSetWindowAttribute(Handle, 20, ref on, 4) != 0) DwmSetWindowAttribute(Handle, 19, ref on, 4); } catch { } // dark title bar (Windows 10 20H1+ / 11)
        }

        public SettingsWindow(SettingsValues v)
        {
            Theme.Dark(this);
            using (var g = CreateGraphics()) k = g.DpiX / 96f;
            Text = "Media Suite helper settings";
            FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen; TopMost = true; ShowInTaskbar = true;
            AutoSize = true; AutoSizeMode = AutoSizeMode.GrowAndShrink;
            Padding = new Padding(S(24), S(20), S(24), S(20));

            var page = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoSize = true, BackColor = Theme.Back, Margin = Padding.Empty };
            int width = S(480);

            // header: the icon, the name, the version
            var head = new TableLayoutPanel { ColumnCount = 2, AutoSize = true, Margin = new Padding(0, 0, 0, S(14)) };
            var icon = new PictureBox { Image = Theme.AppImage(S(40)), SizeMode = PictureBoxSizeMode.Normal, Size = new Size(S(40), S(40)), Margin = new Padding(0, 0, S(12), 0) };
            var names = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, AutoSize = true, WrapContents = false, Margin = Padding.Empty };
            names.Controls.Add(new Label { Text = "Media Suite helper", AutoSize = true, Font = Theme.Font(15, FontStyle.Regular), ForeColor = Theme.Text, Margin = Padding.Empty });
            names.Controls.Add(new Label { Text = "version " + Program.Version + " · " + Environment.MachineName.ToLowerInvariant(), AutoSize = true, ForeColor = Theme.Muted, Font = Theme.Font(9, FontStyle.Regular), Margin = Padding.Empty });
            head.Controls.Add(icon); head.Controls.Add(names);
            page.Controls.Add(head);

            // the server
            var c1 = Card("Server", width);
            server = Field(c1, "Address", v.Server, false, width - S(32), v.Found != "" ? "last used: " + v.Found.Replace("http://", "") : "your HFS address, e.g. 192.168.1.10:8080");
            var pair = Row(c1);
            user = Field(pair, "User name", v.User, false, (width - S(44)) / 2, "");
            password = Field(pair, "Password", v.Password, true, (width - S(44)) / 2, "");
            Hint(c1, "PCs and phones that open the library through this PC are signed in as this account.", width - S(32));
            page.Controls.Add(c1);

            // MPC-HC
            var c2 = Card("MPC-HC", width);
            var mpcRow = Row(c2);
            mpc = Field(mpcRow, "Program", v.Mpc, false, width - S(32) - S(96) - S(12) - 2, v.Check != null && v.Check.Exe != null ? "found by itself: " + v.Check.Exe : "found by itself");
            var browse = Theme.MakeButton("Browse…", false); browse.AutoSize = false; browse.Size = new Size(S(96), S(34)); browse.Margin = new Padding(0, S(30), 0, 0);
            browse.Click += delegate
            {
                using (var d = new OpenFileDialog { Filter = "MPC-HC|mpc-hc*.exe|Programs|*.exe", Title = "Where is MPC-HC?" })
                    if (d.ShowDialog(this) == DialogResult.OK) mpc.Text = d.FileName;
            };
            mpcRow.Controls.Add(browse);
            if (v.Check != null)
            {
                var ok = v.Check.Ok;
                var lines = new List<string>();
                if (ok) lines.Add("✓  Ready: web interface on port " + v.Check.Port + (v.Check.YtDlp != null ? ", yt-dlp for web links" : ""));
                else foreach (var i in v.Check.Issues) lines.Add("!  " + i.Problem + " " + i.Fix);
                var st = new Label { Text = string.Join("\n", lines), AutoSize = true, MaximumSize = new Size(width - S(32), 0), ForeColor = ok ? Good : Warn, BackColor = CardColor, Margin = new Padding(0, S(10), 0, 0) };
                c2.Controls.Add(st);
            }
            if (v.PortableNote != "") Hint(c2, v.PortableNote, width - S(32));
            page.Controls.Add(c2);

            // on your network
            var c3 = Card("On your network", width);
            var ports = Row(c3);
            sitePort = Field(ports, "Library port", v.SitePort.ToString(), false, (width - S(44)) / 2, "");
            remotePort = Field(ports, "Remote port", v.RemotePort.ToString(), false, (width - S(44)) / 2, "");
            if (v.LanIp != null)
            {
                var host = v.LanIp.Contains(":") ? "[" + v.LanIp + "]" : v.LanIp;
                Address(c3, "Library", "http://" + host + ":" + v.SitePort + "/media/", width - S(32));
                Address(c3, "Remote", "http://" + host + ":" + v.RemotePort + "/", width - S(32));
            }
            else Hint(c3, "No home network found on this PC right now.", width - S(32));
            page.Controls.Add(c3);

            // footer: what's wrong (if anything), then Cancel and Save at the right
            error = new Label { AutoSize = true, ForeColor = Warn, MaximumSize = new Size(width, 0), Margin = new Padding(0, 0, 0, S(8)), Visible = false };
            page.Controls.Add(error);
            var buttons = new FlowLayoutPanel { FlowDirection = FlowDirection.RightToLeft, WrapContents = false, AutoSize = false, Size = new Size(width, S(40)), Margin = new Padding(0, S(4), 0, 0) };
            var save = Theme.MakeButton("Save", true); AcceptButton = save;
            var cancel = Theme.MakeButton("Cancel", false); cancel.DialogResult = DialogResult.Cancel; CancelButton = cancel; cancel.Margin = new Padding(0, 0, S(8), 0);
            foreach (var b in new[] { save, cancel }) { b.AutoSize = false; b.Size = new Size(S(96), S(34)); b.Padding = Padding.Empty; }
            save.Margin = Padding.Empty;
            save.Click += delegate
            {
                int r, s;
                var problem = SettingsValues.PortProblem(remotePort.Text, sitePort.Text, out r, out s);
                if (problem != null) { error.Text = problem; error.Visible = true; return; }
                Result = new SettingsValues { Server = server.Text.Trim(), User = user.Text.Trim(), Password = password.Text, Mpc = mpc.Text.Trim(), RemotePort = r, SitePort = s };
                DialogResult = DialogResult.OK; Close();
            };
            buttons.Controls.Add(save); buttons.Controls.Add(cancel);
            page.Controls.Add(buttons);
            Shown += delegate { server.SelectionStart = server.TextLength; server.SelectionLength = 0; }; // no text selected at the start

            Controls.Add(page);
        }

        // a rounded card with a small heading
        FlowLayoutPanel Card(string title, int width)
        {
            var c = new RoundPanel { FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoSize = true, MinimumSize = new Size(width, 0), MaximumSize = new Size(width, 0),
                BackColor = CardColor, Padding = new Padding(S(16), S(12), S(16), S(16)), Margin = new Padding(0, 0, 0, S(12)), Radius = S(10), Edge = Theme.Back };
            c.Controls.Add(new Label { Text = title, AutoSize = true, Font = Theme.Font(10, FontStyle.Bold), ForeColor = Theme.Text, BackColor = CardColor, Margin = new Padding(0, 0, 0, S(4)) });
            return c;
        }
        FlowLayoutPanel Row(Control parent)
        {
            var r = new FlowLayoutPanel { FlowDirection = FlowDirection.LeftToRight, WrapContents = false, AutoSize = true, BackColor = CardColor, Margin = Padding.Empty };
            parent.Controls.Add(r);
            return r;
        }
        // a label above a text box with a flat, rounded frame
        TextBox Field(Control parent, string label, string value, bool secret, int width, string hint)
        {
            var box = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoSize = true, BackColor = CardColor, Margin = new Padding(0, S(8), S(12), 0) };
            box.Controls.Add(new Label { Text = label, AutoSize = true, ForeColor = Theme.Muted, Font = Theme.Font(9, FontStyle.Regular), BackColor = CardColor, Margin = new Padding(0, 0, 0, S(4)) });
            var frame = new RoundBox { Size = new Size(width, S(34)), BackColor = Theme.Field, Padding = new Padding(S(10), S(7), S(10), S(5)), Radius = S(7), Edge = CardColor, Border = Line, Margin = Padding.Empty };
            var t = new TextBox { Text = value ?? "", BorderStyle = BorderStyle.None, BackColor = Theme.Field, ForeColor = Theme.Text, Dock = DockStyle.Fill, UseSystemPasswordChar = secret };
            t.Enter += delegate { frame.Border = Theme.Accent; frame.Invalidate(); };
            t.Leave += delegate { frame.Border = Line; frame.Invalidate(); };
            frame.Click += delegate { t.Focus(); };
            if (hint != "") t.HandleCreated += delegate { try { SendMessage(t.Handle, 0x1501, (IntPtr)1, hint); } catch { } }; // grey hint while empty
            frame.Controls.Add(t);
            box.Controls.Add(frame);
            parent.Controls.Add(box);
            return t;
        }
        void Hint(Control parent, string text, int width)
        {
            parent.Controls.Add(new Label { Text = text, AutoSize = true, MaximumSize = new Size(width, 0), ForeColor = Theme.Muted, Font = Theme.Font(9, FontStyle.Regular), BackColor = CardColor, Margin = new Padding(0, S(10), 0, 0) });
        }
        // an address on the home network, with a Copy link
        void Address(Control parent, string what, string url, int width)
        {
            var row = new FlowLayoutPanel { FlowDirection = FlowDirection.LeftToRight, WrapContents = false, AutoSize = true, BackColor = CardColor, Margin = new Padding(0, S(10), 0, 0) };
            row.Controls.Add(new Label { Text = what, AutoSize = true, ForeColor = Theme.Muted, Font = Theme.Font(9, FontStyle.Regular), BackColor = CardColor, MinimumSize = new Size(S(56), 0), Margin = new Padding(0, S(1), S(6), 0) });
            row.Controls.Add(new Label { Text = url, AutoSize = true, ForeColor = Theme.Text, BackColor = CardColor, Margin = new Padding(0, 0, S(10), 0) });
            var copy = new LinkLabel { Text = "Copy", AutoSize = true, LinkColor = Theme.Accent, ActiveLinkColor = Theme.Text, BackColor = CardColor, LinkBehavior = LinkBehavior.HoverUnderline, Margin = Padding.Empty };
            copy.LinkClicked += delegate { try { Clipboard.SetText(url); copy.Text = "Copied"; } catch { } };
            row.Controls.Add(copy);
            var qr = new LinkLabel { Text = "Show QR code", AutoSize = true, LinkColor = Theme.Accent, ActiveLinkColor = Theme.Text, BackColor = CardColor, LinkBehavior = LinkBehavior.HoverUnderline, Margin = new Padding(S(12), 0, 0, 0) };
            qr.LinkClicked += delegate { using (var w = new QrWindow(what, url)) w.ShowDialog(this); };
            row.Controls.Add(qr);
            parent.Controls.Add(row);
        }
    }

    // an address as a QR code, to open it on a phone: point the camera at it
    class QrWindow : Form
    {
        [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try { int on = 1; if (DwmSetWindowAttribute(Handle, 20, ref on, 4) != 0) DwmSetWindowAttribute(Handle, 19, ref on, 4); } catch { }
        }

        public QrWindow(string what, string url)
        {
            Theme.Dark(this);
            float k; using (var g = CreateGraphics()) k = g.DpiX / 96f;
            Func<int, int> S = px => (int)Math.Round(px * k);
            Text = what + " · QR code";
            FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; MinimizeBox = false;
            StartPosition = FormStartPosition.CenterParent; TopMost = true; ShowInTaskbar = false;
            AutoSize = true; AutoSizeMode = AutoSizeMode.GrowAndShrink; Padding = new Padding(S(24), S(20), S(24), S(20));

            var modules = Qr.Encode(url);
            int n = modules.GetLength(0), quiet = 4, cell = Math.Max(3, S(260) / (n + quiet * 2)), side = (n + quiet * 2) * cell;
            var bmp = new Bitmap(side, side);
            using (var g = Graphics.FromImage(bmp))
            {
                g.Clear(Color.White);
                for (int y = 0; y < n; y++)
                    for (int x = 0; x < n; x++)
                        if (modules[y, x]) g.FillRectangle(Brushes.Black, (x + quiet) * cell, (y + quiet) * cell, cell, cell);
            }
            var page = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoSize = true, Margin = Padding.Empty };
            page.Controls.Add(new Label { Text = "Scan it with a phone on your home network to open the " + what.ToLowerInvariant() + ".", AutoSize = true, MaximumSize = new Size(side, 0), ForeColor = Theme.Muted, Margin = new Padding(0, 0, 0, S(12)) });
            page.Controls.Add(new PictureBox { Image = bmp, Size = new Size(side, side), SizeMode = PictureBoxSizeMode.Normal, Margin = Padding.Empty });
            page.Controls.Add(new Label { Text = url, AutoSize = true, MaximumSize = new Size(side, 0), ForeColor = Theme.Text, Margin = new Padding(0, S(12), 0, 0) });
            var row = new FlowLayoutPanel { FlowDirection = FlowDirection.RightToLeft, WrapContents = false, AutoSize = false, Size = new Size(side, S(40)), Margin = new Padding(0, S(12), 0, 0) };
            var close = Theme.MakeButton("Close", true); close.AutoSize = false; close.Size = new Size(S(96), S(34)); close.Padding = Padding.Empty; close.Margin = Padding.Empty;
            close.DialogResult = DialogResult.OK; AcceptButton = close; CancelButton = close;
            var copy = Theme.MakeButton("Copy", false); copy.AutoSize = false; copy.Size = new Size(S(96), S(34)); copy.Padding = Padding.Empty; copy.Margin = new Padding(0, 0, S(8), 0);
            copy.Click += delegate { try { Clipboard.SetText(url); copy.Text = "Copied"; } catch { } };
            row.Controls.Add(close); row.Controls.Add(copy);
            page.Controls.Add(row);
            Controls.Add(page);
        }
    }

    // panels with rounded corners: Edge is the color around them, Border an optional 1px outline
    static class Round
    {
        public static void Paint(Control c, PaintEventArgs e, int radius, Color edge, Color border)
        {
            e.Graphics.Clear(edge);
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            var r = new Rectangle(0, 0, c.Width - 1, c.Height - 1);
            using (var p = Theme.Rounded(r, Math.Max(1, Math.Min(radius, Math.Min(c.Width, c.Height) / 2 - 1))))
            {
                using (var b = new SolidBrush(c.BackColor)) e.Graphics.FillPath(b, p);
                if (border != Color.Empty) using (var pen = new Pen(border)) e.Graphics.DrawPath(pen, p);
            }
        }
    }
    class RoundPanel : FlowLayoutPanel
    {
        public int Radius = 8; public Color Edge = Color.Black, Border = Color.Empty;
        public RoundPanel() { SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.UserPaint, true); }
        protected override void OnPaintBackground(PaintEventArgs e) { Round.Paint(this, e, Radius, Edge, Border); }
    }
    class RoundBox : Panel
    {
        public int Radius = 8; public Color Edge = Color.Black, Border = Color.Empty;
        public RoundBox() { SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.UserPaint, true); }
        protected override void OnPaintBackground(PaintEventArgs e) { Round.Paint(this, e, Radius, Edge, Border); }
    }
}
