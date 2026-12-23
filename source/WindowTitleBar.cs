using System;
using System.Drawing;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Windows.Forms;
#if APP_WINDOW_TITLEBAR
using Microsoft.UI;
using Microsoft.UI.Input;
using Microsoft.UI.Windowing;
using Windows.Graphics;
#endif

internal sealed partial class MinervaWindow
{
    private const int WsCaption = 0x00C00000;
    private const int WmNcCalcSize = 0x0083;
    private const int WmNcPaint = 0x0085;
    private const int WmNcActivate = 0x0086;
    private const int WmNcLeftButtonDown = 0x00A1;
    private const int WmDpiChanged = 0x02E0;
    private const int HtCaption = 2;
    private const int HtTop = 12;
    private const int HtTopLeft = 13;
    private const int HtTopRight = 14;
    private const int VirtualLeftButton = 0x01;
    private const uint FrameChangedWithoutMoving = 0x0037;
    private const int TitleHeight = 32;
    private const int TopResizeGripHeight = 4;
    private const int CaptionIdentityWidth = 92;
    private const int NavigationButtonWidth = 26;
    private const int WindowButtonWidth = 42;
    private const int CaptionLayoutGap = 6;
    private const int CaptionLeftInset = CaptionIdentityWidth + 2 * NavigationButtonWidth + CaptionLayoutGap;
    private const int CaptionRightInset = 3 * WindowButtonWidth + CaptionLayoutGap;
    private static readonly Color CaptionLightFallback = Color.FromArgb(244, 240, 232);
    private readonly Panel workspace = new Panel();
    private readonly Panel titleBar = new Panel();
    private readonly Button navigateBack = new CaptionNavigationButton();
    private readonly Button navigateForward = new CaptionNavigationButton();
    private readonly ToolTip titleTips = new ToolTip();
    private Color workspaceCaption = Color.Empty;
    private Color workspaceCaptionForeground = Color.Empty;
    private Color startupCaption = Color.Empty;
    private int captionScale = 96;
    private bool canNavigateBack;
    private bool canNavigateForward;
#if APP_WINDOW_TITLEBAR
    private AppWindow systemWindow;
    private InputNonClientPointerSource captionInput;
#else
    private readonly Panel topResizeStrip = new Panel();
    private readonly Panel windowButtons = new Panel();
    private readonly Button minimizeButton = new Button();
    private readonly Button maximizeButton = new Button();
    private readonly Button closeButton = new Button();
    private int topResizeHeight;
    private bool workspaceWebCaptionReady;
    private bool webCaptionActive;
    private FormWindowState lastCaptionWindowState;
#endif

    private sealed class CaptionNavigationButton : Button
    {
        protected override bool ShowFocusCues { get { return false; } }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WindowRect
    {
        public int Left, Top, Right, Bottom;
    }

    [DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(IntPtr window);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsZoomed(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();

    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr window, int message, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int key);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);

