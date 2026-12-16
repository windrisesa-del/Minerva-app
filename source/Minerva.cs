using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("Minerva")]
[assembly: AssemblyDescription("Minerva Windows desktop application")]
[assembly: AssemblyProduct("Minerva")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]
#if APP_WINDOW_TITLEBAR
[assembly: System.Runtime.Versioning.SupportedOSPlatform("windows10.0.19041.0")]
#endif

internal static class Program
{
#if APP_WINDOW_TITLEBAR
    private const string InstanceName = @"Local\Minerva.Desktop.WinUIPreview";
#else
    private const string InstanceName = @"Local\Minerva.Desktop";
#endif

    [STAThread]
    private static void Main()
    {
        bool firstInstance;
        string directory = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).ToUpperInvariant();
        string installation;
        using (var hash = SHA256.Create())
            installation = Convert.ToBase64String(hash.ComputeHash(Encoding.UTF8.GetBytes(directory))).Replace('/', '_');
        using (var instance = new Mutex(true, InstanceName + "." + installation, out firstInstance))
        {
            if (!firstInstance) return;
#if APP_WINDOW_TITLEBAR
            Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
#endif
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
#if APP_WINDOW_TITLEBAR
            // The WinForms UI thread owns the message loop for AppWindow's title-bar input.
            var dispatcher = Microsoft.UI.Dispatching.DispatcherQueueController.CreateOnCurrentThread();
            try { Application.Run(new MinervaWindow()); }
            finally { dispatcher.ShutdownQueue(); }
#else
            Application.Run(new MinervaWindow());
#endif
        }
    }
}

internal sealed partial class MinervaWindow : Form
{
#if APP_WINDOW_TITLEBAR
    private const string WebViewProfile = "WebView2 WinUI Preview";
#else
    private const string WebViewProfile = "WebView2";
#endif
    private static readonly Uri Home = new Uri("http://127.0.0.1:30142/");
    private static string PortableDirectory
    {
        get
        {
            string appDirectory = AppDomain.CurrentDomain.BaseDirectory;
#if APP_WINDOW_TITLEBAR
            if (!Directory.Exists(Path.Combine(appDirectory, "local")))
                appDirectory = Path.GetFullPath(Path.Combine(appDirectory, ".."));
#endif
            return Path.Combine(appDirectory, "local");
        }
    }
    private static readonly Uri SplashPage = new Uri(Home, "/api/__minerva_desktop_startup__");
    private static readonly Color Background = Color.FromArgb(250, 249, 245);
    private static readonly Color TextColor = Color.FromArgb(23, 22, 19);
    private static readonly Color DarkBackground = Color.FromArgb(24, 23, 21);
    private static readonly Color DarkTextColor = Color.FromArgb(247, 242, 233);
    private const int FrameBorderColor = 34;
    private const int FrameCaptionColor = 35;
    private const int DefaultFrameColor = -1;
    private const int NoFrameBorderColor = -2; // DWMWA_COLOR_NONE
    private WebView2 browser;
    private readonly TableLayoutPanel startupError = new TableLayoutPanel();
    private readonly Label status = new Label();
    private readonly Button retry = new Button();
    private CoreWebView2Environment environment;
    private TaskCompletionSource<bool> workspaceReady;
    private Panel startupSplashHost;
    private bool starting;
    private bool workspaceFailed;
    private Uri workspaceLocation = Home;
    private bool darkFrame;
    private bool startupDarkFrame;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

