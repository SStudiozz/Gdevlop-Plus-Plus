package com.gdevelop.bevy;

import android.content.SharedPreferences;
import android.content.pm.FeatureInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.TextView;

import androidx.core.view.WindowCompat;

import android.app.NativeActivity;

import java.io.File;
import java.io.FileWriter;
import java.io.PrintWriter;
import java.io.StringWriter;

public class MainActivity extends NativeActivity {
    private static final String TAG = "GDevelopBevy";
    private static final String RUST_CRASH = "bevy-crash.txt";
    private static final String JAVA_CRASH = "java-crash.txt";

    private static final String PREFS = "gdevelop-bevy";
    private static final String KEY_BACKEND = "backend";
    private static final String KEY_PENDING = "start-pending";
    private static final String KEY_FAILS = "start-fails";

    // The Rust side deletes its crash file after 20 seconds of good frames.
    // After this delay we also mark the start as good.
    private static final long OK_DELAY_MS = 25_000L;

    // Implemented in the Rust library.
    private static native void nativeInit(String filesDir, String backends, String sceneJson);

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        installCrashHandler();

        try {
            System.loadLibrary("gdevelop_bevy");
        } catch (Throwable error) {
            writeJavaCrash(error);
            showStartupError("Cannot load the engine library:\n\n" + stackText(error));
            return;
        }

        // The sounds are read by Rust from the files folder. The other game
        // files stay in the APK assets, where Bevy reads them.
        copyGameAssets();

        nativeInit(getFilesDir().getAbsolutePath(), chooseBackends(), readSceneJson());