    private void RefreshNativeFrame()
    {
        SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, FrameChangedWithoutMoving);
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var parameters = base.CreateParams;
#if !APP_WINDOW_TITLEBAR
            parameters.Style &= ~WsCaption;
#endif
            return parameters;
        }
    }

    private bool CaptionIsDark
    {
        get { return startupSplashHost != null ? startupDarkFrame : darkFrame; }
    }

    private Color CaptionBackground
    {
        get
        {
            Color activeCaption = startupSplashHost != null ? startupCaption : workspaceCaption;
            return activeCaption.IsEmpty ? (CaptionIsDark ? DarkBackground : CaptionLightFallback) : activeCaption;
        }
    }

    private Color CaptionForeground
    {
        get
        {
            if (startupSplashHost == null && !workspaceCaptionForeground.IsEmpty) return workspaceCaptionForeground;
            return CaptionIsDark ? DarkTextColor : TextColor;
        }
    }

    private void InitializeTitleBar()
    {
        titleBar.TabStop = false;
        titleBar.Paint += PaintCaptionIdentity;
        titleBar.MouseDown += (sender, args) =>
        {
            if (args.Button == MouseButtons.Left) BeginWindowDrag(HtCaption);
        };
        InitializeTitleButton(titleBar, navigateBack, "\uE72B", 8f, "后退", () => PostNavigation("minerva-history:back"));
        InitializeTitleButton(titleBar, navigateForward, "\uE72A", 8f, "前进", () => PostNavigation("minerva-history:forward"));
        navigateBack.Enabled = false;
        navigateForward.Enabled = false;
        Controls.Add(titleBar);
        titleBar.BringToFront();
#if !APP_WINDOW_TITLEBAR
        topResizeStrip.TabStop = false;
        topResizeStrip.Cursor = Cursors.SizeNS;
        topResizeStrip.MouseMove += (sender, args) =>
        {
            int edge = TopResizeEdge(args.X);
            topResizeStrip.Cursor = edge == HtTopLeft ? Cursors.SizeNWSE
                : edge == HtTopRight ? Cursors.SizeNESW : Cursors.SizeNS;
        };
        topResizeStrip.MouseDown += (sender, args) =>
        {
            if (args.Button == MouseButtons.Left) BeginWindowDrag(TopResizeEdge(args.X));
        };
        windowButtons.TabStop = false;
        InitializeTitleButton(windowButtons, minimizeButton, "\uE921", 7f, "最小化", () => WindowState = FormWindowState.Minimized);
        InitializeTitleButton(windowButtons, maximizeButton, "\uE922", 7f, "最大化", ToggleMaximize);
        InitializeTitleButton(windowButtons, closeButton, "\uE8BB", 7f, "关闭", Close);
        Controls.Add(windowButtons);
        Controls.Add(topResizeStrip);
        windowButtons.BringToFront();
        topResizeStrip.BringToFront();
        Resize += (sender, args) => UpdateCaptionWindowState();
#endif
        ClientSizeChanged += (sender, args) => LayoutCaptionButtons();
        LayoutTitleBar(96);
    }

    private void InitializeTitleButton(Panel parent, Button button, string glyph, float glyphSize, string label, Action invoke)
    {
        button.Text = glyph;
        button.Font = new Font("Segoe MDL2 Assets", glyphSize);
        button.FlatStyle = FlatStyle.Flat;
        button.FlatAppearance.BorderSize = 0;
        button.Margin = Padding.Empty;
        button.UseVisualStyleBackColor = false;
        button.Click += (sender, args) => invoke();
        SetCaptionLabel(button, label);
        parent.Controls.Add(button);
    }

    private void SetCaptionLabel(Button button, string label)
    {
        button.AccessibleName = label;
        titleTips.SetToolTip(button, label);
    }

    private void PostNavigation(string command)
    {
        if (starting || workspaceFailed || browser == null) return;
        var engine = browser.CoreWebView2;
        if (engine != null) engine.PostWebMessageAsString(command);
    }

    private void ResetNavigationButtons()
    {
        canNavigateBack = false;
        canNavigateForward = false;
        UpdateNavigationButtons();
    }

    private void UpdateNavigationButtons()
    {
        bool workspaceAvailable = !starting && !workspaceFailed;
        navigateBack.Enabled = workspaceAvailable && canNavigateBack;
        navigateForward.Enabled = workspaceAvailable && canNavigateForward;
    }

    private int ScaleCaption(int value) { return value * captionScale / 96; }

    private void LayoutTitleBar(uint dpi)
    {
        captionScale = dpi == 0 ? 96 : (int)dpi;
        LayoutCaptionButtons();
    }

    private void LayoutCaptionButtons()
    {
        int width = ScaleCaption(NavigationButtonWidth);
        int inset = ScaleCaption(CaptionIdentityWidth);
        int height = ScaleCaption(TitleHeight);
        bool webTitleBarVisible = browser != null && browser.Visible && !startupError.Visible;
#if APP_WINDOW_TITLEBAR
        const int top = 0;
        var systemTitleBar = systemWindow == null ? null : systemWindow.TitleBar;
        int rightInset = systemTitleBar == null ? 0 : systemTitleBar.RightInset;
        if (systemTitleBar != null && systemTitleBar.Height > 0) height = systemTitleBar.Height;
#else
        int top = topResizeHeight;
        int systemWidth = ScaleCaption(WindowButtonWidth);
        int rightInset = 3 * systemWidth;
        bool showWebCaption = workspaceWebCaptionReady && webTitleBarVisible && startupSplashHost == null;
        if (webCaptionActive != showWebCaption)
        {
            webCaptionActive = showWebCaption;
            ApplyNativeFrameColors();
        }
        titleBar.Visible = !webCaptionActive;
        windowButtons.Visible = !webCaptionActive;
        topResizeStrip.SetBounds(0, 0, ClientSize.Width, topResizeHeight);
        topResizeStrip.Visible = !webCaptionActive && topResizeHeight > 0;
        workspace.Padding = webCaptionActive ? Padding.Empty : new Padding(0, topResizeHeight, 0, 0);
        windowButtons.SetBounds(ClientSize.Width - rightInset, topResizeHeight, rightInset, height);
        minimizeButton.SetBounds(0, 0, systemWidth, height);
        maximizeButton.SetBounds(systemWidth, 0, systemWidth, height);
        closeButton.SetBounds(2 * systemWidth, 0, systemWidth, height);
#endif
        if (startupSplashHost != null) startupSplashHost.Padding = new Padding(0, height, 0, 0);
        // The splash leaves this row empty. Keep it draggable until the web app bar is shown.
        int navigationWidth = inset + 2 * width;
        int captionWidth = webTitleBarVisible ? navigationWidth : Math.Max(navigationWidth, ClientSize.Width - rightInset);
        titleBar.SetBounds(0, top, captionWidth, height);
        navigateBack.SetBounds(inset, 0, width, height);
        navigateForward.SetBounds(inset + width, 0, width, height);
        titleBar.Invalidate();
#if APP_WINDOW_TITLEBAR
        if (systemTitleBar != null && captionInput != null && WindowState != FormWindowState.Minimized)
        {
            // The WebView handles dragging and interactive controls within its app bar.
            // Keep its input outside the system-reserved caption button area.
            int passthroughWidth = ClientSize.Width - rightInset - systemTitleBar.LeftInset;
            if (webTitleBarVisible && passthroughWidth > 0 && height > 0)
                captionInput.SetRegionRects(NonClientRegionKind.Passthrough,
                    new[] { new RectInt32(systemTitleBar.LeftInset, 0, passthroughWidth, height) });
            else
                captionInput.ClearRegionRects(NonClientRegionKind.Passthrough);
        }
#endif
    }