    public MinervaWindow()
    {
        Text = "Minerva";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(1200, 800);
        MinimumSize = new Size(700, 500);
        BackColor = Background;

        workspace.Dock = DockStyle.Fill;
        Controls.Add(workspace);
        startupError.Dock = DockStyle.Fill;
        startupError.AutoScroll = true;
        startupError.Padding = new Padding(28);
        startupError.ColumnCount = 1;
        startupError.RowCount = 4;
        startupError.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        startupError.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        startupError.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        startupError.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        startupError.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        status.AutoSize = true;
        status.UseMnemonic = false;
        status.MaximumSize = new Size(560, 0);
        status.Anchor = AnchorStyles.None;
        status.Margin = new Padding(0, 10, 0, 10);
        status.TextAlign = ContentAlignment.MiddleCenter;
        status.ForeColor = Color.FromArgb(104, 101, 95);
        status.Font = new Font("Microsoft YaHei UI", 10);
        retry.AutoSize = true;
        retry.Anchor = AnchorStyles.None;
        retry.Text = "重试";
        retry.Click += async (sender, args) => await StartAsync();
        startupError.Controls.Add(status, 0, 1);
        startupError.Controls.Add(retry, 0, 2);
        startupError.Visible = false;
        workspace.Controls.Add(startupError);
        InitializeTitleBar();
        Shown += async (sender, args) => await StartAsync();
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
#if APP_WINDOW_TITLEBAR
        InitializeSystemTitleBar();
#else
        RefreshNativeFrame();
#endif
        LayoutTitleBar(GetDpiForWindow(Handle));
        ApplyFrameColors();
    }

    protected override void OnActivated(EventArgs e)
    {
        base.OnActivated(e);
        ApplyNativeFrameColors();
    }

    protected override void OnDeactivate(EventArgs e)
    {
        base.OnDeactivate(e);
        ApplyNativeFrameColors();
    }

    private void ApplyFrameColors()
    {
        if (!IsHandleCreated) return;
        ApplyNativeFrameColors();
        ApplyTitleBarColors();
    }

    private void ApplyNativeFrameColors()
    {
        if (!IsHandleCreated) return;
        bool highContrast = SystemInformation.HighContrast;
#if APP_WINDOW_TITLEBAR
        int borderColor = highContrast ? DefaultFrameColor : NoFrameBorderColor;
#else
        int captionColor = highContrast ? DefaultFrameColor : ColorTranslator.ToWin32(CaptionBackground);
        // A native outline would stay visible above the WebView's modal backdrop.
        int borderColor = webCaptionActive && !highContrast ? NoFrameBorderColor : captionColor;
        DwmSetWindowAttribute(Handle, FrameCaptionColor, ref captionColor, sizeof(int));
#endif
        DwmSetWindowAttribute(Handle, FrameBorderColor, ref borderColor, sizeof(int));
    }

    private async Task StartAsync()
    {
        if (starting) return;
        starting = true;
        workspaceFailed = false;
#if !APP_WINDOW_TITLEBAR
        workspaceWebCaptionReady = false;
#endif
        ResetNavigationButtons();
        ShowStartupStatus("正在启动 Minerva…", canRetry: false);
        try
        {
            if (browser != null)
            {
                var previousBrowser = browser;
                browser = null;
                previousBrowser.Dispose();
            }
            if (environment == null)
            {
                string runtime = Path.Combine(PortableDirectory, "runtime");
                string webViewRuntime = Path.Combine(runtime, "webview2");
                string profile = Path.Combine(runtime, "profiles", WebViewProfile);
                environment = await CoreWebView2Environment.CreateAsync(webViewRuntime, profile);
            }
            if (IsDisposed) return;
            var splashFinished = NewSignal();
            var splashStartup = StartSplashAsync(splashFinished);
            await StartLocalServicesAsync();
            if (IsDisposed) return;

            browser = new WebView2
            {
                Dock = DockStyle.Fill,
                DefaultBackgroundColor = darkFrame ? DarkBackground : Background,
                Visible = false
            };
            workspace.Controls.Add(browser);
            await browser.EnsureCoreWebView2Async(environment);
            if (IsDisposed) return;
            await ConfigureBrowserAsync();
            if (IsDisposed || workspaceFailed) return;

            workspaceReady = NewSignal();
            browser.Show();
            browser.CoreWebView2.Navigate(workspaceLocation.AbsoluteUri);
            await WaitForAsync(workspaceReady.Task, 180000, "等待 Minerva 工作台加载超时，请重试。");
            if (IsDisposed || workspaceFailed) return;

            if (splashStartup.Status == TaskStatus.RanToCompletion && splashStartup.Result != null
                && !splashFinished.Task.IsCompleted && WindowState != FormWindowState.Minimized)
                await RevealSplashAsync(splashStartup.Result, splashFinished.Task);
            if (!IsDisposed && !workspaceFailed)
            {
                startupError.Hide();
                browser.BringToFront();
                LayoutCaptionButtons();
                RememberWorkspaceLocation(browser.Source);
                browser.Focus();
            }
        }
        catch (Exception error)
        {
            if (!IsDisposed)
            {
                if (startupSplashHost != null)
                {
                    darkFrame = startupDarkFrame;
                    workspaceCaption = startupCaption;
                    workspaceCaptionForeground = Color.Empty;
                }
                ShowError(error.Message);
            }
        }
        finally
        {
            workspaceReady = null;
            starting = false;
            DismissSplash();
            if (!IsDisposed)
            {
                UpdateNavigationButtons();
                if (workspaceFailed)
                {
                    retry.Enabled = true;
                    retry.Focus();
                }
            }
        }
    }

