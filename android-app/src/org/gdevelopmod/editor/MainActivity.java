package org.gdevelopmod.editor;

import android.app.Activity;
import android.content.ContentValues;
import android.content.SharedPreferences;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.zip.GZIPInputStream;

import org.json.JSONObject;

/**
 * Hosts the GDevelop editor (the web application built from newIDE/app).
 *
 * The editor files are served from the application assets through a virtual
 * HTTPS origin (appassets.androidplatform.net). This is required: a page loaded
 * from "file://" is not allowed to use IndexedDB/localStorage, which the editor
 * needs to save projects on the device and to store templates.
 */
public class MainActivity extends Activity {
    private static final String ASSETS_HOST = "appassets.androidplatform.net";
    private static final String APP_ORIGIN = "https://" + ASSETS_HOST + "/";
    private static final String APP_ORIGIN_WITHOUT_TRAILING_SLASH = "https://" + ASSETS_HOST;
    /**
     * Host of the GDevelop services. Their CORS allow list only accepts
     * GDevelop origins, so requests are proxied here (see interceptApiRequest).
     */
    private static final String API_HOST = "api.gdevelop.io";
    /**
     * Previews are written by the editor as files (instead of being stored in
     * IndexedDB and served by a service worker): a WebView does not always
     * have a service worker controlling the page, and a request for a preview
     * that is not intercepted goes to the network, where the virtual origin
     * does not resolve.
     */
    private static final String PREVIEW_PATH_PREFIX = "/browser_sw_preview/";
    private static final int FILE_CHOOSER_REQUEST_CODE = 1;
    private static final int ACCOUNTS_ROOT_REQUEST_CODE = 2;
    /**
     * Host and paths of the asset database (the lists of assets, asset packs
     * and filters shown by the asset store).
     */
    private static final String ASSET_DATABASE_HOST = "resources.gdevelop-app.com";
    private static final String ASSET_DATABASE_PATH_PREFIX = "/assets-database/";
    private static final String ASSET_DATABASE_ASSETS_PATH_PREFIX =
            "/assets-database/assets/";
    /**
     * How long a downloaded asset database file is used without asking the CDN
     * if it changed. The CDN only allows its files to be cached for 10 minutes
     * (which is why the store used to download the 10 MB list of assets every
     * time it was opened), so a longer delay is applied here to keep the store
     * fast on a phone. After that delay the file is revalidated (a request that
     * usually answers "not modified") instead of being downloaded again.
     */
    private static final long ASSET_DATABASE_CACHE_MAX_AGE_MS = 24L * 60L * 60L * 1000L;

    private FrameLayout rootView;
    private WebView webView;
    /** Windows opened by the editor (game previews), shown above the editor. */
    private final List<WebView> previewWebViews = new ArrayList<>();
    private ValueCallback<Uri[]> filePathCallback;
    /** Google Drive connection of the user's own account. */
    private GoogleDriveClient googleDriveClient;
    /** File being written chunk by chunk, then uploaded to Google Drive. */
    private File pendingDriveUploadFile;
    private String pendingDriveUploadPath = "";
    private String pendingDriveUploadMimeType = "";
    /** Folder of the project in Drive, created before its files are sent. */
    private String driveProjectFolderId = "";
    private volatile String driveAuthState = "idle";
    private volatile String driveAuthError = "";
    private volatile String driveTaskState = "idle";
    private volatile String driveTaskLabel = "";
    private volatile double driveTaskProgress = 0d;
    private volatile String driveTaskError = "";
    private volatile String driveTaskResult = "{}";
    /** Project file downloaded from Google Drive, read by the editor by chunks. */
    private File driveDownloadedFile;
    private final Object driveStateLock = new Object();