#if APP_WINDOW_TITLEBAR
    private void InitializeSystemTitleBar()
    {
        systemWindow = AppWindow.GetFromWindowId(Win32Interop.GetWindowIdFromWindow(Handle));
        var systemTitleBar = systemWindow.TitleBar;
        systemTitleBar.ExtendsContentIntoTitleBar = true;
        systemTitleBar.PreferredHeightOption = TitleBarHeightOption.Standard;
        captionInput = InputNonClientPointerSource.GetForWindowId(systemWindow.Id);
    }

    private void ApplySystemCaptionColors(Color foreground, Color hover, bool highContrast)
    {
        var systemTitleBar = systemWindow.TitleBar;
        if (highContrast)
        {
            systemTitleBar.ButtonBackgroundColor = null;
            systemTitleBar.ButtonInactiveBackgroundColor = null;
            systemTitleBar.ButtonForegroundColor = null;
            systemTitleBar.ButtonInactiveForegroundColor = null;
            systemTitleBar.ButtonHoverForegroundColor = null;
            systemTitleBar.ButtonPressedForegroundColor = null;
            systemTitleBar.ButtonHoverBackgroundColor = null;
            systemTitleBar.ButtonPressedBackgroundColor = null;
            return;
        }

        Windows.UI.Color transparent = Windows.UI.Color.FromArgb(0, 0, 0, 0);
        Windows.UI.Color glyph = Windows.UI.Color.FromArgb(255, foreground.R, foreground.G, foreground.B);
        Windows.UI.Color hoverColor = Windows.UI.Color.FromArgb(255, hover.R, hover.G, hover.B);
        systemTitleBar.ButtonBackgroundColor = transparent;
        systemTitleBar.ButtonInactiveBackgroundColor = transparent;
        systemTitleBar.ButtonForegroundColor = glyph;
        systemTitleBar.ButtonInactiveForegroundColor = glyph;
        systemTitleBar.ButtonHoverForegroundColor = glyph;
        systemTitleBar.ButtonPressedForegroundColor = glyph;
        systemTitleBar.ButtonHoverBackgroundColor = hoverColor;
        systemTitleBar.ButtonPressedBackgroundColor = hoverColor;
    }