    private static TaskCompletionSource<bool> NewSignal()
    {
        return new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    private async Task<WebView2> StartSplashAsync(TaskCompletionSource<bool> finished)
    {
        var splash = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.Transparent };
        var host = new Panel { Dock = DockStyle.Fill, Padding = new Padding(0, titleBar.Height, 0, 0) };
        try
        {
            startupDarkFrame = darkFrame;
            startupSplashHost = host;
            host.Controls.Add(splash);
            workspace.Controls.Add(host);
            host.BringToFront();
            await WaitForAsync(splash.EnsureCoreWebView2Async(environment), 5000, "启动动画初始化超时。");
            if (host.IsDisposed) return null;

            var ready = NewSignal();
            ConfigureSplash(host, splash.CoreWebView2, ready, finished);
            splash.CoreWebView2.Navigate(SplashPage.AbsoluteUri);
            await WaitForAsync(ready.Task, 5000, "等待启动动画超时。");
            if (!await ready.Task)
                throw new InvalidOperationException("无法加载 Minerva 启动动画。");
            if (!host.IsDisposed) return splash;
        }
        catch (Exception error)
        {
            Trace.TraceWarning("Minerva startup splash: {0}", error.Message);
            if (startupSplashHost == host && !IsDisposed) DismissSplash();
        }
        return null;
    }

    private static async Task RevealSplashAsync(WebView2 splash, Task finished)
    {
        try
        {
            splash.CoreWebView2.PostWebMessageAsString("minerva:reveal");
            await WaitForAsync(finished, 4000, "启动动画过渡超时。");
        }
        catch (Exception error)
        {
            Trace.TraceWarning("Minerva startup transition: {0}", error.Message);
        }
    }

    private void DismissSplash()
    {
        var host = startupSplashHost;
        startupSplashHost = null;
        startupCaption = Color.Empty;
        if (host != null) host.Dispose();
        if (!IsDisposed)
        {
#if !APP_WINDOW_TITLEBAR
            LayoutCaptionButtons();
#endif
            ApplyFrameColors();
        }
    }

    private void ConfigureSplash(Panel host, CoreWebView2 engine, TaskCompletionSource<bool> ready, TaskCompletionSource<bool> finished)
    {
        var assembly = Assembly.GetExecutingAssembly();
        byte[] page;
        using (var stream = assembly.GetManifestResourceStream("Minerva.Startup.html"))
        using (var reader = new StreamReader(stream))
            page = Encoding.UTF8.GetBytes(reader.ReadToEnd());

        engine.Settings.IsStatusBarEnabled = false;
        engine.Settings.AreHostObjectsAllowed = false;
        engine.Settings.AreBrowserAcceleratorKeysEnabled = false;
        engine.Settings.AreDefaultContextMenusEnabled = false;
        engine.AddWebResourceRequestedFilter(SplashPage.AbsoluteUri, CoreWebView2WebResourceContext.Document,
            CoreWebView2WebResourceRequestSourceKinds.Document);
        engine.WebResourceRequested += (sender, args) =>
        {
            if (args.Request.Uri != SplashPage.AbsoluteUri || args.Request.Method != "GET") return;
            args.Response = engine.Environment.CreateWebResourceResponse(new MemoryStream(page, false), 200, "OK",
                "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\n" +
                "Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'\r\n");
        };
        engine.NavigationStarting += (sender, args) => args.Cancel = args.Uri != SplashPage.AbsoluteUri;
        engine.NavigationCompleted += (sender, args) =>
        {
            if (!args.IsSuccess || args.HttpStatusCode >= 400)
                ready.TrySetResult(false);
        };
        engine.ProcessFailed += (sender, args) =>
        {
            if (!RequiresWebViewRecovery(args.ProcessFailedKind)) return;
            ready.TrySetResult(false);
            finished.TrySetResult(false);
        };
        engine.WebMessageReceived += (sender, args) =>
        {
            if (startupSplashHost != host || args.Source != SplashPage.AbsoluteUri) return;
            string message = args.WebMessageAsJson;
            if (message == "\"minerva:splash-ready\"") ready.TrySetResult(true);
            else if (message == "\"minerva:splash-finished\"") finished.TrySetResult(true);
            else if (!UpdateTitleBarMessage(message, startup: true)) UpdateFrameTheme(message, startup: true);
        };
    }