        requestWindowFeature(Window.FEATURE_NO_TITLE);
        if (isFullscreen()) {
            // Go fullscreen before the drawing surface is made.
            getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                    WindowManager.LayoutParams.FLAG_FULLSCREEN);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                WindowManager.LayoutParams params = getWindow().getAttributes();
                params.layoutInDisplayCutoutMode =
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                getWindow().setAttributes(params);
            }
        }

        super.onCreate(savedInstanceState);

        // Keep the screen on while the game runs.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (isFullscreen()) {
            WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
            hideSystemUi();
        }
        showCrashReportIfAny();
    }

    // Whether the export asked for a fullscreen game.
    private boolean isFullscreen() {
        try {
            return BuildConfig.FULLSCREEN;
        } catch (Throwable error) {
            return true;
        }
    }

    // Copies the game assets to the files folder, so Rust can read the sounds.
    private void copyGameAssets() {
        copyAssetFolder("game", new File(getFilesDir(), "game"));
    }

    private void copyAssetFolder(String assetPath, File target) {
        try {
            String[] children = getAssets().list(assetPath);
            if (children == null || children.length == 0) {
                copyAssetFile(assetPath, target);
                return;
            }
            if (!target.isDirectory() && !target.mkdirs()) {
                return;
            }
            for (String child : children) {
                copyAssetFolder(assetPath + "/" + child, new File(target, child));
            }
        } catch (Throwable error) {
            Log.w(TAG, "Cannot copy asset folder " + assetPath + ": " + error);
        }
    }

    private void copyAssetFile(String assetPath, File target) {
        if (target.isFile() && target.length() > 0) {
            return;
        }
        File parent = target.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
            return;
        }
        try (java.io.InputStream in = getAssets().open(assetPath);
             java.io.OutputStream out = new java.io.FileOutputStream(target)) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = in.read(buffer)) > 0) {
                out.write(buffer, 0, count);
            }
        } catch (Throwable error) {
            Log.w(TAG, "Cannot copy asset " + assetPath + ": " + error);
        }
    }

    // Which graphics backends the Rust side tries. Set by the Gradle flavor.
    private String backendList() {
        try {
            return BuildConfig.BACKENDS;
        } catch (Throwable error) {
            return "vulkan,gl";
        }
    }

    // Picks the backends for this start. A Vulkan driver crash cannot be caught
    // in the app (the process dies in the driver), so we notice it on the next
    // start and use OpenGL from then on.
    private String chooseBackends() {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String wanted = backendList();
        String stored = prefs.getString(KEY_BACKEND, wanted);
        int fails = prefs.getInt(KEY_FAILS, 0);

        if (prefs.getBoolean(KEY_PENDING, false)) {
            // The last start never reached the good-frames mark.
            fails = fails + 1;
        }
        String used = (fails > 0 && !stored.equals("gl")) ? "gl" : stored;

        prefs.edit()
                .putString(KEY_BACKEND, used)
                .putInt(KEY_FAILS, fails)
                .putBoolean(KEY_PENDING, true)
                .apply();

        markStartGoodLater(prefs);
        return used;
    }

    // Records a good start. It does not go back to Vulkan on its own: after a
    // failed start the app stays on OpenGL until the user taps the overlay.
    private void markStartGoodLater(final SharedPreferences prefs) {
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            prefs.edit()
                    .putBoolean(KEY_PENDING, false)
                    .apply();
            Log.i(TAG, "start marked good");
        }, OK_DELAY_MS);
    }

    // Text for the overlay header: the Vulkan version of this phone.
    private String phoneInfo() {
        String vulkan = "Vulkan: none reported";
        try {
            PackageManager manager = getPackageManager();
            if (manager.hasSystemFeature(PackageManager.FEATURE_VULKAN_HARDWARE_VERSION)) {
                for (FeatureInfo info : manager.getSystemAvailableFeatures()) {
                    if (info.name != null
                            && info.name.equals(PackageManager.FEATURE_VULKAN_HARDWARE_VERSION)) {
                        int v = info.version;
                        vulkan = String.format(java.util.Locale.US,
                                "Vulkan: %d.%d.%d",
                                (v >> 22) & 0x7F, (v >> 12) & 0x3FF, v & 0xFFF);
                        break;
                    }
                }
            }
        } catch (Throwable error) {
            vulkan = "Vulkan: unknown";
        }
        return Build.MANUFACTURER + " " + Build.MODEL + " | Android " + Build.VERSION.RELEASE
                + " | " + vulkan;
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && isFullscreen()) {
            hideSystemUi();
        }
    }

    // Immersive fullscreen: hides the status bar and the navigation bar.
    private void hideSystemUi() {
        Window window = getWindow();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                controller.setSystemBarsBehavior(
                        WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(WindowInsets.Type.systemBars());
            }
        }
        View decorView = window.getDecorView();
        decorView.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
        );
    }

    // The scene the exporter wrote. Empty when the build has no game.
    private String readSceneJson() {
        try (java.io.InputStream in = getAssets().open("game/scene.json")) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int count;
            while ((count = in.read(buffer)) > 0) {
                out.write(buffer, 0, count);
            }
            return out.toString("UTF-8");
        } catch (Throwable error) {
            Log.w(TAG, "No game/scene.json in this build: " + error);
            return "";
        }
    }

    // Shows the crash text of the last run, or a note that Vulkan was dropped.
    private void showCrashReportIfAny() {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        boolean fallback = prefs.getInt(KEY_FAILS, 0) > 0;
        String text = readCrashFile(RUST_CRASH);
        if (text.isEmpty()) {
            text = readCrashFile(JAVA_CRASH);
        }
        if (text.isEmpty() && !fallback) {
            return;
        }

        String header = phoneInfo() + "\n\n";
        if (fallback) {
            header += "Last start did not finish. Now using OpenGL instead of Vulkan.\n"
                    + "Tap here to try Vulkan again.\n\n";
        }
        final TextView view = makeOverlayText(header
                + (text.isEmpty() ? "" : "LAST CRASH (tap to clear)\n\n" + text));
        view.setOnClickListener(v -> {
            deleteCrashFiles();
            getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                    .putBoolean(KEY_PENDING, false)
                    .putInt(KEY_FAILS, 0)
                    .putString(KEY_BACKEND, backendList())
                    .apply();
            v.setVisibility(View.GONE);
        });
        addContentView(view, overlayParams());
    }

    private void showStartupError(String message) {
        TextView view = makeOverlayText(message);
        setContentView(view);
    }

    private TextView makeOverlayText(String message) {
        TextView view = new TextView(this);
        view.setText(message);
        view.setTextSize(11.0f);
        view.setTextColor(0xFFFFFFFF);
        view.setBackgroundColor(0xCC000000);
        view.setPadding(24, 24, 24, 24);
        view.setGravity(Gravity.START);
        view.setTypeface(android.graphics.Typeface.MONOSPACE);
        return view;
    }

    private WindowManager.LayoutParams overlayParams() {
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.WRAP_CONTENT);
        params.gravity = Gravity.TOP;
        return params;
    }

    private String readCrashFile(String name) {
        File file = new File(getFilesDir(), name);
        if (!file.isFile()) {
            return "";
        }
        try (java.io.InputStream in = new java.io.FileInputStream(file)) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            int count;
            while ((count = in.read(buffer)) > 0) {
                out.write(buffer, 0, count);
            }
            String text = out.toString("UTF-8");
            // Keep the overlay short enough to read on a phone screen.
            return text.length() > 4000 ? text.substring(0, 4000) : text;
        } catch (Throwable error) {
            return "Cannot read " + name + ": " + error;
        }
    }

    private void deleteCrashFiles() {
        new File(getFilesDir(), RUST_CRASH).delete();
        new File(getFilesDir(), JAVA_CRASH).delete();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        // Kill the process so a later start is never a second EventLoop in the
        // same process (which winit rejects as "RecreationAttempt").
        System.exit(0);
    }

    private void installCrashHandler() {
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            writeJavaCrash(error);
            if (previous != null) {
                previous.uncaughtException(thread, error);
            }
        });
    }

    private void writeJavaCrash(Throwable error) {
        String text = "Java crash in GDevelop Bevy\n\n" + stackText(error);
        Log.e(TAG, text);
        try (FileWriter writer = new FileWriter(new File(getFilesDir(), JAVA_CRASH))) {
            writer.write(text);
        } catch (Throwable ignored) {
            // Nothing more we can do.
        }
    }

    private static String stackText(Throwable error) {
        StringWriter buffer = new StringWriter();
        error.printStackTrace(new PrintWriter(buffer));
        return buffer.toString();
    }
}
