package in.joyous.employee;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.Toast;
import java.util.Arrays;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private WebView web;
    private android.widget.LinearLayout frame;
    private android.widget.TextView pc;
    private PermissionRequest camera;
    private GeolocationPermissions.Callback gps;
    private String gpsOrigin;
    private ValueCallback<Uri[]> files;
    private String action;
    private boolean inbox;
    private boolean visible;
    private String lastState;
    private static final int CAMERA = 10, GPS = 11, DEVICE = 12, FILE = 13, SAVE_PAYROLL = 14;
    private PayrollExport pendingExport;

    private boolean systemDark() {
        return (getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
                == android.content.res.Configuration.UI_MODE_NIGHT_YES;
    }

    private void applyAppearance(String choice) {
        boolean dark = "dark".equals(choice) || ("system".equals(choice) && systemDark());
        int background = dark ? 0xff10151f : 0xfff1f5f9;
        frame.setBackgroundColor(background);
        web.setBackgroundColor(background);
        if (pc != null) {
            pc.setTextColor(dark ? 0xffdce1ff : 0xff334155);
            pc.setBackgroundColor(dark ? 0xff191f29 : 0xfff1f5f9);
        }
        int bars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
        frame.post(() -> {
            WindowInsetsController controller = frame.getWindowInsetsController();
            if (controller != null) controller.setSystemBarsAppearance(dark ? 0 : bars, bars);
        });
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override public void onCreate(Bundle saved) {
        if (systemDark()) setTheme(android.R.style.Theme_Material_NoActionBar);
        super.onCreate(saved);
        web = new WebView(this);
        frame = new android.widget.LinearLayout(this);
        frame.setOrientation(android.widget.LinearLayout.VERTICAL);
        if (BuildConfig.DEBUG) {
            pc = new android.widget.TextView(this);
            pc.setText(getString(R.string.change_pc, Uri.parse(Portal.origin).getHost()));
            pc.setGravity(Gravity.CENTER);
            pc.setMinHeight(Math.round(44 * getResources().getDisplayMetrics().density));
            pc.setOnClickListener(v -> setup());
            frame.addView(pc);
        }
        frame.addView(web, new android.widget.LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(frame);
        applyAppearance(getSharedPreferences("appearance", MODE_PRIVATE).getString("theme", "dark"));
        frame.setOnApplyWindowInsetsListener((v, insets) -> {
            var bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsets.CONSUMED;
        });
        WebSettings config = web.getSettings();
        config.setUserAgentString(config.getUserAgentString() + " JoyousTheme/1");
        config.setJavaScriptEnabled(true);
        config.setDomStorageEnabled(true);
        config.setGeolocationEnabled(true);
        config.setAllowFileAccess(false);
        config.setAllowContentAccess(false);
        config.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new Navigation());
        web.setWebChromeClient(new Access());
        inbox = "inbox".equals(getIntent().getAction());
        if (BuildConfig.DEBUG && Portal.USB.equals(Portal.origin)
                && !getSharedPreferences("connection", MODE_PRIVATE).contains("server")) setup();
        else web.loadUrl(Portal.home());
    }

    private boolean home() {
        return web.getUrl() != null && web.getUrl().split("[?#]", 2)[0].equals(Portal.home());
    }

    private boolean module(String name) {
        String url = web.getUrl();
        if (!Portal.trusted(url)) return false;
        String path = Uri.parse(url).getPath();
        return path != null && (path.equals("/" + name) || path.startsWith("/" + name + "/"));
    }

    private boolean attendancePage() {
        return home() || module("hrm");
    }

    private boolean uploadPage() {
        return attendancePage() || module("crm") || module("account") || module("production") || module("settings");
    }

    private void connectionError() {
        if (isFinishing() || isDestroyed()) return;
        boolean usb = Portal.USB.equals(Portal.origin);
        AlertDialog.Builder dialog = new AlertDialog.Builder(this)
            .setTitle("Connect to your work PC")
            .setMessage(usb ? "Choose Change PC to enter the address from Phone sync."
                : "Could not reach " + Portal.origin + ". Check Phone sync on the PC. For mobile data, use Change PC to enter the current HTTPS link.")
            .setPositiveButton("Retry", (d,w) -> web.loadUrl(Portal.home()))
            .setNegativeButton("Close", (d,w) -> finish());
        if (BuildConfig.DEBUG) dialog.setNeutralButton("Change PC", (d,w) -> setup());
        dialog.show();
    }

    private void setup() {
        android.widget.EditText input = new android.widget.EditText(this);
        input.setSingleLine();
        input.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint("PC address or HTTPS URL");
        if (!Portal.USB.equals(Portal.origin)) input.setText(Portal.origin.endsWith(":8768") ? Uri.parse(Portal.origin).getHost() : Portal.origin);
        input.setSelectAllOnFocus(true);
        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle("Connect to Joyous")
            .setMessage("On mobile data or another Wi-Fi, paste the HTTPS link from Phone sync. On the same Wi-Fi, enter the PC address. Only use a link from your own administrator. Changing connections signs you out and stops location sharing.")
            .setView(input).setPositiveButton("Connect", null)
            .setNeutralButton(BuildConfig.PORTAL.equals(Portal.USB) ? "Local test" : "Default server", (d,w) -> switchServer(BuildConfig.PORTAL))
            .setNegativeButton("Cancel", (d,w) -> { if (web.getUrl() == null) finish(); }).show();
        android.widget.Button connect = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
        connect.setOnClickListener(v -> {
            final String server;
            try { server = Portal.parseServer(input.getText().toString()); }
            catch (IllegalArgumentException e) { input.setError("Enter a private IP address or HTTPS portal URL"); return; }
            input.setEnabled(false);
            connect.setEnabled(false);
            connect.setText(R.string.checking);
            new Thread(() -> {
                boolean available;
                try { available = Portal.available(server); }
                catch (Exception e) { available = false; }
                final boolean ok = available;
                runOnUiThread(() -> {
                    if (isDestroyed() || !dialog.isShowing()) return;
                    if (ok) { dialog.dismiss(); switchServer(server); }
                    else {
                        input.setEnabled(true);
                        connect.setEnabled(true);
                        connect.setText(R.string.connect);
                        input.setError("No healthy Joyous portal found. Confirm the address and server.");
                    }
                });
            }).start();
        });
    }

    private void switchServer(String server) {
        if (!BuildConfig.DEBUG) return;
        if (server.equals(Portal.origin)) {
            getSharedPreferences("connection", MODE_PRIVATE).edit().putString("server", server).apply();
            web.loadUrl(Portal.home());
            return;
        }
        stopService(new Intent(this, ShiftService.class));
        Alerts.disable(this);
        web.stopLoading();
        CookieManager.getInstance().removeAllCookies(removed -> {
            CookieManager.getInstance().flush();
            getSharedPreferences("connection", MODE_PRIVATE).edit().putString("server", server).apply();
            Portal.origin = server;
            recreate();
        });
    }
    private boolean granted(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }
    private void message(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }

    private class Navigation extends WebViewClient {
        @Override public void onPageFinished(WebView view, String url) {
            if (!Portal.trusted(url) || !Portal.trusted(view.getUrl())) return;
            String choice = getSharedPreferences("appearance", MODE_PRIVATE).getString("theme", null);
            if (choice == null) return;
            // Restore the device preference when Phone sync gives us a different HTTPS origin.
            view.evaluateJavascript("if(document.documentElement.dataset.preference && " +
                    "document.documentElement.dataset.preference !== " + JSONObject.quote(choice) + ") " +
                    "window.dispatchEvent(new CustomEvent('joyous-choose-theme',{detail:" +
                    JSONObject.quote(choice) + "}))", null);
        }
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (request.isForMainFrame() && Portal.trusted(uri.toString()) &&
                    "/api/hrm/payroll/export".equals(uri.getEncodedPath())) {
                if (pendingExport != null || !request.hasGesture() || !attendancePage()) return true;
                view.evaluateJavascript("document.body.dataset.workspace", value -> {
                    if (isDestroyed() || pendingExport != null || !attendancePage()) return;
                    String company = value != null && value.matches("\"[a-z][a-z0-9_]{1,29}\"")
                            ? value.substring(1, value.length() - 1) : "";
                    pendingExport = PayrollExport.from(uri, company);
                    if (pendingExport == null) {
                        message("Reload payroll and try again.");
                        return;
                    }
                    try {
                        startActivityForResult(pendingExport.picker(), SAVE_PAYROLL);
                    } catch (ActivityNotFoundException unavailable) {
                        pendingExport = null;
                        message("No file picker available.");
                    }
                });
                return true;
            }
            // Next.js can canonicalize the loopback login redirect to localhost.
            if (BuildConfig.DEBUG && Portal.USB.equals(Portal.origin) && request.isForMainFrame()
                    && "http".equals(uri.getScheme()) && "localhost:3000".equals(uri.getAuthority())
                    && "/login".equals(uri.getPath())) {
                view.loadUrl(Portal.USB + "/login?callbackUrl=/employee");
                return true;
            }
            if ("joyous".equals(uri.getScheme())) {
                if ("theme".equals(uri.getHost()) && request.isForMainFrame() && Portal.trusted(view.getUrl())) {
                    String choice = uri.getLastPathSegment();
                    if ("light".equals(choice) || "dark".equals(choice) || "system".equals(choice)) {
                        getSharedPreferences("appearance", MODE_PRIVATE).edit().putString("theme", choice).apply();
                        applyAppearance(choice);
                    }
                    return true;
                }
                if (request.isForMainFrame() && request.hasGesture() && home() && visible) {
                    if ("stop".equals(uri.getHost())) stopService(new Intent(MainActivity.this, ShiftService.class));
                    if ("alerts".equals(uri.getHost())) {
                        if (Alerts.enabled(MainActivity.this)) Alerts.disable(MainActivity.this);
                        else authorize("alerts");
                    }
                    if ("share".equals(uri.getHost())) {
                        new AlertDialog.Builder(MainActivity.this).setTitle("Share for this shift?")
                            .setMessage("Your admin can see GPS, battery, charging, signal and serving cell details while checked in, even with the app minimized. Stop from this screen or the ongoing notification. Check out when work ends.")
                            .setNegativeButton("Cancel", null).setPositiveButton("Share", (d, w) -> authorize("share")).show();
                    }
                }
                return true;
            }
            return !Portal.trusted(uri.toString());
        }
        @Override public void doUpdateVisitedHistory(WebView view, String url, boolean reload) {
            if (!Portal.trusted(url)) return;
            String path = Uri.parse(url).getPath();
            if ("/login".equals(path) || "/change-password".equals(path)) {
                stopService(new Intent(MainActivity.this, ShiftService.class));
                Alerts.disable(MainActivity.this);
                view.clearHistory();
            }
            if ("/".equals(path)) view.post(() -> view.loadUrl(Portal.home()));
            lastState = null;
            CookieManager.getInstance().flush();
        }
        @Override public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError error) {
            if (req.isForMainFrame() && !isFinishing() && Portal.trusted(req.getUrl().toString()))
                connectionError();
        }
        @Override public void onReceivedHttpError(WebView v, WebResourceRequest req, WebResourceResponse response) {
            if (req.isForMainFrame() && Portal.trusted(req.getUrl().toString())) connectionError();
        }
    }

    private class Access extends WebChromeClient {
        @Override public void onPermissionRequest(PermissionRequest request) {
            if (!attendancePage() || !Portal.trusted(request.getOrigin().toString()) || camera != null ||
                !Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                request.deny(); return;
            }
            camera = request;
            if (granted(Manifest.permission.CAMERA)) finishPermission(CAMERA);
            else requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA);
        }
        @Override public void onPermissionRequestCanceled(PermissionRequest request) {
            if (camera == request) camera = null;
        }
        @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            if (!attendancePage() || !Portal.trusted(origin) || gps != null) {
                callback.invoke(origin, false, false); return;
            }
            gps = callback;
            gpsOrigin = origin;
            if (granted(Manifest.permission.ACCESS_FINE_LOCATION)) finishPermission(GPS);
            else requestPermissions(new String[]{Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION}, GPS);
        }
        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
            if (!uploadPage() || files != null) return false;
            files = result;
            Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "application/pdf"});
            startActivityForResult(picker, FILE);
            return true;
        }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == SAVE_PAYROLL) {
            PayrollExport export = pendingExport;
            pendingExport = null;
            Uri target = result == RESULT_OK && data != null ? data.getData() : null;
            if (target != null && export != null && attendancePage()) {
                new Thread(() -> {
                    try {
                        export.save(getContentResolver(), target);
                        runOnUiThread(() -> message("Payroll file saved."));
                    } catch (Exception failure) {
                        runOnUiThread(() -> message("Could not save the file. Check your company and sign-in."));
                    }
                }).start();
            }
            return;
        }
        if (code == FILE && files != null) {
            Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
            files.onReceiveValue(uploadPage() && uri != null && "content".equals(uri.getScheme()) ? new Uri[]{uri} : null);
            files = null;
        }
    }

    private void authorize(String feature) {
        action = feature;
        if (Build.VERSION.SDK_INT >= 33 && !granted(Manifest.permission.POST_NOTIFICATIONS)) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, DEVICE);
        } else if ("share".equals(feature) && !granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
            requestPermissions(new String[]{Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION}, DEVICE);
        } else if (!getSystemService(NotificationManager.class).areNotificationsEnabled()) {
            message("Allow notifications in Android settings.");
        } else if ("share".equals(feature)) {
            try { startForegroundService(new Intent(this, ShiftService.class)); }
            catch (SecurityException denied) { message("Open the app and allow precise location."); }
        } else Alerts.enable(this);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == DEVICE) {
            if (home() && results.length > 0 && Arrays.stream(results).allMatch(v -> v == PackageManager.PERMISSION_GRANTED))
                authorize(action);
            else message("Permission declined. You can change permissions in Android settings.");
        } else finishPermission(code);
    }
    private void finishPermission(int code) {
        if (code == CAMERA && camera != null) {
            if (attendancePage() && granted(Manifest.permission.CAMERA))
                camera.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            else camera.deny();
            camera = null;
        }
        if (code == GPS && gps != null) {
            gps.invoke(gpsOrigin, attendancePage() && granted(Manifest.permission.ACCESS_FINE_LOCATION), false);
            gps = null;
        }
    }

    private final Runnable render = new Runnable() {
        @Override public void run() {
            if (!visible) return;
            if (home()) {
                String state = "{tracking:" + ShiftService.running + ",alerts:" + Alerts.enabled(MainActivity.this)
                    + ",status:" + JSONObject.quote(ShiftService.status) + "}";
                if (!state.equals(lastState) || inbox) {
                    String script = "(() => {if(!document.querySelector('[data-employee-ready]')) return false;"
                        + "window.dispatchEvent(new CustomEvent('joyous-device',{detail:" + state + "}));"
                        + (inbox ? "window.dispatchEvent(new Event('joyous-alerts'));" : "") + "return true;})()";
                    web.evaluateJavascript(script, result -> {
                        if ("true".equals(result)) { lastState = state; inbox = false; }
                    });
                }
            }
            web.postDelayed(this, 1000);
        }
    };
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        inbox = "inbox".equals(intent.getAction());
    }
    @Override protected void onResume() {
        super.onResume();
        visible = true;
        web.onResume();
        lastState = null;
        web.post(render);
    }
    @Override protected void onPause() {
        visible = false;
        web.removeCallbacks(render);
        web.onPause();
        super.onPause();
    }
    @Override protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