#endif

    private void PaintCaptionIdentity(object sender, PaintEventArgs args)
    {
        int left = ScaleCaption(10);
        int size = ScaleCaption(13);
        if (Icon != null)
        {
            using (var icon = new Icon(Icon, size, size))
                args.Graphics.DrawIcon(icon, new Rectangle(left, (titleBar.Height - size) / 2, size, size));
        }
        int textLeft = left + size + ScaleCaption(6);
        int textWidth = navigateBack.Left - textLeft - ScaleCaption(4);
        var bounds = new Rectangle(textLeft, 0, textWidth, titleBar.Height);
        using (var font = new Font("Perpetua", ScaleCaption(15), FontStyle.Regular, GraphicsUnit.Pixel))
            TextRenderer.DrawText(args.Graphics, Text, font, bounds, titleBar.ForeColor,
                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.NoPadding);
    }

#if !APP_WINDOW_TITLEBAR
    private void ToggleMaximize()
    {
        WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
    }

    private int TopResizeEdge(int x)
    {
        int corner = ScaleCaption(16);
        if (x < corner) return HtTopLeft;
        if (x >= ClientSize.Width - corner) return HtTopRight;
        return HtTop;
    }

    private bool HandleWebCaptionMessage(string json)
    {
        if (json == "\"minerva-window:ready\"")
        {
            if (!workspaceWebCaptionReady)
            {
                workspaceWebCaptionReady = true;
                LayoutCaptionButtons();
                PublishTitleBarMetrics(browser, browser.CoreWebView2);
            }
            return true;
        }

        if (!webCaptionActive) return false;
        switch (json)
        {
            case "\"minerva-window:minimize\"": WindowState = FormWindowState.Minimized; return true;
            case "\"minerva-window:toggle-maximize\"": ToggleMaximize(); return true;
            case "\"minerva-window:close\"": Close(); return true;
            case "\"minerva-window:resize-top\"":
                if (topResizeHeight > 0)
                    BeginWindowDrag(TopResizeEdge(PointToClient(Cursor.Position).X));
                return true;
            default: return false;
        }
    }
#endif

    private void BeginWindowDrag(int hit)
    {
        if (GetAsyncKeyState(VirtualLeftButton) >= 0) return;
        ReleaseCapture();
        Point pointer = Cursor.Position;
        int coordinates = (pointer.X & 0xffff) | (pointer.Y << 16);
        SendMessage(Handle, WmNcLeftButtonDown, new IntPtr(hit), new IntPtr(coordinates));
    }

#if !APP_WINDOW_TITLEBAR
    private void UpdateCaptionWindowState()
    {
        if (lastCaptionWindowState == WindowState) return;
        lastCaptionWindowState = WindowState;
        bool maximized = WindowState == FormWindowState.Maximized;
        maximizeButton.Text = maximized ? "\uE923" : "\uE922";
        SetCaptionLabel(maximizeButton, maximized ? "还原" : "最大化");
        if (browser != null && browser.CoreWebView2 != null) PublishTitleBarMetrics(browser, browser.CoreWebView2);
    }
