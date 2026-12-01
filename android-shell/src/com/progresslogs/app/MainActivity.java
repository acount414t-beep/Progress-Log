package com.progresslogs.app;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;

/**
 * Progress Logs for Android: a full-screen WebView that serves the web app from the APK's assets at
 * https://progresslogs.local/ (a fixed origin, so IndexedDB data stays put between updates), plus a
 * small JavaScript bridge (window.AndroidBridge) for saving and sharing exported files.
 */
public class MainActivity extends Activity {
    static final String HOST = "progresslogs.local";
    static final String ORIGIN = "https://" + HOST + "/";

    private static final int REQ_FILE = 1;
    private static final int REQ_CAMERA_PERM_WEB = 2;
    private static final int REQ_CAMERA_PERM_CAPTURE = 3;
    private static final int REQ_BACKUP_FOLDER = 4;

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private WebChromeClient.FileChooserParams pendingParams;
    private Uri cameraUri;
    private PermissionRequest pendingWebPermission;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        createWebView(savedInstanceState);
    }

    private void createWebView(Bundle savedInstanceState) {
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setTextZoom(100);

        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.setWebViewClient(new AssetClient());
        web.setWebChromeClient(new Chrome());

        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(ORIGIN + "index.html");
    }

    private long lastRecovery = 0;

    /**
     * Android 8+: if the web engine runs out of memory or crashes, Android would close the whole app
     * unless we handle it. Rebuild the WebView and reload instead (data is safe in IndexedDB).
     */
    private boolean recoverFromRendererGone() {
        final long now = System.currentTimeMillis();
        final boolean again = now - lastRecovery < 15000;
        lastRecovery = now;
        runOnUiThread(new Runnable() {
            public void run() {
                if (web != null) {
                    try { ((android.view.ViewGroup) web.getParent()).removeView(web); } catch (Exception ignored) { }
                    try { web.destroy(); } catch (Exception ignored) { }
                    web = null;
                }
                createWebView(null);
                android.widget.Toast.makeText(MainActivity.this,
                        again ? "Progress Logs reloaded again. If this keeps happening, use the Site plot view." : "Progress Logs ran low on memory and reloaded. Your data is safe.",
                        android.widget.Toast.LENGTH_LONG).show();
            }
        });
        return true;
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
    }

    /** Lets the web app react to leaving / returning (automatic backups). */
    private void tellWeb(String event) {
        if (web != null) web.evaluateJavascript("window.dispatchEvent(new Event('" + event + "'))", null);
    }

    @Override
    protected void onPause() {
        super.onPause();
        tellWeb("pl-app-hidden");
    }

    @Override
    protected void onResume() {
        super.onResume();
        tellWeb("pl-app-visible");
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else moveTaskToBack(true); // keep running timers alive instead of closing the app
    }

    @Override
    protected void onDestroy() {
        if (web != null) web.destroy();
        super.onDestroy();
    }

    /* ------------------------------ Serving the app ------------------------------ */

    private class AssetClient extends WebViewClient {
        // Not marked @Override: the method is Android 8+, newer than the API 23 jar we compile against.
        public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
            return recoverFromRendererGone();
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            if (!HOST.equals(u.getHost())) return null; // map tiles and other network requests go out normally
            String path = u.getPath();
            if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
            try {
                InputStream in = getAssets().open("public" + path);
                WebResourceResponse r = new WebResourceResponse(mime(path), mime(path).startsWith("text/") || path.endsWith(".js") ? "utf-8" : null, in);
                Map<String, String> h = new HashMap<String, String>();
                h.put("Cache-Control", path.startsWith("/assets/") ? "max-age=31536000" : "no-cache");
                h.put("Access-Control-Allow-Origin", "*");
                r.setResponseHeaders(h);
                return r;
            } catch (IOException e) {
                WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new java.io.ByteArrayInputStream(new byte[0]));
                r.setStatusCodeAndReasonPhrase(404, "Not Found");
                return r;
            }
        }

        @Override
        @SuppressWarnings("deprecation")
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            Uri u = Uri.parse(url);
            if (HOST.equals(u.getHost())) return false;
            // Links to other sites (e.g. map attribution) open in the browser.
            try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
            return true;
        }
    }

    static String mime(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json") || p.endsWith(".webmanifest")) return "application/json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        if (p.endsWith(".ttf")) return "font/ttf";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".csv")) return "text/csv";
        if (p.endsWith(".pdf")) return "application/pdf";
        if (p.endsWith(".zip")) return "application/zip";
        if (p.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        if (p.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }

    /* ------------------------------ Camera and file picker ------------------------------ */

    private class Chrome extends WebChromeClient {
        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            runOnUiThread(new Runnable() {
                public void run() {
                    boolean wantsCamera = false;
                    for (String r : request.getResources()) if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) wantsCamera = true;
                    if (!wantsCamera) { request.deny(); return; }
                    if (hasCamera()) { request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE}); return; }
                    pendingWebPermission = request;
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_PERM_WEB);
                }
            });
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            pendingParams = params;
            if (params.isCaptureEnabled()) {
                if (hasCamera()) launchCamera();
                else requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_PERM_CAPTURE);
            } else {
                launchPicker(params);
            }
            return true;
        }
    }

    private boolean hasCamera() {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    private void launchPicker(WebChromeClient.FileChooserParams params) {
        Intent i = new Intent(Intent.ACTION_GET_CONTENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        String[] types = params.getAcceptTypes();
        boolean images = false;
        for (String t : types) if (t != null && t.startsWith("image/")) images = true;
        // CSV/Excel pickers list extensions that Android can't filter on, so show every file.
        i.setType(images ? "image/*" : "*/*");
        if (params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try {
            startActivityForResult(Intent.createChooser(i, images ? "Choose photos" : "Choose a file"), REQ_FILE);
        } catch (Exception e) {
            finishChooser(null);
        }
    }

    private void launchCamera() {
        try {
            File dir = new File(getCacheDir(), "camera");
            dir.mkdirs();
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            String name = "photo-" + System.currentTimeMillis() + ".jpg";
            new File(dir, name).createNewFile();
            cameraUri = Uri.parse("content://" + FilesProvider.AUTHORITY + "/camera/" + name);
            Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            i.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
            i.setClipData(ClipData.newRawUri("photo", cameraUri));
            i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(i, REQ_FILE);
        } catch (Exception e) {
            cameraUri = null;
            if (pendingParams != null) launchPicker(pendingParams); else finishChooser(null);
        }
    }

    private void finishChooser(Uri[] result) {
        if (fileCallback != null) fileCallback.onReceiveValue(result);
        fileCallback = null;
        pendingParams = null;
        cameraUri = null;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_BACKUP_FOLDER) { folderPicked(resultCode == RESULT_OK && data != null ? data.getData() : null); return; }
        if (requestCode != REQ_FILE) return;
        if (resultCode != RESULT_OK) { finishChooser(null); return; }
        if (cameraUri != null) {
            File f = new File(new File(getCacheDir(), "camera"), cameraUri.getLastPathSegment());
            finishChooser(f.length() > 0 ? new Uri[]{cameraUri} : null);
            return;
        }
        ArrayList<Uri> out = new ArrayList<Uri>();
        if (data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) for (int k = 0; k < clip.getItemCount(); k++) out.add(clip.getItemAt(k).getUri());
            else if (data.getData() != null) out.add(data.getData());
        }
        finishChooser(out.isEmpty() ? null : out.toArray(new Uri[0]));
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        boolean ok = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
        if (requestCode == REQ_CAMERA_PERM_WEB && pendingWebPermission != null) {
            if (ok) pendingWebPermission.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            else pendingWebPermission.deny();
            pendingWebPermission = null;
        } else if (requestCode == REQ_CAMERA_PERM_CAPTURE) {
            if (ok) launchCamera();
            else if (pendingParams != null) launchPicker(pendingParams);
            else finishChooser(null);
        }
    }

    /* ------------------------------ Saving and sharing files ------------------------------ */

    private final Map<String, File> openFiles = new HashMap<String, File>();

    private static String safeName(String name) {
        String n = name == null ? "file" : name.replaceAll("[\\\\/:*?\"<>|\\u0000-\\u001f]", "_").trim();
        return n.isEmpty() ? "file" : n;
    }

    private static String ok(Object v) {
        try { return new JSONObject().put("ok", true).put("v", v == null ? JSONObject.NULL : v).toString(); }
        catch (Exception e) { return "{\"ok\":true}"; }
    }

    private static String err(Exception e) {
        try { return new JSONObject().put("ok", false).put("msg", String.valueOf(e.getMessage())).toString(); }
        catch (Exception x) { return "{\"ok\":false}"; }
    }

    /** Copies the finished file into Downloads/Progress Logs (Android 10+). Returns a readable place name, or null. */
    private String copyToDownloads(File src, String name, String mime) {
        if (Build.VERSION.SDK_INT < 29) return null;
        ContentResolver cr = getContentResolver();
        Uri collection = Uri.parse("content://media/external/downloads");
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        v.put("relative_path", "Download/Progress Logs");
        v.put("is_pending", 1);
        Uri item = null;
        try {
            item = cr.insert(collection, v);
            if (item == null) return null;
            OutputStream out = cr.openOutputStream(item);
            InputStream in = new FileInputStream(src);
            try {
                byte[] buf = new byte[256 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            } finally {
                in.close();
                out.close();
            }
            ContentValues done = new ContentValues();
            done.put("is_pending", 0);
            cr.update(item, done, null, null);
            return "Downloads/Progress Logs/" + name;
        } catch (Exception e) {
            if (item != null) try { cr.delete(item, null, null); } catch (Exception ignored) { }
            return null;
        }
    }

    private void folderPicked(Uri tree) {
        String json;
        try {
            if (tree == null) json = "null";
            else {
                BackupFolder.keepPermission(this, tree);
                json = new JSONObject().put("uri", tree.toString()).put("label", BackupFolder.label(this, tree)).toString();
            }
        } catch (Exception e) {
            json = "{\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
        }
        if (web != null) web.evaluateJavascript("window.__plFolderPicked && window.__plFolderPicked(" + json + ")", null);
    }

    private class Bridge {
        /** Opens Android's folder picker; the answer arrives via window.__plFolderPicked({uri,label}|null|{error}). */
        @JavascriptInterface
        public String backupFolderPick() {
            runOnUiThread(new Runnable() {
                public void run() {
                    try {
                        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
                        startActivityForResult(i, REQ_BACKUP_FOLDER);
                    } catch (Exception e) {
                        folderPicked(null);
                    }
                }
            });
            return ok(null);
        }

        /** Folder label if the folder is still reachable and writable, else an error. */
        @JavascriptInterface
        public String backupFolderCheck(String uri) {
            try { return ok(BackupFolder.label(MainActivity.this, Uri.parse(uri))); } catch (Exception e) { return err(e); }
        }

        @JavascriptInterface
        public String backupFolderRelease(String uri) {
            BackupFolder.release(MainActivity.this, Uri.parse(uri));
            return ok(null);
        }

        /** Copies a staged file (fileBegin/fileAppend) into the folder on a worker thread. Returns a job id. */
        @JavascriptInterface
        public String backupWriteStart(String token, String uri, String name, int keep) {
            File f;
            synchronized (openFiles) { f = openFiles.remove(token); }
            if (f == null) return err(new IOException("File is not open"));
            return ok(BackupFolder.start(MainActivity.this, f, Uri.parse(uri), safeName(name), keep));
        }

        /** {state: running|done|error, msg, where} */
        @JavascriptInterface
        public String backupWriteStatus(String job) {
            return ok(BackupFolder.status(job));
        }

        @JavascriptInterface
        public String version() {
            return ok("1");
        }

        /** Starts a new file in the app's share folder and returns its token. */
        @JavascriptInterface
        public String fileBegin(String name) {
            try {
                File dir = new File(getCacheDir(), "share");
                dir.mkdirs();
                // Copies already in Downloads; drop share-sheet copies older than a day.
                File[] old = dir.listFiles();
                long cutoff = System.currentTimeMillis() - 24L * 3600 * 1000;
                if (old != null) for (File o : old) if (o.lastModified() < cutoff) o.delete();
                String token = Long.toString(System.nanoTime(), 36);
                File f = new File(dir, safeName(name));
                new FileOutputStream(f, false).close();
                synchronized (openFiles) { openFiles.put(token, f); }
                return ok(token);
            } catch (Exception e) {
                return err(e);
            }
        }

        /** Appends a base64 piece to an open file. */
        @JavascriptInterface
        public String fileAppend(String token, String base64) {
            File f;
            synchronized (openFiles) { f = openFiles.get(token); }
            if (f == null) return err(new IOException("File is not open"));
            try {
                FileOutputStream out = new FileOutputStream(f, true);
                try { out.write(Base64.decode(base64, Base64.DEFAULT)); } finally { out.close(); }
                return ok(null);
            } catch (Exception e) {
                return err(e);
            }
        }

        /** Saves a copy to Downloads/Progress Logs and opens the share sheet. Returns where it was saved. */
        @JavascriptInterface
        public String fileFinish(String token, String mime, boolean share) {
            File f;
            synchronized (openFiles) { f = openFiles.remove(token); }
            if (f == null) return err(new IOException("File is not open"));
            final String type = mime == null || mime.isEmpty() ? mime(f.getName()) : mime;
            String where = copyToDownloads(f, f.getName(), type);
            if (share) {
                final Uri uri = Uri.parse("content://" + FilesProvider.AUTHORITY + "/share/" + Uri.encode(f.getName()));
                final String title = f.getName();
                runOnUiThread(new Runnable() {
                    public void run() {
                        try {
                            Intent send = new Intent(Intent.ACTION_SEND);
                            send.setType(type);
                            send.putExtra(Intent.EXTRA_STREAM, uri);
                            send.putExtra(Intent.EXTRA_SUBJECT, title);
                            send.setClipData(ClipData.newRawUri(title, uri));
                            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            startActivity(Intent.createChooser(send, "Save or share " + title));
                        } catch (Exception ignored) { }
                    }
                });
            }
            return ok(where != null ? where : f.getName());
        }
    }
}
