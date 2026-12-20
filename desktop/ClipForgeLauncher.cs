using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Threading;
using System.Windows.Forms;

namespace ClipForgeLauncher
{
    internal static class Program
    {
        private const string AppUrl = "http://127.0.0.1:8787";
        private static string _root;
        private static string _logPath;
        private static Process _server;
        private static bool _ownsServer;
        private static NotifyIcon _tray;
        private static Mutex _mutex;
        private static bool _shuttingDown;
        private static readonly object LogLock = new object();

        [STAThread]
        private static void Main(string[] args)
        {
            bool createdNew;
            _mutex = new Mutex(true, "ClipForge.Desktop.Launcher", out createdNew);
            if (!createdNew)
            {
                OpenBrowser();
                return;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.ApplicationExit += delegate { Shutdown(); };

            _root = FindRoot();
            if (_root == null)
            {
                MessageBox.Show(
                    "ClipForge.exe must stay inside the ClipForge project folder.\n\n" +
                    "The folder must contain server\\dist\\index.js and client\\dist\\index.html.",
                    "ClipForge",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                return;
            }

            Directory.CreateDirectory(Path.Combine(_root, "logs"));
            _logPath = Path.Combine(_root, "logs", "desktop-server.log");

            bool smoke = HasArg(args, "--smoke");
            bool noBrowser = HasArg(args, "--no-browser");

            if (!EnsureServer())
            {
                if (!smoke)
                {
                    MessageBox.Show(
                        "ClipForge could not start its local server.\n\n" +
                        "Make sure the complete ClipForge folder was extracted and nothing was moved out of it.\n" +
                        "For source checkouts, run 'npm run build' first.\n\n" +
                        "Log file:\n" + _logPath,
                        "ClipForge",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                }
                Shutdown();
                Environment.Exit(1);
                return;
            }

            if (smoke)
            {
                AppendLog("SMOKE: server is healthy");
                Shutdown();
                Environment.Exit(0);
                return;
            }

            CreateTray();
            if (!noBrowser) OpenBrowser();
            Application.Run();
        }

        private static bool HasArg(string[] args, string value)
        {
            if (args == null) return false;
            foreach (string arg in args)
            {
                if (string.Equals(arg, value, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static string FindRoot()
        {
            string dir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
            for (int i = 0; i < 4 && !string.IsNullOrEmpty(dir); i++)
            {
                if (File.Exists(Path.Combine(dir, "server", "dist", "index.js")) &&
                    File.Exists(Path.Combine(dir, "client", "dist", "index.html")))
                {
                    return dir;
                }
                DirectoryInfo parent = Directory.GetParent(dir);
                if (parent == null) break;
                dir = parent.FullName;
            }
            return null;
        }

        private static bool EnsureServer()
        {
            if (IsHealthy()) return true;

            string node = FindNode();
            if (node == null)
            {
                AppendLog("node.exe was not found on PATH.");
                return false;
            }

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = node;
            psi.Arguments = "\"server\\dist\\index.js\"";
            psi.WorkingDirectory = _root;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.EnvironmentVariables["NODE_ENV"] = "production";
            psi.EnvironmentVariables["PORT"] = "8787";
            psi.EnvironmentVariables["STORAGE_DIR"] = Path.Combine(_root, "storage");

            // Prefer tools bundled with a portable build, then fall back to PATH / .env.
            string binDir = Path.Combine(_root, "bin");
            string runtimeDir = Path.Combine(_root, "runtime");
            string ffmpeg = Path.Combine(binDir, "ffmpeg.exe");
            string ffprobe = Path.Combine(binDir, "ffprobe.exe");
            string ytdlp = Path.Combine(binDir, "yt-dlp.exe");
            if (File.Exists(ffmpeg)) psi.EnvironmentVariables["FFMPEG_PATH"] = ffmpeg;
            if (File.Exists(ffprobe)) psi.EnvironmentVariables["FFPROBE_PATH"] = ffprobe;
            if (File.Exists(ytdlp)) psi.EnvironmentVariables["YTDLP_PATH"] = ytdlp;
            string whisperCli = Path.Combine(binDir, "whisper", "whisper-cli.exe");
            string whisperModel = Path.Combine(_root, "models", "ggml-base.bin");
            if (File.Exists(whisperCli)) psi.EnvironmentVariables["WHISPER_CLI_PATH"] = whisperCli;
            if (File.Exists(whisperModel)) psi.EnvironmentVariables["WHISPER_MODEL_PATH"] = whisperModel;
            string llamaServer = Path.Combine(binDir, "llama", "llama-server.exe");
            string llamaModel = Path.Combine(_root, "models", "qwen2.5-1.5b-instruct-q4_k_m.gguf");
            if (File.Exists(llamaServer)) psi.EnvironmentVariables["LOCAL_LLM_SERVER_PATH"] = llamaServer;
            if (File.Exists(llamaModel)) psi.EnvironmentVariables["LOCAL_LLM_MODEL_PATH"] = llamaModel;
            string existingPath = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
            psi.EnvironmentVariables["PATH"] = binDir + ";" + runtimeDir + ";" + existingPath;

            try
            {
                _server = new Process();
                _server.StartInfo = psi;
                _server.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data != null) AppendLog(e.Data);
                };
                _server.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data != null) AppendLog(e.Data);
                };
                _server.Start();
                _ownsServer = true;
                _server.BeginOutputReadLine();
                _server.BeginErrorReadLine();
            }
            catch (Exception ex)
            {
                AppendLog("Failed to start node: " + ex.Message);
                return false;
            }

            for (int i = 0; i < 80; i++)
            {
                if (IsHealthy()) return true;
                if (_server.HasExited)
                {
                    AppendLog("Server exited with code " + _server.ExitCode);
                    return false;
                }
                Thread.Sleep(500);
            }

            AppendLog("Timed out waiting for " + AppUrl + "/api/health");
            return false;
        }

        private static string FindNode()
        {
            string bundled = Path.Combine(_root, "runtime", "node.exe");
            if (File.Exists(bundled)) return bundled;

            string path = Environment.GetEnvironmentVariable("PATH");
            if (!string.IsNullOrEmpty(path))
            {
                string[] parts = path.Split(';');
                foreach (string part in parts)
                {
                    if (string.IsNullOrWhiteSpace(part)) continue;
                    try
                    {
                        string candidate = Path.Combine(part.Trim(), "node.exe");
                        if (File.Exists(candidate)) return candidate;
                    }
                    catch
                    {
                    }
                }
            }

            string programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string fallback = Path.Combine(programFiles, "nodejs", "node.exe");
            return File.Exists(fallback) ? fallback : null;
        }

        private static bool IsHealthy()
        {
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(AppUrl + "/api/health");
                request.Timeout = 1500;
                request.ReadWriteTimeout = 1500;
                request.Proxy = null;
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                using (StreamReader reader = new StreamReader(response.GetResponseStream()))
                {
                    string body = reader.ReadToEnd();
                    return body.IndexOf("\"ok\":true", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch
            {
                return false;
            }
        }

        private static void CreateTray()
        {
            _tray = new NotifyIcon();
            try
            {
                _tray.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
            }
            if (_tray.Icon == null) _tray.Icon = SystemIcons.Application;
            _tray.Text = "ClipForge";

            ContextMenuStrip menu = new ContextMenuStrip();
            menu.Items.Add("Open ClipForge", null, delegate { OpenBrowser(); });
            menu.Items.Add("Open exports folder", null, delegate
            {
                OpenFolder(Path.Combine(_root, "storage", "clips"));
            });
            menu.Items.Add("Open server log", null, delegate
            {
                OpenFile(_logPath);
            });
            menu.Items.Add("Edit settings (.env)", null, delegate
            {
                OpenSettingsFile();
            });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(_ownsServer ? "Stop server and exit" : "Exit", null, delegate
            {
                Application.Exit();
            });

            _tray.ContextMenuStrip = menu;
            _tray.DoubleClick += delegate { OpenBrowser(); };
            _tray.Visible = true;
        }

        private static void OpenBrowser()
        {
            try
            {
                string browser = FindChromium();
                if (browser != null)
                {
                    string profile = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "ClipForge",
                        "browser");
                    Directory.CreateDirectory(profile);

                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = browser;
                    psi.Arguments = "--app=" + AppUrl + " --window-size=1440,900 --user-data-dir=\"" + profile + "\"";
                    psi.UseShellExecute = false;
                    Process.Start(psi);
                    return;
                }

                Process.Start(AppUrl);
            }
            catch (Exception ex)
            {
                AppendLog("Could not open browser: " + ex.Message);
            }
        }

        private static string FindChromium()
        {
            string programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string programFilesX86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

            string[] candidates = new string[]
            {
                Path.Combine(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(localAppData, "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(programFiles, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
                Path.Combine(localAppData, "BraveSoftware", "Brave-Browser", "Application", "brave.exe")
            };

            foreach (string candidate in candidates)
            {
                if (File.Exists(candidate)) return candidate;
            }
            return null;
        }

        private static void OpenFolder(string folder)
        {
            try
            {
                Directory.CreateDirectory(folder);
                Process.Start("explorer.exe", "\"" + folder + "\"");
            }
            catch (Exception ex)
            {
                AppendLog("Could not open folder: " + ex.Message);
            }
        }

        private static void OpenFile(string file)
        {
            try
            {
                if (File.Exists(file)) Process.Start("notepad.exe", "\"" + file + "\"");
            }
            catch (Exception ex)
            {
                AppendLog("Could not open log: " + ex.Message);
            }
        }

        private static void OpenSettingsFile()
        {
            try
            {
                string envPath = Path.Combine(_root, ".env");
                string examplePath = Path.Combine(_root, ".env.example");
                if (!File.Exists(envPath) && File.Exists(examplePath))
                {
                    File.Copy(examplePath, envPath);
                }
                if (!File.Exists(envPath))
                {
                    File.WriteAllText(envPath, "# Optional local settings" + Environment.NewLine + "YOUTUBE_API_KEY=" + Environment.NewLine);
                }
                Process.Start("notepad.exe", "\"" + envPath + "\"");
            }
            catch (Exception ex)
            {
                AppendLog("Could not open settings: " + ex.Message);
            }
        }

        private static void AppendLog(string line)
        {
            lock (LogLock)
            {
                try
                {
                    if (!string.IsNullOrEmpty(_logPath))
                    {
                        File.AppendAllText(
                            _logPath,
                            DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + line + Environment.NewLine);
                    }
                }
                catch
                {
                }
            }
        }

        private static void Shutdown()
        {
            if (_shuttingDown) return;
            _shuttingDown = true;

            if (_tray != null)
            {
                _tray.Visible = false;
                _tray.Dispose();
                _tray = null;
            }

            if (_ownsServer && _server != null)
            {
                try
                {
                    if (!_server.HasExited)
                    {
                        // Kill the whole tree so the built-in AI runtime also stops.
                        try
                        {
                            ProcessStartInfo killInfo = new ProcessStartInfo();
                            killInfo.FileName = "taskkill.exe";
                            killInfo.Arguments = "/PID " + _server.Id + " /T /F";
                            killInfo.UseShellExecute = false;
                            killInfo.CreateNoWindow = true;
                            using (Process kill = Process.Start(killInfo))
                            {
                                if (kill != null) kill.WaitForExit(5000);
                            }
                        }
                        catch
                        {
                        }
                        if (!_server.HasExited)
                        {
                            _server.Kill();
                            _server.WaitForExit(5000);
                        }
                    }
                }
                catch
                {
                }
            }

            if (_mutex != null)
            {
                try
                {
                    _mutex.ReleaseMutex();
                }
                catch
                {
                }
                _mutex.Dispose();
                _mutex = null;
            }
        }
    }
}