#endif

    private void ApplyTitleBarColors()
    {
        bool highContrast = SystemInformation.HighContrast;
        Color background = highContrast ? SystemColors.Window : CaptionBackground;
        Color foreground = highContrast ? SystemColors.WindowText : CaptionForeground;
        Color hover = highContrast ? SystemColors.Control : Color.FromArgb(
            (background.R * 92 + foreground.R * 8) / 100,
            (background.G * 92 + foreground.G * 8) / 100,
            (background.B * 92 + foreground.B * 8) / 100);
        BackColor = background;
        status.ForeColor = foreground;
        titleBar.BackColor = background;
        titleBar.ForeColor = foreground;
#if APP_WINDOW_TITLEBAR
        if (systemWindow != null) ApplySystemCaptionColors(foreground, hover, highContrast);
        var buttons = new[] { navigateBack, navigateForward };
#else
        topResizeStrip.BackColor = background;
        windowButtons.BackColor = background;
        var buttons = new[] { navigateBack, navigateForward, minimizeButton, maximizeButton, closeButton };
#endif
        foreach (Button button in buttons)
        {
            button.BackColor = background;
            button.ForeColor = foreground;
            button.FlatAppearance.MouseOverBackColor = hover;
            button.FlatAppearance.MouseDownBackColor = hover;
        }
#if !APP_WINDOW_TITLEBAR
        if (!highContrast)
        {
            closeButton.FlatAppearance.MouseOverBackColor = CaptionIsDark ? Color.FromArgb(85, 36, 34) : Color.FromArgb(246, 215, 213);
            closeButton.FlatAppearance.MouseDownBackColor = closeButton.FlatAppearance.MouseOverBackColor;
        }
#endif
        titleBar.Invalidate();
    }

    private static bool TryReadCaptionColor(string hex, out Color color)
    {
        int rgb;
        if (hex.Length == 6 && int.TryParse(hex, NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out rgb))
        {
            color = Color.FromArgb((rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
            return true;
        }
        color = Color.Empty;
        return false;
    }

    private bool UpdateTitleBarMessage(string json, bool startup = false)
    {
        const string palettePrefix = "\"minerva-frame:palette:#";
        const string statePrefix = "\"minerva-history:state:";
        if (json.StartsWith(palettePrefix, StringComparison.Ordinal))
        {
            if (json[json.Length - 1] != '"') return true;
            string[] colors = json.Substring(palettePrefix.Length, json.Length - palettePrefix.Length - 1)
                .Split(new[] { ":#" }, StringSplitOptions.None);
            Color background;
            Color foreground = Color.Empty;
            if (colors.Length > 2 || !TryReadCaptionColor(colors[0], out background)
                || (colors.Length == 2 && !TryReadCaptionColor(colors[1], out foreground))) return true;
            if (startup) startupCaption = background;
            else
            {
                workspaceCaption = background;
                workspaceCaptionForeground = foreground;
            }
            if ((startupSplashHost != null) == startup) ApplyFrameColors();
            return true;
        }
        if (!json.StartsWith(statePrefix, StringComparison.Ordinal)) return false;
        string[] state = json.Substring(statePrefix.Length).TrimEnd('"').Split(':');
        if (state.Length == 3)
        {
            canNavigateBack = state[0] == "1";
            canNavigateForward = state[1] == "1";
            UpdateNavigationButtons();
            bool chinese = state[2].StartsWith("zh", StringComparison.OrdinalIgnoreCase);
            bool traditional = state[2].Equals("zh-TW", StringComparison.OrdinalIgnoreCase);
            SetCaptionLabel(navigateBack, traditional ? "後退" : chinese ? "后退" : "Back");
            SetCaptionLabel(navigateForward, traditional ? "前進" : chinese ? "前进" : "Forward");
        }
        return true;
    }

    protected override void WndProc(ref Message message)
    {
#if !APP_WINDOW_TITLEBAR
        if ((message.Msg == WmNcPaint || message.Msg == WmNcActivate)
            && WindowState != FormWindowState.Minimized && !SystemInformation.HighContrast)
        {
            if (message.Msg == WmNcPaint)
            {
                message.Result = IntPtr.Zero;
                return;
            }
            // Activate the window without letting the default handler paint a second frame.
            message.LParam = new IntPtr(-1);
        }
        if (message.Msg == WmNcCalcSize && message.LParam != IntPtr.Zero)
        {
            var outer = (WindowRect)Marshal.PtrToStructure(message.LParam, typeof(WindowRect));
            base.WndProc(ref message);
            var client = (WindowRect)Marshal.PtrToStructure(message.LParam, typeof(WindowRect));
            uint dpi = GetDpiForWindow(message.HWnd);
            int gripHeight = TopResizeGripHeight * (dpi == 0 ? captionScale : (int)dpi) / 96;
            topResizeHeight = IsZoomed(message.HWnd) ? 0
                : Math.Min(gripHeight, Math.Max(0, client.Top - outer.Top));
            if (topResizeHeight > 0)
            {
                // Paint the resize strip inside the client area so it follows the title bar theme.
                client.Top = outer.Top;
                Marshal.StructureToPtr(client, message.LParam, false);
                message.Result = IntPtr.Zero;
            }
            return;
        }
#endif
        base.WndProc(ref message);
        if (message.Msg == WmDpiChanged && titleBar != null)
        {
            LayoutTitleBar((uint)(message.WParam.ToInt64() & 0xFFFF));
            if (browser != null && browser.CoreWebView2 != null) PublishTitleBarMetrics(browser, browser.CoreWebView2);
        }
    }
}