    private static async Task WaitForAsync(Task task, int timeout, string errorMessage)
    {
        using (var cancellation = new CancellationTokenSource())
        {
            var deadline = Task.Delay(timeout, cancellation.Token);
            if (await Task.WhenAny(task, deadline) != task) throw new TimeoutException(errorMessage);
            cancellation.Cancel();
            await task;
        }
    }

    private void UpdateFrameTheme(string message, bool startup = false)
    {
        bool dark;
        if (message == "\"minerva-frame:dark\"") dark = true;
        else if (message == "\"minerva-frame:light\"") dark = false;
        else return;
        if (startup) startupDarkFrame = dark;
        else darkFrame = dark;
        if ((startupSplashHost != null) == startup) ApplyFrameColors();
    }

    private async Task ConfigureBrowserAsync()
    {
        var view = browser;
        var engine = view.CoreWebView2;
        string webCaptionFlag = "";
        try
        {
            engine.Settings.IsNonClientRegionSupportEnabled = true;
#if !APP_WINDOW_TITLEBAR
            webCaptionFlag = "window.__minervaWebCaption = true;";
#endif
        }
        catch (NotImplementedException) { /* Older runtimes still support dragging the native left strip. */ }
        engine.Settings.IsStatusBarEnabled = false;
        engine.Settings.AreHostObjectsAllowed = false;
        engine.WebMessageReceived += (sender, args) =>
        {
            Uri source;
            if (view != browser || workspaceFailed || !Uri.TryCreate(args.Source, UriKind.Absolute, out source) || !IsMinerva(source)) return;
            string message = args.WebMessageAsJson;
#if !APP_WINDOW_TITLEBAR
            if (HandleWebCaptionMessage(message)) return;
#endif
            if (message == "\"minerva:startup-ready\"") { if (workspaceReady != null) workspaceReady.TrySetResult(true); }
            else if (!UpdateTitleBarMessage(message)) UpdateFrameTheme(message);
        };
        engine.NavigationStarting += (sender, args) =>
        {
            Uri target;
            if (Uri.TryCreate(args.Uri, UriKind.Absolute, out target) && IsMinerva(target))
            {
                ResetNavigationButtons();
                return;
            }
            args.Cancel = true;
            if (workspaceReady != null && workspaceReady.TrySetException(
                new InvalidOperationException("Minerva 本地服务重定向到了其他地址。请检查本地服务后重试。"))) return;
            if (args.IsUserInitiated) OpenExternal(args.Uri);
        };
        engine.NewWindowRequested += (sender, args) =>
        {
            args.Handled = true;
            if (args.IsUserInitiated) OpenExternal(args.Uri);
        };
        engine.ProcessFailed += (sender, args) =>
        {
            if (view != browser || !RequiresWebViewRecovery(args.ProcessFailedKind)) return;
            if (args.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
                environment = null;
            HandleWorkspaceFailure("Minerva 页面进程已退出。请重试以恢复工作台。");
        };
        engine.SourceChanged += (sender, args) =>
        {
            if (view != browser) return;
#if !APP_WINDOW_TITLEBAR
            if (args.IsNewDocument && workspaceWebCaptionReady)
            {
                workspaceWebCaptionReady = false;
                LayoutCaptionButtons();
            }
#endif
            if (!starting && !workspaceFailed && !args.IsNewDocument)
                RememberWorkspaceLocation(view.Source);
        };
        engine.NavigationCompleted += (sender, args) =>
        {
            if (view != browser) return;
            if (args.IsSuccess && args.HttpStatusCode < 400)
            {
                if (!starting && !workspaceFailed) RememberWorkspaceLocation(view.Source);
                return;
            }
            if (args.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                HandleWorkspaceFailure("无法打开 Minerva 本地服务。请重试。");
        };
        engine.DOMContentLoaded += (sender, args) => PublishTitleBarMetrics(view, engine);
        view.ZoomFactorChanged += (sender, args) => PublishTitleBarMetrics(view, engine);
        await engine.AddScriptToExecuteOnDocumentCreatedAsync(@"
            (() => {
                if (window !== window.top || location.origin !== 'http://127.0.0.1:30142') return;
                window.__minervaNativeNavigation = true;
                window.__minervaUnifiedTitleBar = true;
                window.__minervaCaptionForeground = true;
                " + webCaptionFlag + @"
                try { sessionStorage.setItem('minerva-startup-seen', '1'); } catch (_) {}
                window.addEventListener('minerva:startup-ready', () => {
                    window.chrome.webview.postMessage('minerva:startup-ready');
                }, { once: true });
                const watchWindow = () => {
                    const root = document.documentElement;
                    const setInsets = (height, left, right) => {
                        root.style.setProperty('--desktop-titlebar-height', height + 'px');
                        root.style.setProperty('--desktop-titlebar-left', left + 'px');
                        root.style.setProperty('--desktop-titlebar-right', right + 'px');
                    };
                    window.chrome.webview.addEventListener('message', ({ data }) => {
                        const prefix = 'minerva-titlebar:metrics:';
                        if (typeof data !== 'string' || !data.startsWith(prefix)) return;
                        const metrics = data.slice(prefix.length).split(':').map(Number);
                        if (metrics.length !== 3 && metrics.length !== 5) return;
                        const [height, left, right, grip, maximized] = metrics;
                        if (![height, left, right].every(value => Number.isFinite(value) && value > 0)) return;
                        setInsets(height, left, right);
                        if (Number.isFinite(grip) && grip >= 0 && (maximized === 0 || maximized === 1)) {
                            root.style.setProperty('--desktop-titlebar-grip', grip + 'px');
                            window.__minervaWindowMaximized = maximized === 1;
                            window.dispatchEvent(new Event('minerva-window-state'));
                        }
                    });
                    setInsets(" + TitleHeight + ", " + CaptionLeftInset + ", " + CaptionRightInset + @");
                    if (window.__minervaWebCaption) root.style.setProperty('--desktop-titlebar-grip', '" + TopResizeGripHeight + @"px');
                    const publish = () => window.chrome.webview.postMessage(
                        root.classList.contains('dark') ? 'minerva-frame:dark' : 'minerva-frame:light'
                    );
                    new MutationObserver(publish).observe(root, { attributes: true, attributeFilter: ['class'] });
                    publish();
                };
                if (document.documentElement) watchWindow();
                else document.addEventListener('DOMContentLoaded', watchWindow, { once: true });
            })();
        ");
    }

    private static bool RequiresWebViewRecovery(CoreWebView2ProcessFailedKind kind)
    {
        return kind == CoreWebView2ProcessFailedKind.BrowserProcessExited
            || kind == CoreWebView2ProcessFailedKind.RenderProcessExited;
    }

    private void PublishTitleBarMetrics(WebView2 view, CoreWebView2 engine)
    {
        Uri source;
        if (view != browser || !Uri.TryCreate(engine.Source, UriKind.Absolute, out source) || !IsMinerva(source)) return;
        double height = TitleHeight;
        double left = CaptionLeftInset;
        double right = CaptionRightInset;
#if APP_WINDOW_TITLEBAR
        double scale = captionScale / 96d;
        height = titleBar.Height / scale;
        left = titleBar.Width / scale + CaptionLayoutGap;
        if (systemWindow != null && systemWindow.TitleBar.RightInset > 0)
            right = systemWindow.TitleBar.RightInset / scale + CaptionLayoutGap;
#endif
        double zoom = view.ZoomFactor;
#if APP_WINDOW_TITLEBAR
        engine.PostWebMessageAsString(string.Format(CultureInfo.InvariantCulture,
            "minerva-titlebar:metrics:{0:0.###}:{1:0.###}:{2:0.###}", height / zoom, left / zoom, right / zoom));
#else
        double grip = topResizeHeight * 96d / captionScale;
        engine.PostWebMessageAsString(string.Format(CultureInfo.InvariantCulture,
            "minerva-titlebar:metrics:{0:0.###}:{1:0.###}:{2:0.###}:{3:0.###}:{4}",
            height / zoom, left / zoom, right / zoom, grip / zoom, WindowState == FormWindowState.Maximized ? 1 : 0));
#endif
    }

    private void RememberWorkspaceLocation(Uri target)
    {
        if (target != null && IsMinerva(target) && target.AbsolutePath == Home.AbsolutePath)
            workspaceLocation = target;
    }

    private void HandleWorkspaceFailure(string message)
    {
        if (workspaceReady != null && workspaceReady.TrySetException(new InvalidOperationException(message))) return;
        ShowError(message);
    }

    private static bool IsMinerva(Uri uri)
    {
        return uri.Scheme == Home.Scheme && uri.Host == Home.Host && uri.Port == Home.Port;
    }

    private void OpenExternal(string address)
    {
        Uri target;
        if (!Uri.TryCreate(address, UriKind.Absolute, out target)
            || (target.Scheme != Uri.UriSchemeHttp && target.Scheme != Uri.UriSchemeHttps)) return;
        try { Process.Start(new ProcessStartInfo(target.AbsoluteUri) { UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception)
        {
            MessageBox.Show(this, "无法用默认浏览器打开此链接。", "Minerva",
                MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
    }

    private void ShowError(string message)
    {
        workspaceFailed = true;
        UpdateNavigationButtons();
        if (browser != null) browser.Hide();
        ShowStartupStatus(message, canRetry: true);
    }

    private void ShowStartupStatus(string message, bool canRetry)
    {
        status.Text = message;
        status.ForeColor = SystemInformation.HighContrast ? SystemColors.WindowText : (darkFrame ? DarkTextColor : TextColor);
        retry.Enabled = canRetry && !starting;
        retry.Visible = canRetry;
        startupError.Show();
        startupError.BringToFront();
        LayoutCaptionButtons();
        if (retry.Enabled) retry.Focus();
    }

    private static async Task StartLocalServicesAsync()
    {
        string script = Path.Combine(PortableDirectory, "minerva-start.ps1");
        if (!File.Exists(script))
            throw new FileNotFoundException("找不到 Minerva 启动脚本。请确认 Minerva.exe 与 local 文件夹放在一起。", script);

        string powershell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
        var startInfo = new ProcessStartInfo(powershell) {
            Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + script + "\"",
            WorkingDirectory = Path.GetDirectoryName(script),
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        using (var process = Process.Start(startInfo))
        {
            var diagnostics = new StringBuilder();
            var outputClosed = NewSignal();
            var errorClosed = NewSignal();
            const int diagnosticLimit = 1600;
            DataReceivedEventHandler collect = (sender, args) => {
                if (args.Data == null) return;
                lock (diagnostics)
                {
                    diagnostics.AppendLine(args.Data);
                    if (diagnostics.Length > diagnosticLimit)
                        diagnostics.Remove(0, diagnostics.Length - diagnosticLimit);
                }
            };
            process.OutputDataReceived += (sender, args) =>
            {
                if (args.Data == null) outputClosed.TrySetResult(true);
                else collect(sender, args);
            };
            process.ErrorDataReceived += (sender, args) =>
            {
                if (args.Data == null) errorClosed.TrySetResult(true);
                else collect(sender, args);
            };
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            // The long-lived services may inherit the launcher's output handles.
            if (!await Task.Run(() => process.WaitForExit(650000)))
                throw new TimeoutException("等待 Minerva 本地服务启动超时。");
            if (process.ExitCode != 0)
            {
                await Task.WhenAny(Task.WhenAll(outputClosed.Task, errorClosed.Task), Task.Delay(750));
                lock (diagnostics)
                    throw new InvalidOperationException("Minerva 服务启动失败（退出码 " + process.ExitCode + "）。\n"
                        + diagnostics.ToString().Trim());
            }
        }
    }
}
