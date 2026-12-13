package org.gdevelopmod.editor;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;

/**
 * Google Drive access for the projects stored on the device.
 *
 * The user signs in with their own Google account: the authorization page is
 * opened in the device browser (Google refuses to authorize an embedded
 * WebView) and the code is sent back to a small loopback server started here,
 * then exchanged for an access token with PKCE. The refresh token is kept, so
 * the sign in is only needed once.
 *
 * Only the "drive.file" scope is requested: the application can only see the
 * files and folders it created, never the rest of the Drive.
 *
 * The APK is built without Gradle and without Google Play services, so this
 * uses the plain OAuth 2.0 + Drive REST APIs over HTTPS instead of a client
 * library. The OAuth client id (an "Desktop app" client created for free in
 * the Google Cloud console) is entered by the user in the editor.
 */
final class GoogleDriveClient {
    static final String PREFERENCES_NAME = "gdevelop-drive";

    private static final String CLIENT_ID_PREFERENCE = "client-id";
    private static final String REFRESH_TOKEN_PREFERENCE = "refresh-token";
    private static final String EMAIL_PREFERENCE = "email";

    static final String ROOT_FOLDER_NAME = "GDevelop ++";

    private static final String FOLDER_MIME_TYPE =
            "application/vnd.google-apps.folder";
    private static final String AUTH_ENDPOINT =
            "https://accounts.google.com/o/oauth2/v2/auth";
    private static final String TOKEN_ENDPOINT =
            "https://oauth2.googleapis.com/token";
    private static final String DRIVE_API = "https://www.googleapis.com/drive/v3";
    private static final String DRIVE_UPLOAD =
            "https://www.googleapis.com/upload/drive/v3";
    private static final String SCOPE = "https://www.googleapis.com/auth/drive.file";

    private final Activity activity;
    private final SharedPreferences preferences;

    private String accessToken = "";
    private long accessTokenExpiration = 0L;
    private String rootFolderId = "";

    GoogleDriveClient(Activity activity) {
        this.activity = activity;
        this.preferences =
                activity.getSharedPreferences(PREFERENCES_NAME, Activity.MODE_PRIVATE);
    }

    String getClientId() {
        String clientId = preferences.getString(CLIENT_ID_PREFERENCE, "");
        return clientId != null ? clientId.trim() : "";
    }

    void setClientId(String clientId) {
        preferences
                .edit()
                .putString(
                        CLIENT_ID_PREFERENCE,
                        clientId == null ? "" : clientId.trim())
                .apply();
        accessToken = "";
        accessTokenExpiration = 0L;
        rootFolderId = "";
    }

    String getEmail() {
        String email = preferences.getString(EMAIL_PREFERENCE, "");
        return email != null ? email : "";
    }

    boolean isSignedIn() {
        String refreshToken = preferences.getString(REFRESH_TOKEN_PREFERENCE, "");
        return !getClientId().isEmpty()
                && refreshToken != null
                && !refreshToken.isEmpty();
    }

    void signOut() {
        preferences
                .edit()
                .remove(REFRESH_TOKEN_PREFERENCE)
                .remove(EMAIL_PREFERENCE)
                .apply();
        accessToken = "";
        accessTokenExpiration = 0L;
        rootFolderId = "";
    }

    /**
     * Runs the whole sign in: opens the Google authorization page in the
     * browser, waits for the redirect on a loopback server, then stores the
     * tokens. Blocking: must be called from a background thread.
     */
    void signIn() throws Exception {
        String clientId = getClientId();
        if (clientId.isEmpty()) throw new IOException("no-client-id");

        String codeVerifier = randomToken(64);
        String codeChallenge = base64Url(sha256(codeVerifier));
        String state = randomToken(24);

        ServerSocket serverSocket =
                new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"));
        try {
            serverSocket.setSoTimeout(6 * 60 * 1000);
            int port = serverSocket.getLocalPort();
            String redirectUri = "http://127.0.0.1:" + port + "/";
            String authorizationUrl =
                    AUTH_ENDPOINT
                            + "?client_id="
                            + encode(clientId)
                            + "&redirect_uri="
                            + encode(redirectUri)
                            + "&response_type=code"
                            + "&scope="
                            + encode(SCOPE)
                            + "&code_challenge="
                            + encode(codeChallenge)
                            + "&code_challenge_method=S256"
                            + "&access_type=offline"
                            + "&prompt=consent"
                            + "&include_granted_scopes=true"
                            + "&state="
                            + encode(state);

            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(authorizationUrl));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);