    /**
     * Root of the shared Documents folder picked by the user for persistent
     * accounts (via the Storage Access Framework). Stored as a string so it
     * survives across launches.
     */
    private Uri accountsTreeUri = null;
    private static final String ACCOUNTS_PREFS = "gdevelop_accounts";
    private static final String ACCOUNTS_ROOT_KEY = "accounts_root_uri";
    private static final String ACCOUNTS_APP_FOLDER = "YourApp";
    private static final String ACCOUNTS_SUBFOLDER = "Accounts";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        rootView = new FrameLayout(this);
        rootView.setLayoutParams(
                new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT));
        rootView.setBackgroundColor(0xFF000000);

        webView = new WebView(this);
        configureWebView(webView);
        rootView.addView(
                webView,
                new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(rootView);
        webView.addJavascriptInterface(new NativeBridge(), "GDevelopNative");
        googleDriveClient = new GoogleDriveClient(this);

        // Restore the previously picked shared Documents root, if any.
        SharedPreferences accountsPrefs = getSharedPreferences(ACCOUNTS_PREFS, MODE_PRIVATE);
        String savedRoot = accountsPrefs.getString(ACCOUNTS_ROOT_KEY, null);
        if (savedRoot != null) {
            try {
                accountsTreeUri = Uri.parse(savedRoot);
            } catch (Exception ignored) {
                accountsTreeUri = null;
            }
        }

        // Previews written by a previous run of the application are useless:
        // each launch uses a new preview directory.
        deleteRecursively(new File(getFilesDir(), "preview"));

        if (savedInstanceState == null) {
            webView.loadUrl(APP_ORIGIN + "index.html");
        } else {
            webView.restoreState(savedInstanceState);
        }
    }

    /**
     * Apply the settings and clients needed by a WebView showing the editor or
     * a game preview.
     */
    private void configureWebView(WebView targetWebView) {
        WebSettings settings = targetWebView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        // Game previews are opened by the editor with `window.open`: they are
        // shown in a WebView above the editor (see onCreateWindow).
        settings.setSupportMultipleWindows(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        }

        // Google refuses to sign a user in in a browser it identifies as a
        // WebView ("This browser or app may not be secure"), which is what the
        // "; wv" token of the default user agent advertises. The editor does
        // not depend on being identified as a WebView, so use a regular Chrome
        // user agent: this is what lets the Google account login finish in the
        // login window opened by the editor.
        String userAgent = settings.getUserAgentString();
        if (userAgent != null) {
            settings.setUserAgentString(
                    userAgent.replace("; wv", "").replace(" Version/4.0", ""));
        }

        targetWebView.setWebViewClient(new EditorWebViewClient());
        targetWebView.setWebChromeClient(new EditorWebChromeClient());
        targetWebView.setBackgroundColor(0xFF000000);
    }

    private void removePreviewWebView(WebView previewWebView) {
        if (previewWebView == null) return;
        previewWebViews.remove(previewWebView);
        rootView.removeView(previewWebView);
        previewWebView.destroy();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) webView.saveState(outState);
    }

    @Override
    public void onBackPressed() {
        // The back button closes a game preview first.
        if (!previewWebViews.isEmpty()) {
            removePreviewWebView(previewWebViews.get(previewWebViews.size() - 1));
            return;
        }

        // Let the editor handle the back button when it can (dialogs, panels).
        if (webView != null) {
            webView.evaluateJavascript(
                    "(function(){ return !!(window.history && window.history.length > 1); })()",
                    value -> {
                        if ("true".equals(value)) {
                            webView.goBack();
                        } else {
                            MainActivity.super.onBackPressed();
                        }
                    });
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == ACCOUNTS_ROOT_REQUEST_CODE) {
            if (resultCode == Activity.RESULT_OK && data != null && data.getData() != null) {
                Uri picked = data.getData();
                try {
                    getContentResolver().takePersistableUriPermission(
                            picked,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION
                                    | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                } catch (Exception ignored) {
                    // Some providers do not support persistable permissions.
                }
                accountsTreeUri = picked;
                getSharedPreferences(ACCOUNTS_PREFS, MODE_PRIVATE)
                        .edit()
                        .putString(ACCOUNTS_ROOT_KEY, picked.toString())
                        .apply();
                if (webView != null) {
                    webView.evaluateJavascript(
                            "window.onAccountsRootPicked && window.onAccountsRootPicked('"
                                    + picked.toString().replace("'", "\\'") + "');",
                            null);
                }
            } else {
                if (webView != null) {
                    webView.evaluateJavascript(
                            "window.onAccountsRootPicked && window.onAccountsRootPicked('');",
                            null);
                }
            }
            return;
        }

        if (requestCode == FILE_CHOOSER_REQUEST_CODE) {
            if (filePathCallback != null) {
                Uri[] results = null;
                if (resultCode == Activity.RESULT_OK) {
                    if (data != null && data.getClipData() != null) {
                        int count = data.getClipData().getItemCount();
                        results = new Uri[count];
                        for (int i = 0; i < count; i++) {
                            results[i] = data.getClipData().getItemAt(i).getUri();
                        }
                    } else if (data != null && data.getData() != null) {
                        results = new Uri[] { data.getData() };
                    }
                }
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    /** A Google Drive operation, run on a background thread. */
    private interface DriveAction {
        String run() throws Exception;
    }

    private void startDriveTask(String label, DriveAction action) {
        synchronized (driveStateLock) {
            driveTaskState = "running";
            driveTaskLabel = label;
            driveTaskProgress = 0d;
            driveTaskError = "";
            driveTaskResult = "{}";
        }
        Thread thread =
                new Thread(
                        () -> {
                            try {
                                String result = action.run();
                                synchronized (driveStateLock) {
                                    driveTaskResult = result != null ? result : "{}";
                                    driveTaskProgress = 1d;
                                    driveTaskState = "done";
                                }
                            } catch (Exception error) {
                                synchronized (driveStateLock) {
                                    driveTaskError = describeDriveError(error);
                                    driveTaskState = "error";
                                }
                            }
                        });
        thread.start();
    }

    private static String describeDriveError(Exception error) {
        String message = error != null ? error.getMessage() : null;
        if (message == null || message.trim().isEmpty()) {
            message = error != null ? error.getClass().getSimpleName() : "unknown-error";
        }
        return message;
    }

    private class EditorWebViewClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(
                WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri == null) return null;

            if (API_HOST.equals(uri.getHost())) {
                return interceptApiRequest(request);
            }
            if (ASSET_DATABASE_HOST.equals(uri.getHost())) {
                WebResourceResponse cachedAssetDatabaseResponse =
                        interceptAssetDatabaseRequest(request, uri);
                if (cachedAssetDatabaseResponse != null) {
                    return cachedAssetDatabaseResponse;
                }
            }
            if (!ASSETS_HOST.equals(uri.getHost())) return null;

            String path = uri.getPath();
            if (path == null || path.isEmpty() || "/".equals(path)) {
                path = "/index.html";
            }

            // Game previews (including the 3D preview of the scene editor) are
            // written to the application files by the editor: serve them from
            // there instead of relying on a service worker.
            if (path.startsWith(PREVIEW_PATH_PREFIX)) {
                return servePreviewFile(path);
            }
            String assetPath = path.startsWith("/") ? path.substring(1) : path;

            try {
                InputStream inputStream = getAssets().open(assetPath);
                WebResourceResponse response = new WebResourceResponse(
                        guessMimeType(assetPath), "UTF-8", inputStream);
                Map<String, String> headers = new HashMap<>();
                headers.put("Cache-Control", "no-store");
                response.setResponseHeaders(headers);
                return response;
            } catch (IOException notAnAsset) {
                if (assetPath.indexOf('.') == -1) {
                    // Single page application route: serve the editor.
                    try {
                        InputStream inputStream = getAssets().open("index.html");
                        return new WebResourceResponse(
                                "text/html", "UTF-8", inputStream);
                    } catch (IOException error) {
                        return null;
                    }
                }
                return null;
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri == null) return false;
            if (ASSETS_HOST.equals(uri.getHost())) return false;

            // Links to other websites (documentation, store...) are opened in
            // the browser, like in the desktop application.
            String scheme = uri.getScheme();
            if (scheme != null && (scheme.startsWith("http") || scheme.equals("mailto"))) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                    // No application can open this link.
                }
                // A window opened for a link to another website has nothing
                // left to show.
                if (previewWebViews.contains(view)) removePreviewWebView(view);
                return true;
            }
            return false;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            // Downloads are done by the editor using blob: URLs, which a
            // WebView can't download by itself. This script routes them to the
            // native code so that exported games and projects are saved on the
            // device.
            view.evaluateJavascript(DOWNLOAD_PATCH_SCRIPT, null);
        }
    }

    /**
     * Serves a preview file written by the editor in {@link #writePreviewFile}.
     */
    private WebResourceResponse servePreviewFile(String requestPath) {
        File previewRoot = new File(getFilesDir(), "preview");
        String relativePath = requestPath.substring(PREVIEW_PATH_PREFIX.length());
        if (relativePath.isEmpty()) return null;

        try {
            File file = new File(previewRoot, relativePath);
            if (!file.getCanonicalPath()
                    .startsWith(previewRoot.getCanonicalPath() + File.separator)) {
                return notFoundPreviewResponse(requestPath);
            }
            if (!file.isFile()) return notFoundPreviewResponse(requestPath);

            InputStream inputStream = new FileInputStream(file);
            WebResourceResponse response = new WebResourceResponse(
                    guessMimeType(relativePath), "UTF-8", inputStream);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            response.setResponseHeaders(headers);
            return response;
        } catch (IOException error) {
            return notFoundPreviewResponse(requestPath);
        }
    }

    private static WebResourceResponse notFoundPreviewResponse(String requestPath) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse(
                "text/plain",
                "UTF-8",
                404,
                "Not Found",
                headers,
                new ByteArrayInputStream(
                        ("Preview file not found: " + requestPath)
                                .getBytes(StandardCharsets.UTF_8)));
    }

    /**
     * Requests to the GDevelop services are answered with an allow list of
     * origins (the editor runs from a virtual origin on the device), which
     * makes the browser reject them. They are made here and returned with the
     * CORS headers the WebView needs.
     *
     * Only GET requests are proxied: the body of other requests is not
     * available in {@link WebResourceRequest}, so they are left untouched.
     */
    private WebResourceResponse interceptApiRequest(WebResourceRequest request) {
        Map<String, String> requestHeaders = request.getRequestHeaders();
        Map<String, String> responseHeaders = createProxyResponseHeaders();

        String method = request.getMethod();
        if ("OPTIONS".equalsIgnoreCase(method)) {
            String requestedHeaders = requestHeaders.get("Access-Control-Request-Headers");
            responseHeaders.put(
                    "Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
            responseHeaders.put(
                    "Access-Control-Allow-Headers",
                    requestedHeaders != null ? requestedHeaders : "*");
            responseHeaders.put("Access-Control-Max-Age", "600");
            return new WebResourceResponse(
                    "text/plain",
                    "UTF-8",
                    204,
                    "No Content",
                    responseHeaders,
                    new ByteArrayInputStream(new byte[0]));
        }

        if (!"GET".equalsIgnoreCase(method)) return null;

        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(request.getUrl().toString()).openConnection();
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(30000);
            connection.setInstanceFollowRedirects(true);
            // The User-Agent of the WebView is forwarded: the GDevelop
            // services are behind a CDN that rejects unknown clients.
            for (String header : new String[] {
                    "Accept",
                    "Accept-Language",
                    "Authorization",
                    "User-Agent",
                    "X-Requested-With"
            }) {
                String value = requestHeaders.get(header);
                if (value != null) connection.setRequestProperty(header, value);
            }

            int status = connection.getResponseCode();
            InputStream stream =
                    status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            if (stream == null) stream = new ByteArrayInputStream(new byte[0]);
            String contentType = connection.getContentType();
            if (contentType == null) contentType = "application/json";

            return new WebResourceResponse(
                    contentType,
                    "UTF-8",
                    status,
                    connection.getResponseMessage(),
                    responseHeaders,
                    stream);
        } catch (Exception error) {
            if (connection != null) connection.disconnect();
            return new WebResourceResponse(
                    "text/plain",
                    "UTF-8",
                    502,
                    "Bad Gateway",
                    responseHeaders,
                    new ByteArrayInputStream(
                            ("GDevelop services are unreachable: " + error.getMessage())
                                    .getBytes(StandardCharsets.UTF_8)));
        }
    }

    private static Map<String, String> createProxyResponseHeaders() {
        Map<String, String> headers = new HashMap<>();
        headers.put(
                "Access-Control-Allow-Origin", APP_ORIGIN_WITHOUT_TRAILING_SLASH);
        headers.put("Access-Control-Allow-Credentials", "true");
        headers.put("Vary", "Origin");
        headers.put("Cache-Control", "no-store");
        return headers;
    }

    /**
     * Keeps the asset database (the JSON lists read when the asset store is
     * opened) on the device, so that opening the store does not download it
     * again.
     *
     * The files are served from a cache directory with the CORS headers the
     * editor needs. A file is used as is until
     * {@link #ASSET_DATABASE_CACHE_MAX_AGE_MS} has elapsed, then it is
     * revalidated with the CDN (using the ETag or the last modification date),
     * so that new assets appear without downloading everything again. When the
     * network fails, the cached copy is still served.
     *
     * Returns null for anything that is not part of the asset database (or is
     * an individual asset description): these requests are left to the WebView.
     */
    private WebResourceResponse interceptAssetDatabaseRequest(
            WebResourceRequest request, Uri uri) {
        String path = uri.getPath();
        if (path == null) return null;
        if (!"GET".equalsIgnoreCase(request.getMethod())) return null;
        if (!path.startsWith(ASSET_DATABASE_PATH_PREFIX)) return null;
        // Thumbnails, archives and individual asset descriptions are left to
        // the WebView: they are cached by it and would fill the cache.
        if (!path.endsWith(".json")) return null;
        if (path.startsWith(ASSET_DATABASE_ASSETS_PATH_PREFIX)) return null;

        String cacheKey = sha1(path);
        File cacheDirectory = getAssetDatabaseCacheDir();
        File bodyFile = new File(cacheDirectory, cacheKey + ".json");
        File metadataFile = new File(cacheDirectory, cacheKey + ".meta");
        Map<String, String> responseHeaders = createProxyResponseHeaders();

        Properties metadata = readCacheMetadata(metadataFile);
        boolean hasCachedCopy = metadata != null && bodyFile.isFile();
        if (
                hasCachedCopy &&
                System.currentTimeMillis() - getStoredAt(metadata) <
                        ASSET_DATABASE_CACHE_MAX_AGE_MS) {
            WebResourceResponse cachedResponse =
                    createCachedAssetDatabaseResponse(bodyFile, metadata, responseHeaders);
            if (cachedResponse != null) return cachedResponse;
            hasCachedCopy = false;
        }

        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(uri.toString()).openConnection();
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(60000);
            connection.setInstanceFollowRedirects(true);
            // The GDevelop CDN rejects unknown clients: the WebView user agent
            // is forwarded.
            String userAgent = request.getRequestHeaders().get("User-Agent");
            if (userAgent != null) connection.setRequestProperty("User-Agent", userAgent);
            if (hasCachedCopy) {
                String etag = metadata.getProperty("etag");
                if (etag != null) connection.setRequestProperty("If-None-Match", etag);
                String lastModified = metadata.getProperty("lastModified");
                if (lastModified != null) {
                    connection.setRequestProperty("If-Modified-Since", lastModified);
                }
            }

            int status = connection.getResponseCode();
            // Read before the body: the connection is closed once it is stored.
            String responseEtag = connection.getHeaderField("ETag");
            String responseLastModified = connection.getHeaderField("Last-Modified");
            if (status == HttpURLConnection.HTTP_NOT_MODIFIED) {
                // The cached file is still valid: only its age is refreshed.
                if (hasCachedCopy) {
                    WebResourceResponse cachedResponse =
                            createCachedAssetDatabaseResponse(
                                    bodyFile, metadata, responseHeaders);
                    if (cachedResponse != null) {
                        metadata.setProperty(
                                "storedAt", String.valueOf(System.currentTimeMillis()));
                        writeCacheMetadata(metadataFile, metadata);
                        return cachedResponse;
                    }
                }
                // The cached file is gone: let the WebView request it again.
                return null;
            }

            if (status >= 400) {
                InputStream errorStream = connection.getErrorStream();
                if (errorStream == null) {
                    errorStream = new ByteArrayInputStream(new byte[0]);
                }
                return new WebResourceResponse(
                        "application/json",
                        "UTF-8",
                        status,
                        connection.getResponseMessage(),
                        responseHeaders,
                        errorStream);
            }

            String contentType = connection.getContentType();
            if (contentType == null) contentType = "application/json";
            InputStream rawStream = connection.getInputStream();
            String contentEncoding = connection.getContentEncoding();
            InputStream decodedStream =
                    contentEncoding != null && contentEncoding.toLowerCase().contains("gzip")
                            ? new GZIPInputStream(rawStream)
                            : rawStream;

            // The body is written next to the cache entry and only moved in
            // place once complete, so that an interrupted download never
            // leaves a truncated file to be served later.
            File temporaryFile = new File(cacheDirectory, cacheKey + ".json.tmp");
            try {
                try (OutputStream outputStream = new FileOutputStream(temporaryFile)) {
                    copyStream(decodedStream, outputStream);
                }
            } finally {
                decodedStream.close();
            }
            if (!temporaryFile.renameTo(bodyFile)) {
                bodyFile.delete();
                if (!temporaryFile.renameTo(bodyFile)) {
                    // The file could not be stored: the WebView will load it by
                    // itself instead of being served a truncated body.
                    temporaryFile.delete();
                    return null;
                }
            }
            // The whole body is now in the cache file: the connection is not
            // needed anymore (the response is served from the file below).
            connection.disconnect();
            connection = null;

            Properties newMetadata = new Properties();
            newMetadata.setProperty("contentType", contentType);
            newMetadata.setProperty(
                    "storedAt", String.valueOf(System.currentTimeMillis()));
            if (responseEtag != null) newMetadata.setProperty("etag", responseEtag);
            if (responseLastModified != null) {
                newMetadata.setProperty("lastModified", responseLastModified);
            }
            writeCacheMetadata(metadataFile, newMetadata);

            WebResourceResponse downloadedResponse =
                    createCachedAssetDatabaseResponse(bodyFile, newMetadata, responseHeaders);
            if (downloadedResponse != null) return downloadedResponse;
        } catch (Exception error) {
            // An old copy of the asset database is better than no asset store
            // when the network is unreachable.
            if (hasCachedCopy) {
                WebResourceResponse cachedResponse =
                        createCachedAssetDatabaseResponse(
                                bodyFile, metadata, responseHeaders);
                if (cachedResponse != null) return cachedResponse;
            }
            return new WebResourceResponse(
                    "text/plain",
                    "UTF-8",
                    502,
                    "Bad Gateway",
                    responseHeaders,
                    new ByteArrayInputStream(
                            ("Asset database is unreachable: " + error.getMessage())
                                    .getBytes(StandardCharsets.UTF_8)));
        }

        return null;
    }

    private File getAssetDatabaseCacheDir() {
        File directory = new File(getCacheDir(), "asset-database");
        if (!directory.exists()) directory.mkdirs();
        return directory;
    }

    private static WebResourceResponse createCachedAssetDatabaseResponse(
            File bodyFile,
            Properties metadata,
            Map<String, String> responseHeaders) {
        String contentType = metadata.getProperty("contentType");
        if (contentType == null) contentType = "application/json";
        // WebResourceResponse expects a media type without parameters.
        int parametersStart = contentType.indexOf(';');
        if (parametersStart != -1) {
            contentType = contentType.substring(0, parametersStart).trim();
        }
        try {
            InputStream inputStream = new FileInputStream(bodyFile);
            WebResourceResponse response =
                    new WebResourceResponse(contentType, "UTF-8", inputStream);
            response.setResponseHeaders(responseHeaders);
            return response;
        } catch (IOException error) {
            // The file disappeared: let the WebView request it again.
            return null;
        }
    }

    private static Properties readCacheMetadata(File metadataFile) {
        if (!metadataFile.isFile()) return null;
        Properties metadata = new Properties();
        try (InputStream inputStream = new FileInputStream(metadataFile)) {
            metadata.load(inputStream);
        } catch (IOException error) {
            return null;
        }
        return metadata.getProperty("storedAt") == null ? null : metadata;
    }

    private static void writeCacheMetadata(File metadataFile, Properties metadata) {
        File temporaryFile = new File(metadataFile.getPath() + ".tmp");
        try (OutputStream outputStream = new FileOutputStream(temporaryFile)) {
            metadata.store(outputStream, null);
        } catch (IOException error) {
            temporaryFile.delete();
            return;
        }
        if (!temporaryFile.renameTo(metadataFile)) {
            metadataFile.delete();
            temporaryFile.renameTo(metadataFile);
        }
    }

    private static long getStoredAt(Properties metadata) {
        try {
            return Long.parseLong(metadata.getProperty("storedAt", "0"));
        } catch (NumberFormatException error) {
            return 0;
        }
    }

    private static void copyStream(InputStream inputStream, OutputStream outputStream)
            throws IOException {
        byte[] buffer = new byte[64 * 1024];
        int read;
        while ((read = inputStream.read(buffer)) != -1) {
            outputStream.write(buffer, 0, read);
        }
    }

    private static String sha1(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-1");
            byte[] hash = digest.digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder builder = new StringBuilder(hash.length * 2);
            for (byte digit : hash) {
                builder.append(String.format("%02x", digit));
            }
            return builder.toString();
        } catch (Exception error) {
            return Integer.toHexString(value.hashCode());
        }
    }

    private class EditorWebChromeClient extends WebChromeClient {
        /**
         * Called when the editor opens a window (a game preview): display it in
         * a WebView above the editor, instead of letting the WebView ignore the
         * window (which would make previews impossible to launch).
         */
        @Override
        public boolean onCreateWindow(
                WebView view,
                boolean isDialog,
                boolean isUserGesture,
                Message resultMsg) {
            if (resultMsg == null || resultMsg.obj == null) return false;

            WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
            WebView previewWebView = new WebView(MainActivity.this);
            configureWebView(previewWebView);
            rootView.addView(
                    previewWebView,
                    new FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT));
            previewWebViews.add(previewWebView);

            transport.setWebView(previewWebView);
            resultMsg.sendToTarget();
            return true;
        }

        @Override
        public void onCloseWindow(WebView window) {
            // The preview closes itself (or the editor closes it).
            removePreviewWebView(window);
        }

        @Override
        public boolean onShowFileChooser(
                WebView webView,
                ValueCallback<Uri[]> newFilePathCallback,
                FileChooserParams fileChooserParams) {
            if (filePathCallback != null) {
                filePathCallback.onReceiveValue(null);
            }
            filePathCallback = newFilePathCallback;

            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            try {
                startActivityForResult(
                        Intent.createChooser(intent, "Choose a project file"),
                        FILE_CHOOSER_REQUEST_CODE);
            } catch (Exception error) {
                filePathCallback = null;
                return false;
            }
            return true;
        }
    }

    private static String guessMimeType(String assetPath) {
        String lowerCasePath = assetPath.toLowerCase();
        if (lowerCasePath.endsWith(".html")) return "text/html";
        if (lowerCasePath.endsWith(".js") || lowerCasePath.endsWith(".mjs")) {
            return "application/javascript";
        }
        if (lowerCasePath.endsWith(".css")) return "text/css";
        if (lowerCasePath.endsWith(".json")) return "application/json";
        if (lowerCasePath.endsWith(".wasm")) return "application/wasm";
        if (lowerCasePath.endsWith(".png")) return "image/png";
        if (lowerCasePath.endsWith(".jpg") || lowerCasePath.endsWith(".jpeg")) {
            return "image/jpeg";
        }
        if (lowerCasePath.endsWith(".svg")) return "image/svg+xml";
        if (lowerCasePath.endsWith(".gif")) return "image/gif";
        if (lowerCasePath.endsWith(".webp")) return "image/webp";
        if (lowerCasePath.endsWith(".woff")) return "font/woff";
        if (lowerCasePath.endsWith(".woff2")) return "font/woff2";
        if (lowerCasePath.endsWith(".ttf")) return "font/ttf";
        if (lowerCasePath.endsWith(".otf")) return "font/otf";
        if (lowerCasePath.endsWith(".map")) return "application/json";
        if (lowerCasePath.endsWith(".txt") || lowerCasePath.endsWith(".md")) {
            return "text/plain";
        }
        return "application/octet-stream";
    }

    /**
     * Returns the document id of the root of the picked tree.
     */
    private String getAccountsRootDocumentId() {
        if (accountsTreeUri == null) return null;
        try {
            return DocumentsContract.getTreeDocumentId(accountsTreeUri);
        } catch (Exception error) {
            return null;
        }
    }

    /**
     * Returns the document id of a document or of a picked tree Uri.
     *
     * A tree Uri (returned by ACTION_OPEN_DOCUMENT_TREE) has no document id:
     * DocumentsContract.getDocumentId throws for it, and the tree id must be
     * read with getTreeDocumentId instead. Reading the wrong one made every
     * write to the account folder fail, so a project could not be saved.
     */
    private String getDocumentIdForUri(Uri uri) {
        if (uri == null) return null;
        try {
            return DocumentsContract.getDocumentId(uri);
        } catch (Exception ignored) {
            try {
                return DocumentsContract.getTreeDocumentId(uri);
            } catch (Exception error) {
                return null;
            }
        }
    }

    /**
     * Finds a child directory of the given parent, creating it if needed.
     * Returns its Uri, or null on failure.
     */
    private Uri findOrCreateChildDirectory(Uri parentUri, String displayName) {
        if (parentUri == null || displayName == null || displayName.isEmpty()) {
            return null;
        }
        try {
            String parentDocumentId = getDocumentIdForUri(parentUri);
            if (parentDocumentId == null) return null;
            Uri childrenUri =
                    DocumentsContract.buildChildDocumentsUriUsingTree(
                            accountsTreeUri, parentDocumentId);
            try (Cursor cursor = getContentResolver().query(
                    childrenUri,
                    new String[] {
                            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                            DocumentsContract.Document.COLUMN_MIME_TYPE
                    },
                    null,
                    null,
                    null)) {
                if (cursor != null) {
                    while (cursor.moveToNext()) {
                        String name =
                                cursor.getString(
                                        cursor.getColumnIndexOrThrow(
                                                DocumentsContract.Document.COLUMN_DISPLAY_NAME));
                        String mime =
                                cursor.getString(
                                        cursor.getColumnIndexOrThrow(
                                                DocumentsContract.Document.COLUMN_MIME_TYPE));
                        if (displayName.equals(name)
                                && DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                            String id =
                                    cursor.getString(
                                            cursor.getColumnIndexOrThrow(
                                                    DocumentsContract.Document.COLUMN_DOCUMENT_ID));
                            return DocumentsContract.buildDocumentUriUsingTree(
                                    accountsTreeUri, id);
                        }
                    }
                }
            }
            // Not found: create it. createDocument needs a document Uri, not
            // the tree Uri the user picked.
            Uri parentDocumentUri =
                    DocumentsContract.buildDocumentUriUsingTree(
                            accountsTreeUri, parentDocumentId);
            Uri created =
                    DocumentsContract.createDocument(
                            getContentResolver(),
                            parentDocumentUri,
                            DocumentsContract.Document.MIME_TYPE_DIR,
                            displayName);
            return created;
        } catch (Exception error) {
            return null;
        }
    }

    /**
     * Returns the Uri of the "Accounts" folder, creating YourApp/Accounts as
     * needed. Returns null if no root is picked.
     */
    private Uri getAccountsFolderUri() {
        if (accountsTreeUri == null) return null;
        // Decide whether the picked root is already the app folder.
        Uri appFolderUri = accountsTreeUri;
        try {
            String rootName = null;
            try (Cursor cursor = getContentResolver().query(
                    accountsTreeUri,
                    new String[] { DocumentsContract.Document.COLUMN_DISPLAY_NAME },
                    null,
                    null,
                    null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    rootName =
                            cursor.getString(
                                    cursor.getColumnIndexOrThrow(
                                            DocumentsContract.Document.COLUMN_DISPLAY_NAME));
                }
            }
            if (!ACCOUNTS_APP_FOLDER.equals(rootName)) {
                Uri created = findOrCreateChildDirectory(accountsTreeUri, ACCOUNTS_APP_FOLDER);
                if (created != null) appFolderUri = created;
            }
        } catch (Exception ignored) {
            // Fall back to the picked root.
        }
        Uri accountsFolder =
                findOrCreateChildDirectory(appFolderUri, ACCOUNTS_SUBFOLDER);
        return accountsFolder;
    }

    /**
     * Exposed to the editor as "GDevelopNative".
     */
    private class NativeBridge {
        @JavascriptInterface
        public String getAppInfo() {
            return "{\"name\":\"GDevelop (community build)\",\"package\":\""
                    + getPackageName() + "\",\"version\":\"1.0.0\"}";
        }

        /**
         * Asks the user to pick the shared Documents root used for persistent
         * accounts. The result is delivered through window.onAccountsRootPicked.
         */
        @JavascriptInterface
        public String accountsPickRoot() {
            runOnUiThread(
                    () -> {
                        try {
                            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                            intent.addFlags(
                                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                                            | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                                            | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                            startActivityForResult(intent, ACCOUNTS_ROOT_REQUEST_CODE);
                        } catch (Exception error) {
                            if (webView != null) {
                                webView.evaluateJavascript(
                                        "window.onAccountsRootPicked && window.onAccountsRootPicked('');",
                                        null);
                            }
                        }
                    });
            return "ok";
        }

        /** Returns the persisted shared Documents root Uri, or an empty string. */
        @JavascriptInterface
        public String accountsGetRootUri() {
            return accountsTreeUri != null ? accountsTreeUri.toString() : "";
        }

        /**
         * Lists the account ids found under Accounts/. Returns a JSON array
         * string, e.g. ["acc1","acc2"].
         */
        @JavascriptInterface
        public String accountsList() {
            StringBuilder builder = new StringBuilder("[");
            Uri accountsFolder = getAccountsFolderUri();
            if (accountsFolder != null) {
                try {
                    String parentDocumentId = DocumentsContract.getDocumentId(accountsFolder);
                    Uri childrenUri =
                            DocumentsContract.buildChildDocumentsUriUsingTree(
                                    accountsTreeUri, parentDocumentId);
                    try (Cursor cursor = getContentResolver().query(
                            childrenUri,
                            new String[] {
                                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                                    DocumentsContract.Document.COLUMN_MIME_TYPE
                            },
                            null,
                            null,
                            null)) {
                        boolean first = true;
                        if (cursor != null) {
                            while (cursor.moveToNext()) {
                                String mime =
                                        cursor.getString(
                                                cursor.getColumnIndexOrThrow(
                                                        DocumentsContract.Document.COLUMN_MIME_TYPE));
                                if (!DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                                    continue;
                                }
                                String name =
                                        cursor.getString(
                                                cursor.getColumnIndexOrThrow(
                                                        DocumentsContract.Document.COLUMN_DISPLAY_NAME));
                                if (!first) builder.append(",");
                                first = false;
                                builder.append("\"").append(name.replace("\"", "\\\"")).append("\"");
                            }
                        }
                    }
                } catch (Exception ignored) {
                }
            }
            builder.append("]");
            return builder.toString();
        }

        /** Creates an account folder. Returns "ok" or "error:...". */
        @JavascriptInterface
        public String accountsCreate(String accountId) {
            if (accountId == null || accountId.trim().isEmpty()) {
                return "error:empty-id";
            }
            String safeId = accountId.trim().replaceAll("[^A-Za-z0-9_\\-]", "_");
            Uri accountsFolder = getAccountsFolderUri();
            if (accountsFolder == null) return "error:no-root";
            Uri created = findOrCreateChildDirectory(accountsFolder, safeId);
            if (created == null) return "error:create-failed";
            return "ok";
        }

        /** Returns the Uri of an account folder, or an empty string. */
        @JavascriptInterface
        public String accountsGetAccountUri(String accountId) {
            if (accountId == null || accountId.trim().isEmpty()) return "";
            String safeId = accountId.trim().replaceAll("[^A-Za-z0-9_\\-]", "_");
            Uri accountsFolder = getAccountsFolderUri();
            if (accountsFolder == null) return "";
            // Reuse findOrCreate? No: only return existing.
            try {
                String parentDocumentId = DocumentsContract.getDocumentId(accountsFolder);
                Uri childrenUri =
                        DocumentsContract.buildChildDocumentsUriUsingTree(
                                accountsTreeUri, parentDocumentId);
                try (Cursor cursor = getContentResolver().query(
                        childrenUri,
                        new String[] {
                                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                                DocumentsContract.Document.COLUMN_MIME_TYPE
                        },
                        null,
                        null,
                        null)) {
                    if (cursor != null) {
                        while (cursor.moveToNext()) {
                            String mime =
                                    cursor.getString(
                                            cursor.getColumnIndexOrThrow(
                                                    DocumentsContract.Document.COLUMN_MIME_TYPE));
                            if (!DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                                continue;
                            }
                            String name =
                                    cursor.getString(
                                            cursor.getColumnIndexOrThrow(
                                                    DocumentsContract.Document.COLUMN_DISPLAY_NAME));
                            if (safeId.equals(name)) {
                                String id =
                                        cursor.getString(
                                                cursor.getColumnIndexOrThrow(
                                                        DocumentsContract.Document.COLUMN_DOCUMENT_ID));
                                return DocumentsContract.buildDocumentUriUsingTree(
                                        accountsTreeUri, id).toString();
                            }
                        }
                    }
                }
            } catch (Exception ignored) {
            }
            return "";
        }

        /**
         * Ensures the standard subfolders (projects, assets, settings,
         * progress) exist under an account folder. Never deletes or mixes
         * files belonging to other accounts.
         */
        @JavascriptInterface
        public String accountsEnsureSubfolders(String accountId) {
            if (accountId == null || accountId.trim().isEmpty()) {
                return "error:empty-id";
            }
            String safeId = accountId.trim().replaceAll("[^A-Za-z0-9_\\-]", "_");
            Uri accountFolder = null;
            String accountUriString = accountsGetAccountUri(safeId);
            if (accountUriString.isEmpty()) {
                Uri accountsFolder = getAccountsFolderUri();
                if (accountsFolder == null) return "error:no-root";
                accountFolder = findOrCreateChildDirectory(accountsFolder, safeId);
                if (accountFolder == null) return "error:create-account-failed";
            } else {
                try {
                    accountFolder = Uri.parse(accountUriString);
                } catch (Exception error) {
                    return "error:bad-uri";
                }
            }
            String[] subfolders = new String[] { "projects", "assets", "settings", "progress" };
            for (String subfolder : subfolders) {
                Uri created = findOrCreateChildDirectory(accountFolder, subfolder);
                if (created == null) return "error:create-subfolder-failed";
            }
            return "ok";
        }

        /** Returns true only for the four supported subfolder names. */
        private boolean isValidSubfolder(String subfolder) {
            return "projects".equals(subfolder)
                    || "assets".equals(subfolder)
                    || "settings".equals(subfolder)
                    || "progress".equals(subfolder)
                    || "".equals(subfolder);
        }

        /**
         * Resolves the Uri of a subfolder under an account, creating the
         * account and subfolder if needed. Returns null on failure.
         */
        private Uri getOrCreateAccountSubfolderUri(String accountId, String subfolder) {
            if (accountId == null || accountId.trim().isEmpty()) return null;
            String safeId = accountId.trim().replaceAll("[^A-Za-z0-9_\\-]", "_");
            if (subfolder == null) subfolder = "";
            if (!isValidSubfolder(subfolder)) return null;
            Uri accountsFolder = getAccountsFolderUri();
            if (accountsFolder == null) return null;
            String accountUriString = accountsGetAccountUri(safeId);
            Uri accountFolder;
            if (accountUriString.isEmpty()) {
                accountFolder = findOrCreateChildDirectory(accountsFolder, safeId);
                if (accountFolder == null) return null;
            } else {
                try {
                    accountFolder = Uri.parse(accountUriString);
                } catch (Exception error) {
                    return null;
                }
            }
            if (subfolder.isEmpty()) return accountFolder;
            return findOrCreateChildDirectory(accountFolder, subfolder);
        }

        /**
         * Resolves the Uri of an existing subfolder under an account. Returns
         * null if the account or subfolder does not exist.
         */
        private Uri getExistingAccountSubfolderUri(String accountId, String subfolder) {
            if (accountId == null || accountId.trim().isEmpty()) return null;
            String safeId = accountId.trim().replaceAll("[^A-Za-z0-9_\\-]", "_");
            if (subfolder == null) subfolder = "";
            if (!isValidSubfolder(subfolder)) return null;
            String accountUriString = accountsGetAccountUri(safeId);
            if (accountUriString.isEmpty()) return null;
            Uri accountFolder;
            try {
                accountFolder = Uri.parse(accountUriString);
            } catch (Exception error) {
                return null;
            }
            if (subfolder.isEmpty()) return accountFolder;
            // Find existing child (do not create).
            try {
                String parentDocumentId = DocumentsContract.getDocumentId(accountFolder);
                Uri childrenUri =
                        DocumentsContract.buildChildDocumentsUriUsingTree(
                                accountsTreeUri, parentDocumentId);
                try (Cursor cursor = getContentResolver().query(
                        childrenUri,
                        new String[] {
                                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                                DocumentsContract.Document.COLUMN_MIME_TYPE
                        },
                        null,
                        null,
                        null)) {
                    if (cursor != null) {
                        while (cursor.moveToNext()) {
                            String mime =
                                    cursor.getString(
                                            cursor.getColumnIndexOrThrow(
                                                    DocumentsContract.Document.COLUMN_MIME_TYPE));
                            if (!DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                                continue;
                            }
                            String name =
                                    cursor.getString(
                                            cursor.getColumnIndexOrThrow(
                                                    DocumentsContract.Document.COLUMN_DISPLAY_NAME));
                            if (subfolder.equals(name)) {
                                String id =
                                        cursor.getString(
                                                cursor.getColumnIndexOrThrow(
                                                        DocumentsContract.Document.COLUMN_DOCUMENT_ID));
                                return DocumentsContract.buildDocumentUriUsingTree(
                                        accountsTreeUri, id);
                            }
                        }
                    }
                }
            } catch (Exception ignored) {
            }
            return null;
        }

        /**
         * Finds the Uri of an existing file inside a parent folder. Returns
         * null if it does not exist.
         */
        private Uri findExistingFileUri(Uri parentUri, String fileName) {
            if (parentUri == null || fileName == null || fileName.isEmpty()) return null;
            String safeName = sanitizeFileName(fileName);
            try {
                String parentDocumentId = DocumentsContract.getDocumentId(parentUri);
                Uri childrenUri =
                        DocumentsContract.buildChildDocumentsUriUsingTree(
                                accountsTreeUri, parentDocumentId);
                try (Cursor cursor = getContentResolver().query(
                        childrenUri,
                        new String[] {
                                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                                DocumentsContract.Document.COLUMN_MIME_TYPE
                        },
                        null,
                        null,
                        null)) {
                    if (cursor != null) {
                        while (cursor.moveToNext()) {
                            String mime =
                                    cursor.getString(
                                            cursor.getColumnIndexOrThrow(
                                                    DocumentsContract.Document.COLUMN_MIME_TYPE));
                            if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                                continue;
                            }
                            String name =
                                    cursor.getString(
                                            cursor.getColumnIndexOrThrow(
                                                    DocumentsContract.Document.COLUMN_DISPLAY_NAME));
                            if (safeName.equals(name)) {
                                String id =
                                        cursor.getString(
                                                cursor.getColumnIndexOrThrow(
                                                        DocumentsContract.Document.COLUMN_DOCUMENT_ID));
                                return DocumentsContract.buildDocumentUriUsingTree(
                                        accountsTreeUri, id);
                            }
                        }
                    }
                }
            } catch (Exception ignored) {
            }
            return null;
        }

        /**
         * Lists the files in a subfolder of an account. Returns a JSON array
         * of file names (strings). Never touches other accounts.
         */
        @JavascriptInterface
        public String accountsListFiles(String accountId, String subfolder) {
            StringBuilder builder = new StringBuilder("[");
            Uri folder = getExistingAccountSubfolderUri(accountId, subfolder);
            if (folder != null) {
                try {
                    String parentDocumentId = DocumentsContract.getDocumentId(folder);
                    Uri childrenUri =
                            DocumentsContract.buildChildDocumentsUriUsingTree(
                                    accountsTreeUri, parentDocumentId);
                    try (Cursor cursor = getContentResolver().query(
                            childrenUri,
                            new String[] {
                                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                                    DocumentsContract.Document.COLUMN_MIME_TYPE
                            },
                            null,
                            null,
                            null)) {
                        boolean first = true;
                        if (cursor != null) {
                            while (cursor.moveToNext()) {
                                String mime =
                                        cursor.getString(
                                                cursor.getColumnIndexOrThrow(
                                                        DocumentsContract.Document.COLUMN_MIME_TYPE));
                                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                                    continue;
                                }
                                String name =
                                        cursor.getString(
                                                cursor.getColumnIndexOrThrow(
                                                        DocumentsContract.Document.COLUMN_DISPLAY_NAME));
                                if (!first) builder.append(",");
                                first = false;
                                builder.append("\"").append(name.replace("\"", "\\\"")).append("\"");
                            }
                        }
                    }
                } catch (Exception ignored) {
                }
            }
            builder.append("]");
            return builder.toString();
        }

        /**
         * Reports whether a file exists in a subfolder of an account.
         */
        @JavascriptInterface
        public String accountsFileExists(String accountId, String subfolder, String fileName) {
            Uri folder = getExistingAccountSubfolderUri(accountId, subfolder);
            if (folder == null) return "false";
            Uri existing = findExistingFileUri(folder, fileName);
            return existing != null ? "true" : "false";
        }

        /**
         * Reads a file from an account subfolder and returns its content as a
         * base64 string. Returns an empty string on failure.
         */
        @JavascriptInterface
        public String accountsReadFile(String accountId, String subfolder, String fileName) {
            Uri folder = getExistingAccountSubfolderUri(accountId, subfolder);
            if (folder == null) return "";
            Uri fileUri = findExistingFileUri(folder, fileName);
            if (fileUri == null) return "";
            try (InputStream inputStream = getContentResolver().openInputStream(fileUri)) {
                if (inputStream == null) return "";
                ByteArrayOutputStream outputStream = new ByteArrayOutputStream();
                copyStream(inputStream, outputStream);
                return Base64.encodeToString(outputStream.toByteArray(), Base64.NO_WRAP);
            } catch (Exception error) {
                return "";
            }
        }

        /**
         * Writes a file (given as base64) into an account subfolder. Does not
         * touch files in other accounts. If the file already exists and
         * overwrite is false, returns "exists" without modifying it. If
         * overwrite is true, replaces the content.
         *
         * @param overwrite "true" or "false" (string, for JS convenience).
         */
        @JavascriptInterface
        public String accountsWriteFile(
                String accountId,
                String subfolder,
                String fileName,
                String base64Data,
                String overwrite) {
            if (fileName == null || fileName.trim().isEmpty()) {
                return "error:empty-name";
            }
            Uri folder = getOrCreateAccountSubfolderUri(accountId, subfolder);
            if (folder == null) return "error:no-folder";
            String safeName = sanitizeFileName(fileName);
            boolean allowOverwrite = "true".equalsIgnoreCase(overwrite);
            Uri existing = findExistingFileUri(folder, safeName);
            if (existing != null && !allowOverwrite) {
                return "exists";
            }
            try {
                byte[] content = Base64.decode(
                        base64Data == null ? "" : base64Data, Base64.DEFAULT);
                Uri targetUri = existing;
                if (targetUri == null) {
                    String mime = guessMimeType(safeName);
                    targetUri = DocumentsContract.createDocument(
                            getContentResolver(),
                            folder,
                            mime,
                            safeName);
                    if (targetUri == null) return "error:create-failed";
                }
                try (OutputStream outputStream =
                        getContentResolver().openOutputStream(targetUri, "wt")) {
                    if (outputStream == null) return "error:cannot-open";
                    outputStream.write(content);
                }
                return "ok";
            } catch (Exception error) {
                return "error:" + error.getMessage();
            }
        }

        /**
         * Returns a JSON object describing the account folders detected on the
         * device (account ids). Useful after a reinstall to restore accounts.
         */
        @JavascriptInterface
        public String accountsDetect() {
            // accountsList already returns the account ids; this is a stable
            // alias used by the restore flow.
            return accountsList();
        }

        /**
         * Opens a page in the device browser.
         *
         * Sign in providers (Google in particular) refuse to authorize an
         * embedded WebView, so the login page opened by the editor is shown in
         * the browser. The editor keeps listening on its authorization
         * WebSocket, which receives the token once the browser is done.
         *
         * @return "ok" or "error:<reason>".
         */
        @JavascriptInterface
        public String openExternalUrl(String url) {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                return "ok";
            } catch (Exception error) {
                return "error:" + error.getMessage();
            }
        }

        /**
         * Writes a file of a game preview. Called by the editor instead of
         * (in addition to) storing preview files in IndexedDB, so that the
         * WebView can serve them without a service worker.
         *
         * @param relativePath path below the preview directory, starting with
         * a slash (for example "/1/preview/index.html").
         * @return "ok" or "error:<reason>".
         */
        @JavascriptInterface
        public String writePreviewFile(String relativePath, String base64Content) {
            try {
                File previewRoot = new File(getFilesDir(), "preview");
                File file = new File(previewRoot, relativePath);
                if (!file.getCanonicalPath()
                        .startsWith(previewRoot.getCanonicalPath() + File.separator)) {
                    return "error:invalid-path";
                }
                File parent = file.getParentFile();
                if (parent != null && !parent.exists() && !parent.mkdirs()) {
                    return "error:cannot-create-directory";
                }
                byte[] content = Base64.decode(base64Content, Base64.DEFAULT);
                try (FileOutputStream outputStream = new FileOutputStream(file)) {
                    outputStream.write(content);
                }
                return "ok";
            } catch (Exception error) {
                return "error:" + error.getMessage();
            }
        }

        /**
         * Downloads a resource the editor could not download itself.
         *
         * The editor runs from a virtual origin on the device: a cross-origin
         * resource whose server does not allow this origin makes `fetch` fail
         * ("Failed to fetch"), which stops a game export. The download is made
         * here, without CORS, and given back as a data URL.
         *
         * @return "ok\\n<content type>\\n<base64 content>" or "error:<reason>".
         */
        @JavascriptInterface
        public String fetchUrlAsBase64(String url) {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(url).openConnection();
                connection.setRequestMethod("GET");
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(60000);
                connection.setInstanceFollowRedirects(true);
                connection.setRequestProperty("Accept", "*/*");

                int status = connection.getResponseCode();
                if (status < 200 || status >= 300) {
                    return "error:http-" + status;
                }
                String contentType = connection.getContentType();
                if (contentType == null || contentType.isEmpty()) {
                    contentType = "application/octet-stream";
                }

                ByteArrayOutputStream outputStream = new ByteArrayOutputStream();
                try (InputStream inputStream = connection.getInputStream()) {
                    byte[] buffer = new byte[16384];
                    int read;
                    while ((read = inputStream.read(buffer)) != -1) {
                        outputStream.write(buffer, 0, read);
                    }
                }
                return "ok\n" + contentType + "\n"
                        + Base64.encodeToString(outputStream.toByteArray(), Base64.NO_WRAP);
            } catch (Exception error) {
                return "error:" + error.getMessage();
            } finally {
                if (connection != null) connection.disconnect();
            }
        }

        /**
         * Deletes the files of a preview directory (used when a preview is
         * re-exported and old files must not be served anymore).
         */
        @JavascriptInterface
        public String clearPreviewFiles(String relativePath) {
            try {
                File previewRoot = new File(getFilesDir(), "preview");
                File directory = new File(previewRoot, relativePath);
                if (!directory.getCanonicalPath()
                        .startsWith(previewRoot.getCanonicalPath())) {
                    return "error:invalid-path";
                }
                deleteRecursively(directory);
                return "ok";
            } catch (Exception error) {
                return "error:" + error.getMessage();
            }
        }

        /** State of the Google Drive connection and of the running operation. */
        @JavascriptInterface
        public String driveGetState() {
            try {
                JSONObject state = new JSONObject();
                state.put("available", true);
                state.put("clientId", googleDriveClient.getClientId());
                state.put("signedIn", googleDriveClient.isSignedIn());
                state.put("email", googleDriveClient.getEmail());
                state.put("rootFolderName", GoogleDriveClient.ROOT_FOLDER_NAME);
                state.put("auth", driveAuthState);
                state.put("authError", driveAuthError);
                state.put("task", driveTaskState);
                state.put("taskLabel", driveTaskLabel);
                state.put("taskProgress", driveTaskProgress);
                state.put("taskError", driveTaskError);
                state.put("taskResult", driveTaskResult);
                return state.toString();
            } catch (Exception error) {
                return "{\"available\":true,\"auth\":\"error\",\"authError\":\"state\"}";
            }
        }

        /** OAuth client id used to sign in (created by the user). */
        @JavascriptInterface
        public String driveSetClientId(String clientId) {
            googleDriveClient.setClientId(clientId);
            return "ok";
        }

        /**
         * Opens the Google sign in page in the device browser and waits for
         * the authorization code on a loopback server. The editor polls
         * {@link #driveGetState()} to know when the sign in is done.
         */
        @JavascriptInterface
        public String driveSignIn() {
            if (googleDriveClient.getClientId().isEmpty()) {
                driveAuthState = "error";
                driveAuthError = "no-client-id";
                return "error:no-client-id";
            }
            driveAuthState = "pending";
            driveAuthError = "";
            new Thread(
                            () -> {
                                try {
                                    googleDriveClient.signIn();
                                    driveAuthError = "";
                                    driveAuthState = "done";
                                } catch (Exception error) {
                                    driveAuthError = describeDriveError(error);
                                    driveAuthState = "error";
                                }
                            })
                    .start();
            return "ok";
        }

        @JavascriptInterface
        public String driveSignOut() {
            googleDriveClient.signOut();
            driveAuthState = "idle";
            driveAuthError = "";
            driveProjectFolderId = "";
            return "ok";
        }

        /**
         * Creates (or finds) the folder of the project in the user's Drive.
         * The editor then uploads the project files one by one.
         */
        @JavascriptInterface
        public String driveStartBackup(String projectName) {
            final String name =
                    projectName == null || projectName.trim().isEmpty()
                            ? "GDevelop project"
                            : projectName.trim();
            startDriveTask(
                    "Creating the project folder in Google Drive",
                    () -> {
                        String folderId = googleDriveClient.getProjectFolderId(name);
                        driveProjectFolderId = folderId;
                        JSONObject result = new JSONObject();
                        result.put("folderId", folderId);
                        result.put("folderName", name);
                        result.put("rootFolderName", GoogleDriveClient.ROOT_FOLDER_NAME);
                        return result.toString();
                    });
            return "ok";
        }

        /**
         * Starts a file upload. The editor sends its content by chunks (so
         * that big resources do not have to be transferred in one call) and
         * {@link #driveUploadFinish()} uploads it to Drive.
         */
        @JavascriptInterface
        public String driveUploadBegin(String relativePath, String mimeType) {
            synchronized (driveStateLock) {
                try {
                    File directory = new File(getCacheDir(), "drive-upload");
                    if (!directory.exists() && !directory.mkdirs()) {
                        return "error:cannot-create-directory";
                    }
                    String safeName =
                            sanitizeFileName(
                                    (relativePath == null ? "file" : relativePath)
                                            .replace('/', '-'));
                    pendingDriveUploadFile = new File(directory, safeName);
                    try (FileOutputStream outputStream =
                            new FileOutputStream(pendingDriveUploadFile)) {
                        // Truncate any previous content.
                    }
                    pendingDriveUploadPath = relativePath == null ? "" : relativePath;
                    pendingDriveUploadMimeType = mimeType == null ? "" : mimeType;
                    return "ok";
                } catch (Exception error) {
                    return "error:" + error.getMessage();
                }
            }
        }

        /** Appends a base64 chunk to the file being prepared for Drive. */
        @JavascriptInterface
        public String driveUploadAppend(String base64Chunk) {
            synchronized (driveStateLock) {
                if (pendingDriveUploadFile == null) return "error:no-upload-started";
                try (FileOutputStream outputStream =
                        new FileOutputStream(pendingDriveUploadFile, true)) {
                    outputStream.write(Base64.decode(base64Chunk, Base64.DEFAULT));
                    return "ok";
                } catch (Exception error) {
                    return "error:" + error.getMessage();
                }
            }
        }

        /** Uploads the prepared file to the project folder in Drive. */
        @JavascriptInterface
        public String driveUploadFinish() {
            final File file;
            final String path;
            final String mimeType;
            final String folderId;
            synchronized (driveStateLock) {
                if (pendingDriveUploadFile == null) return "error:no-upload-started";
                folderId = driveProjectFolderId;
                if (folderId.isEmpty()) return "error:no-project-folder";
                file = pendingDriveUploadFile;
                path = pendingDriveUploadPath;
                mimeType = pendingDriveUploadMimeType;
                pendingDriveUploadFile = null;
                pendingDriveUploadPath = "";
                pendingDriveUploadMimeType = "";
            }
            startDriveTask(
                    "Uploading " + path + " to Google Drive",
                    () -> {
                        try {
                            googleDriveClient.uploadFile(
                                    folderId,
                                    path,
                                    mimeType,
                                    file,
                                    (uploaded, total) -> {
                                        if (total > 0) {
                                            driveTaskProgress =
                                                    (double) uploaded / (double) total;
                                        }
                                    });
                        } finally {
                            file.delete();
                        }
                        JSONObject result = new JSONObject();
                        result.put("path", path);
                        return result.toString();
                    });
            return "ok";
        }

        /** Cancels a file that could not be uploaded. */
        @JavascriptInterface
        public String driveUploadCancel() {
            synchronized (driveStateLock) {
                if (pendingDriveUploadFile != null) {
                    pendingDriveUploadFile.delete();
                    pendingDriveUploadFile = null;
                }
                pendingDriveUploadPath = "";
                pendingDriveUploadMimeType = "";
            }
            return "ok";
        }

        /**
         * Reads the free space of the Drive of the account, so that the editor
         * can warn the user when the Drive is too small for the project.
         */
        @JavascriptInterface
        public String driveGetStorageQuota() {
            startDriveTask(
                    "Checking the free space of Google Drive",
                    () -> googleDriveClient.getStorageQuota().toString());
            return "ok";
        }

        /** Lists the project folders and files stored in the application folder. */
        @JavascriptInterface
        public String driveListProjects() {
            startDriveTask(
                    "Loading Google Drive",
                    () -> {
                        JSONObject result = new JSONObject();
                        result.put("items", googleDriveClient.listBackups());
                        result.put("rootFolderName", GoogleDriveClient.ROOT_FOLDER_NAME);
                        return result.toString();
                    });
            return "ok";
        }

        /**
         * Downloads a project folder or a project file from Google Drive.
         * The editor reads it by chunks with {@link #driveDownloadChunk}.
         */
        @JavascriptInterface
        public String driveDownloadBegin(String itemId) {
            final String id = itemId == null ? "" : itemId;
            if (id.isEmpty()) return "error:no-item";
            startDriveTask(
                    "Downloading the project from Google Drive",
                    () -> {
                        File directory = new File(getCacheDir(), "drive-download");
                        if (!directory.exists() && !directory.mkdirs()) {
                            throw new IOException("cannot-create-directory");
                        }
                        File target = new File(directory, "project-download");
                        JSONObject result = googleDriveClient.downloadProject(id, target);
                        driveDownloadedFile = target;
                        return result.toString();
                    });
            return "ok";
        }

        /** Reads a chunk of the downloaded project file (base64). */
        @JavascriptInterface
        public String driveDownloadChunk(long offset, long length) {
            File file = driveDownloadedFile;
            if (file == null || !file.exists()) return "";
            try (RandomAccessFile randomAccessFile = new RandomAccessFile(file, "r")) {
                long size = randomAccessFile.length();
                if (offset < 0 || offset >= size || length <= 0) return "";
                int bytesToRead = (int) Math.min(length, size - offset);
                byte[] buffer = new byte[bytesToRead];
                randomAccessFile.seek(offset);
                randomAccessFile.readFully(buffer);
                return Base64.encodeToString(buffer, Base64.NO_WRAP);
            } catch (Exception error) {
                return "";
            }
        }

        @JavascriptInterface
        public void showMessage(String message) {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, message, Toast.LENGTH_LONG).show());
        }

        /**
         * Save a file (exported game archive, project file...) on the device.
         * Returns "ok:<path>" on success, "error:<reason>" otherwise.
         */
        @JavascriptInterface
        public String saveFile(String fileName, String base64Data, String mimeType) {
            try {
                byte[] content = Base64.decode(base64Data, Base64.DEFAULT);
                String safeFileName = sanitizeFileName(fileName);
                String type = (mimeType == null || mimeType.isEmpty())
                        ? "application/octet-stream"
                        : mimeType;

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeFileName);
                    values.put(MediaStore.Downloads.MIME_TYPE, type);
                    values.put(MediaStore.Downloads.IS_PENDING, 1);
                    Uri collection = MediaStore.Downloads.getContentUri(
                            MediaStore.VOLUME_EXTERNAL_PRIMARY);
                    Uri item = getContentResolver().insert(collection, values);
                    if (item == null) return "error:no-download-collection";

                    try (OutputStream outputStream = getContentResolver().openOutputStream(item)) {
                        if (outputStream == null) return "error:cannot-open";
                        outputStream.write(content);
                    }
                    values.clear();
                    values.put(MediaStore.Downloads.IS_PENDING, 0);
                    getContentResolver().update(item, values, null, null);
                    return "ok:Downloads/" + safeFileName;
                }

                File directory = new File(getExternalFilesDir(null), "Downloads");
                if (!directory.exists() && !directory.mkdirs()) {
                    return "error:cannot-create-directory";
                }
                File outputFile = new File(directory, safeFileName);
                try (FileOutputStream outputStream = new FileOutputStream(outputFile)) {
                    outputStream.write(content);
                }
                return "ok:" + outputFile.getAbsolutePath();
            } catch (Exception error) {
                return "error:" + error.getMessage();
            }
        }
    }

    private static void deleteRecursively(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) deleteRecursively(child);
            }
        }
        // Ignore failures: these files are only a cache of previews.
        file.delete();
    }

    private static String sanitizeFileName(String fileName) {
        if (fileName == null || fileName.trim().isEmpty()) return "gdevelop-file";
        String sanitized = fileName.replaceAll("[\\\\/:*?\"<>|]", "-").trim();
        return sanitized.isEmpty() ? "gdevelop-file" : sanitized;
    }

    private static final String DOWNLOAD_PATCH_SCRIPT =
            "(function() {" +
            "  if (window.__gdNativeDownloadPatchInstalled) return;" +
            "  window.__gdNativeDownloadPatchInstalled = true;" +
            "  var originalClick = HTMLAnchorElement.prototype.click;" +
            "  HTMLAnchorElement.prototype.click = function() {" +
            "    var self = this;" +
            "    var href = self.href || '';" +
            "    var isBlobOrData = href.indexOf('blob:') === 0 || href.indexOf('data:') === 0;" +
            "    if (!self.download || !isBlobOrData || !window.GDevelopNative) {" +
            "      return originalClick.apply(self, arguments);" +
            "    }" +
            "    fetch(href)" +
            "      .then(function(response) { return response.blob(); })" +
            "      .then(function(blob) {" +
            "        return new Promise(function(resolve, reject) {" +
            "          var reader = new FileReader();" +
            "          reader.onload = function() { resolve(String(reader.result)); };" +
            "          reader.onerror = reject;" +
            "          reader.readAsDataURL(blob);" +
            "        }).then(function(dataUrl) {" +
            "          var base64 = dataUrl.substring(dataUrl.indexOf(',') + 1);" +
            "          var mimeEnd = dataUrl.indexOf(';');" +
            "          var mime = mimeEnd > 5 ? dataUrl.substring(5, mimeEnd) : blob.type;" +
            "          var result = window.GDevelopNative.saveFile(self.download, base64, mime);" +
            "          window.GDevelopNative.showMessage(" +
            "            result.indexOf('ok:') === 0" +
            "              ? 'Saved: ' + result.substring(3)" +
            "              : 'The file could not be saved (' + result + ').'" +
            "          );" +
            "        });" +
            "      })" +
            "      .catch(function() {" +
            "        window.GDevelopNative.showMessage('The file could not be saved.');" +
            "      });" +
            "  };" +
            "})();";
}
