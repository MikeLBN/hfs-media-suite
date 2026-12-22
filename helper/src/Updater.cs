// The helper updates itself from the server. media-suite carries the newest MediaSuiteHelper.exe; the media and music pages
// offer it when the helper running here is older. A click asks the helper (a hfsmedia://update link, or through this
// PC's address the helper itself) to fetch it, swap it in for its own .exe and start again. Nothing to install by hand.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading;

namespace MediaSuiteHelper
{
    static class Updater
    {
        public const string RemotePath = "/~/media-suite/MediaSuiteHelper.exe";

        public static Version Current { get { return Assembly.GetExecutingAssembly().GetName().Version; } }

        // the helper the server carries, saved next to the log; null when it isn't newer than this one
        public static string Fetch(HfsClient client, out Version got)
        {
            var dir = Path.Combine(Log.Folder, "update");
            Directory.CreateDirectory(dir);
            var file = Path.Combine(dir, "MediaSuiteHelper.exe");
            if (File.Exists(file)) File.Delete(file);
            client.Download(RemotePath, file);
            got = Check(file);
            return got > Current ? file : null;
        }

        // the version of a downloaded helper; throws when the file isn't one
        public static Version Check(string file)
        {
            AssemblyName name;
            try { name = AssemblyName.GetAssemblyName(file); }
            catch (Exception) { throw new InvalidDataException("The server didn't send a helper program."); }
            if (!string.Equals(name.Name, "MediaSuiteHelper", StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("The server didn't send the Media Suite helper.");
            return name.Version;
        }

        // the running .exe can be renamed but not overwritten: it steps aside as .old, the new one takes its name
        public static void Swap(string newFile, string exe)
        {
            var old = exe + ".old";
            try { if (File.Exists(old)) File.Delete(old); } catch (Exception) { }
            try { File.Move(exe, old); }
            catch (UnauthorizedAccessException) { throw new IOException("Windows doesn't let the helper change its own folder (" + Path.GetDirectoryName(exe) + ")."); }
            try { File.Copy(newFile, exe); }
            catch (Exception) { try { File.Move(old, exe); } catch (Exception) { } throw; }
        }

        // the new copy waits for this one to close, then takes over (after an update, or to use new ports)
        public static void Restart(string exe, bool updated)
        {
            var psi = new ProcessStartInfo(exe, (updated ? "--updated " : "--restarted ") + Process.GetCurrentProcess().Id) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(exe) };
            Process.Start(psi);
        }

        // in the new copy: wait for the old one, then clear what it left behind
        public static void AfterUpdate(string[] args, string exe)
        {
            for (int i = 0; i + 1 < args.Length; i++)
            {
                int pid;
                if ((args[i] == "--updated" || args[i] == "--restarted") && int.TryParse(args[i + 1], out pid))
                    try { using (var p = Process.GetProcessById(pid)) p.WaitForExit(20000); } catch (Exception) { }
            }
            var old = exe + ".old";
            for (int i = 0; i < 10 && File.Exists(old); i++)
            {
                try { File.Delete(old); } catch (Exception) { Thread.Sleep(300); }
            }
        }

        public static bool JustUpdated(string[] args) { return Array.IndexOf(args, "--updated") >= 0; }
        public static bool JustRestarted(string[] args) { return Array.IndexOf(args, "--restarted") >= 0; }
    }
}