            String code = "";
            String returnedState = "";
            String error = "";
            try (Socket socket = serverSocket.accept()) {
                BufferedReader reader =
                        new BufferedReader(
                                new InputStreamReader(
                                        socket.getInputStream(), StandardCharsets.UTF_8));
                String requestLine = reader.readLine();
                String path = "/";
                if (requestLine != null && requestLine.startsWith("GET ")) {
                    int end = requestLine.indexOf(' ');
                    path =
                            end > 4
                                    ? requestLine.substring(4, end)
                                    : requestLine.substring(4);
                }
                Uri callback = Uri.parse("http://127.0.0.1" + path);
                code = emptyIfNull(callback.getQueryParameter("code"));
                returnedState = emptyIfNull(callback.getQueryParameter("state"));
                error = emptyIfNull(callback.getQueryParameter("error"));
                writeBrowserResponse(socket, error.isEmpty() && !code.isEmpty());
            }

            if (!error.isEmpty()) throw new IOException("authorization-" + error);
            if (code.isEmpty()) throw new IOException("no-authorization-code");
            if (!state.equals(returnedState)) throw new IOException("invalid-state");

            exchangeAuthorizationCode(clientId, code, codeVerifier, redirectUri);
            loadAccountEmail();
        } finally {
            try {
                serverSocket.close();
            } catch (IOException ignored) {
                // The server is only used for this sign in.
            }
        }
    }

    private void exchangeAuthorizationCode(
            String clientId, String code, String codeVerifier, String redirectUri)
            throws Exception {
        String body =
                "code="
                        + encode(code)
                        + "&client_id="
                        + encode(clientId)
                        + "&code_verifier="
                        + encode(codeVerifier)
                        + "&grant_type=authorization_code"
                        + "&redirect_uri="
                        + encode(redirectUri);
        byte[] responseBytes =
                httpRequest(
                        "POST",
                        TOKEN_ENDPOINT,
                        body.getBytes(StandardCharsets.UTF_8),
                        "application/x-www-form-urlencoded",
                        null);
        JSONObject response =
                new JSONObject(new String(responseBytes, StandardCharsets.UTF_8));
        String token = response.optString("access_token", "");
        String refreshToken = response.optString("refresh_token", "");
        if (token.isEmpty()) throw new IOException("no-access-token");
        accessToken = token;
        accessTokenExpiration =
                System.currentTimeMillis()
                        + response.optLong("expires_in", 3600L) * 1000L;
        if (!refreshToken.isEmpty()) {
            preferences
                    .edit()
                    .putString(REFRESH_TOKEN_PREFERENCE, refreshToken)
                    .apply();
        }
    }

    private void loadAccountEmail() {
        try {
            byte[] response =
                    apiRequest(
                            "GET",
                            DRIVE_API + "/about?fields=user(emailAddress)",
                            null,
                            null);
            JSONObject user =
                    new JSONObject(new String(response, StandardCharsets.UTF_8))
                            .optJSONObject("user");
            String email = user != null ? user.optString("emailAddress", "") : "";
            if (!email.isEmpty()) {
                preferences.edit().putString(EMAIL_PREFERENCE, email).apply();
            }
        } catch (Exception ignored) {
            // The email is only shown in the editor: the sign in still worked.
        }
    }

    private String accessToken() throws Exception {
        if (!accessToken.isEmpty()
                && System.currentTimeMillis() < accessTokenExpiration - 60000L) {
            return accessToken;
        }
        String refreshToken =
                preferences.getString(REFRESH_TOKEN_PREFERENCE, "");
        if (refreshToken == null || refreshToken.isEmpty()) {
            throw new IOException("not-signed-in");
        }
        String body =
                "client_id="
                        + encode(getClientId())
                        + "&refresh_token="
                        + encode(refreshToken)
                        + "&grant_type=refresh_token";
        byte[] responseBytes =
                httpRequest(
                        "POST",
                        TOKEN_ENDPOINT,
                        body.getBytes(StandardCharsets.UTF_8),
                        "application/x-www-form-urlencoded",
                        null);
        JSONObject response =
                new JSONObject(new String(responseBytes, StandardCharsets.UTF_8));
        String token = response.optString("access_token", "");
        if (token.isEmpty()) {
            signOut();
            throw new IOException("not-signed-in");
        }
        accessToken = token;
        accessTokenExpiration =
                System.currentTimeMillis()
                        + response.optLong("expires_in", 3600L) * 1000L;
        return accessToken;
    }

    private byte[] apiRequest(String method, String url, byte[] body, String contentType)
            throws Exception {
        return httpRequest(method, url, body, contentType, accessToken());
    }

    private byte[] httpRequest(
            String method,
            String url,
            byte[] body,
            String contentType,
            String bearerToken)
            throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setRequestMethod(method);
        connection.setConnectTimeout(30000);
        connection.setReadTimeout(120000);
        connection.setRequestProperty("Accept", "application/json");
        if (bearerToken != null && !bearerToken.isEmpty()) {
            connection.setRequestProperty("Authorization", "Bearer " + bearerToken);
        }
        if (contentType != null && !contentType.isEmpty()) {
            connection.setRequestProperty("Content-Type", contentType);
        }
        if (body != null) {
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(body.length);
            try (OutputStream outputStream = connection.getOutputStream()) {
                outputStream.write(body);
            }
        }
        int status = connection.getResponseCode();
        InputStream stream =
                status >= 200 && status < 300
                        ? connection.getInputStream()
                        : connection.getErrorStream();
        byte[] response = readFully(stream);
        if (status < 200 || status >= 300) {
            throw new IOException(
                    "http-"
                            + status
                            + ": "
                            + snippet(new String(response, StandardCharsets.UTF_8)));
        }
        return response;
    }

    private JSONArray listFiles(String query) throws Exception {
        String url =
                DRIVE_API
                        + "/files?pageSize=1000&spaces=drive&orderBy=modifiedTime%20desc&fields="
                        + encode("files(id,name,mimeType,modifiedTime,size)")
                        + "&q="
                        + encode(query);
        JSONObject response =
                new JSONObject(
                        new String(apiRequest("GET", url, null, null), StandardCharsets.UTF_8));
        JSONArray files = response.optJSONArray("files");
        return files != null ? files : new JSONArray();
    }

    private String findFolder(String parentId, String name) throws Exception {
        JSONArray files =
                listFiles(
                        "name = '"
                                + escapeQuery(name)
                                + "' and mimeType = '"
                                + FOLDER_MIME_TYPE
                                + "' and trashed = false and '"
                                + parentId
                                + "' in parents");
        for (int index = 0; index < files.length(); index++) {
            String id = files.getJSONObject(index).optString("id", "");
            if (!id.isEmpty()) return id;
        }
        return "";
    }

    private String createFolder(String parentId, String name) throws Exception {
        JSONObject metadata = new JSONObject();
        metadata.put("name", name);
        metadata.put("mimeType", FOLDER_MIME_TYPE);
        metadata.put("parents", new JSONArray().put(parentId));
        JSONObject response =
                new JSONObject(
                        new String(
                                apiRequest(
                                        "POST",
                                        DRIVE_API + "/files?fields=id",
                                        metadata.toString().getBytes(StandardCharsets.UTF_8),
                                        "application/json"),
                                StandardCharsets.UTF_8));
        return response.optString("id", "");
    }

    private String getOrCreateFolder(String parentId, String name) throws Exception {
        String existingId = findFolder(parentId, name);
        if (!existingId.isEmpty()) return existingId;
        String createdId = createFolder(parentId, name);
        if (createdId.isEmpty()) throw new IOException("cannot-create-folder");
        return createdId;
    }

    /** Folder "GDevelop ++" at the root of the Drive, created if needed. */
    String getRootFolderId() throws Exception {
        if (!rootFolderId.isEmpty()) return rootFolderId;
        rootFolderId = getOrCreateFolder("root", ROOT_FOLDER_NAME);
        return rootFolderId;
    }

    /**
     * Creates (or finds) the folder of a project, named after the project.
     *
     * @return the id of the folder.
     */
    String getProjectFolderId(String projectName) throws Exception {
        String name = projectName == null ? "" : projectName.trim();
        if (name.isEmpty()) name = "GDevelop project";
        return getOrCreateFolder(getRootFolderId(), name);
    }

    /**
     * Uploads a local file to the project folder, creating the intermediate
     * folders of the path (for example "assets/hero.png"). A file with the
     * same name is replaced.
     *
     * @param onProgress called with the number of bytes uploaded so far (may
     *     be null).
     */
    void uploadFile(
            String projectFolderId,
            String relativePath,
            String mimeType,
            File file,
            ProgressListener onProgress)
            throws Exception {
        String parentId = projectFolderId;
        String[] parts = relativePath.split("/");
        String fileName = parts.length > 0 ? parts[parts.length - 1] : relativePath;
        for (int index = 0; index < parts.length - 1; index++) {
            if (parts[index].isEmpty()) continue;
            parentId = getOrCreateFolder(parentId, parts[index]);
        }

        String existingId = findFileId(parentId, fileName);
        JSONObject metadata = new JSONObject();
        metadata.put("name", fileName);
        if (existingId.isEmpty()) {
            metadata.put("parents", new JSONArray().put(parentId));
        }
        String boundary = "gdevelop" + System.currentTimeMillis();
        String url =
                DRIVE_UPLOAD
                        + "/files"
                        + (existingId.isEmpty() ? "" : "/" + existingId)
                        + "?uploadType=multipart&fields=id";
        multipartUpload(
                existingId.isEmpty() ? "POST" : "PATCH",
                url,
                metadata,
                mimeType,
                file,
                boundary,
                onProgress);
    }

    private String findFileId(String parentId, String name) throws Exception {
        JSONArray files =
                listFiles(
                        "name = '"
                                + escapeQuery(name)
                                + "' and trashed = false and '"
                                + parentId
                                + "' in parents");
        for (int index = 0; index < files.length(); index++) {
            String id = files.getJSONObject(index).optString("id", "");
            if (!id.isEmpty()) return id;
        }
        return "";
    }

    private void multipartUpload(
            String method,
            String url,
            JSONObject metadata,
            String mimeType,
            File file,
            String boundary,
            ProgressListener onProgress)
            throws Exception {
        byte[] metadataBytes = metadata.toString().getBytes(StandardCharsets.UTF_8);
        byte[] firstPart =
                ("--"
                                + boundary
                                + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n")
                        .getBytes(StandardCharsets.UTF_8);
        byte[] secondPart =
                ("\r\n--"
                                + boundary
                                + "\r\nContent-Type: "
                                + (mimeType == null || mimeType.isEmpty()
                                        ? "application/octet-stream"
                                        : mimeType)
                                + "\r\n\r\n")
                        .getBytes(StandardCharsets.UTF_8);
        byte[] closingPart =
                ("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8);
        long totalLength =
                firstPart.length
                        + metadataBytes.length
                        + secondPart.length
                        + file.length()
                        + closingPart.length;

        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setRequestMethod(method);
        connection.setConnectTimeout(30000);
        connection.setReadTimeout(300000);
        connection.setDoOutput(true);
        connection.setFixedLengthStreamingMode(totalLength);
        connection.setRequestProperty("Authorization", "Bearer " + accessToken());
        connection.setRequestProperty(
                "Content-Type", "multipart/related; boundary=" + boundary);

        long uploaded = 0L;
        try (OutputStream outputStream = connection.getOutputStream()) {
            outputStream.write(firstPart);
            outputStream.write(metadataBytes);
            outputStream.write(secondPart);
            try (InputStream inputStream = new FileInputStream(file)) {
                byte[] buffer = new byte[65536];
                int read;
                while ((read = inputStream.read(buffer)) != -1) {
                    outputStream.write(buffer, 0, read);
                    uploaded += read;
                    if (onProgress != null) onProgress.onProgress(uploaded, file.length());
                }
            }
            outputStream.write(closingPart);
        }
        int status = connection.getResponseCode();
        if (status < 200 || status >= 300) {
            throw new IOException(
                    "upload-"
                            + status
                            + ": "
                            + snippet(
                                    new String(
                                            readFully(connection.getErrorStream()),
                                            StandardCharsets.UTF_8)));
        }
    }

    /**
     * Free and total space of the Drive of the account, in bytes.
     *
     * The limit is 0 when Google does not report one (unlimited storage
     * account), in which case available is -1.
     */
    JSONObject getStorageQuota() throws Exception {
        byte[] response =
                apiRequest(
                        "GET",
                        DRIVE_API + "/about?fields=storageQuota(limit,usage)",
                        null,
                        null);
        JSONObject quota =
                new JSONObject(new String(response, StandardCharsets.UTF_8))
                        .optJSONObject("storageQuota");
        long limit = quota != null ? quota.optLong("limit", 0L) : 0L;
        long usage = quota != null ? quota.optLong("usage", 0L) : 0L;
        JSONObject result = new JSONObject();
        result.put("limit", limit);
        result.put("usage", usage);
        result.put("available", limit > 0 ? Math.max(0L, limit - usage) : -1L);
        return result;
    }

    /** Lists what is stored in the application folder of the Drive. */
    JSONArray listBackups() throws Exception {
        String root = findFolder("root", ROOT_FOLDER_NAME);
        if (root.isEmpty()) return new JSONArray();
        rootFolderId = root;
        return listFiles("'" + root + "' in parents and trashed = false");
    }

    /**
     * Downloads the project file of an item of the Drive into a local file.
     *
     * A folder (a project backed up by the editor) contains a game.json file,
     * which is downloaded. A .zip or .json file is downloaded as is.
     *
     * @return the metadata of what was downloaded (name, projectName, size).
     */
    JSONObject downloadProject(String itemId, File target) throws Exception {
        String metadataUrl =
                DRIVE_API
                        + "/files/"
                        + encode(itemId)
                        + "?fields=id,name,mimeType,size";
        JSONObject metadata =
                new JSONObject(
                        new String(
                                apiRequest("GET", metadataUrl, null, null),
                                StandardCharsets.UTF_8));
        String resolvedId = itemId;
        String resolvedName = metadata.optString("name", "project");
        String projectName = resolvedName;
        String mimeType = metadata.optString("mimeType", "");

        if (FOLDER_MIME_TYPE.equals(mimeType)) {
            JSONArray children = listFiles("'" + itemId + "' in parents and trashed = false");
            JSONObject chosen = null;
            for (int index = 0; index < children.length(); index++) {
                JSONObject child = children.getJSONObject(index);
                String childName = child.optString("name", "");
                if ("game.json".equals(childName)) {
                    chosen = child;
                    break;
                }
                if (chosen == null && childName.toLowerCase().endsWith(".json")) {
                    chosen = child;
                }
            }
            if (chosen == null) throw new IOException("no-project-file");
            resolvedId = chosen.optString("id", itemId);
            resolvedName = chosen.optString("name", "game.json");
        }

        String downloadUrl =
                DRIVE_API + "/files/" + encode(resolvedId) + "?alt=media";
        HttpURLConnection connection =
                (HttpURLConnection) new URL(downloadUrl).openConnection();
        connection.setRequestMethod("GET");
        connection.setConnectTimeout(30000);
        connection.setReadTimeout(300000);
        connection.setRequestProperty("Authorization", "Bearer " + accessToken());
        int status = connection.getResponseCode();
        if (status < 200 || status >= 300) {
            throw new IOException(
                    "download-"
                            + status
                            + ": "
                            + snippet(
                                    new String(
                                            readFully(connection.getErrorStream()),
                                            StandardCharsets.UTF_8)));
        }
        try (InputStream inputStream = connection.getInputStream();
                OutputStream outputStream = new FileOutputStream(target)) {
            byte[] buffer = new byte[65536];
            int read;
            while ((read = inputStream.read(buffer)) != -1) {
                outputStream.write(buffer, 0, read);
            }
        }

        JSONObject result = new JSONObject();
        result.put("name", resolvedName);
        result.put("projectName", projectName);
        result.put("size", target.length());
        result.put("path", target.getAbsolutePath());
        return result;
    }

    interface ProgressListener {
        void onProgress(long uploadedBytes, long totalBytes);
    }

    private static void writeBrowserResponse(Socket socket, boolean success)
            throws IOException {
        String body =
                success
                        ? "<!doctype html><html><body style=\"font-family:sans-serif;"
                                + "text-align:center;padding:40px;\">"
                                + "<h2>Google Drive connected</h2>"
                                + "<p>You can close this page and go back to GDevelop ++.</p>"
                                + "</body></html>"
                        : "<!doctype html><html><body style=\"font-family:sans-serif;"
                                + "text-align:center;padding:40px;\">"
                                + "<h2>Sign in failed</h2>"
                                + "<p>Go back to GDevelop ++ and try again.</p>"
                                + "</body></html>";
        byte[] bodyBytes = body.getBytes(StandardCharsets.UTF_8);
        String headers =
                "HTTP/1.1 200 OK\r\n"
                        + "Content-Type: text/html; charset=utf-8\r\n"
                        + "Content-Length: "
                        + bodyBytes.length
                        + "\r\n"
                        + "Connection: close\r\n\r\n";
        try (OutputStream outputStream = socket.getOutputStream()) {
            outputStream.write(headers.getBytes(StandardCharsets.UTF_8));
            outputStream.write(bodyBytes);
            outputStream.flush();
        }
    }

    private static byte[] readFully(InputStream inputStream) throws IOException {
        if (inputStream == null) return new byte[0];
        try (InputStream stream = inputStream;
                ByteArrayOutputStream outputStream = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[65536];
            int read;
            while ((read = stream.read(buffer)) != -1) {
                outputStream.write(buffer, 0, read);
            }
            return outputStream.toByteArray();
        }
    }

    private static String snippet(String value) {
        if (value == null) return "";
        String trimmed = value.trim().replaceAll("\\s+", " ");
        return trimmed.length() > 300 ? trimmed.substring(0, 300) : trimmed;
    }

    private static String escapeQuery(String value) {
        return value.replace("\\", "\\\\").replace("'", "\\'");
    }

    private static String encode(String value) throws IOException {
        return URLEncoder.encode(value == null ? "" : value, "UTF-8");
    }

    private static String emptyIfNull(String value) {
        return value == null ? "" : value;
    }

    private static String randomToken(int length) {
        SecureRandom random = new SecureRandom();
        byte[] bytes = new byte[length];
        random.nextBytes(bytes);
        StringBuilder builder = new StringBuilder(bytes.length);
        for (byte value : bytes) {
            builder.append(Character.forDigit((value >> 4) & 0x0F, 16));
            builder.append(Character.forDigit(value & 0x0F, 16));
        }
        String token = builder.toString();
        return token.length() > length ? token.substring(0, length) : token;
    }

    private static byte[] sha256(String value) throws IOException {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return digest.digest(value.getBytes(StandardCharsets.US_ASCII));
        } catch (Exception error) {
            throw new IOException("sha256-unavailable");
        }
    }

    private static String base64Url(byte[] value) {
        return android.util.Base64.encodeToString(
                        value,
                        android.util.Base64.URL_SAFE
                                | android.util.Base64.NO_PADDING
                                | android.util.Base64.NO_WRAP)
                .trim();
    }
}
