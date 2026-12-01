package com.progresslogs.app;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.content.pm.ProviderInfo;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Automatic backups to a folder the user picked with Android's folder picker (phone storage,
 * SD card, USB drive, or a cloud app that offers folder access). Writes run on a worker thread;
 * JS polls for the result so the app never freezes during a large copy.
 */
final class BackupFolder {
    private static final String AUTO_PREFIX = "progress-logs-auto-";

    static final class Job { volatile String state = "running"; volatile String msg = ""; volatile String where = ""; }
    private static final Map<String, Job> jobs = new HashMap<String, Job>();

    private BackupFolder() { }

    static Uri parentDoc(Uri tree) {
        return DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
    }

    /** Folder name plus the app/storage it lives in, e.g. "Backups — OneDrive". Throws if unreachable. */
    static String label(Context ctx, Uri tree) throws Exception {
        boolean granted = false;
        for (UriPermission p : ctx.getContentResolver().getPersistedUriPermissions()) {
            if (p.getUri().equals(tree) && p.isWritePermission()) granted = true;
        }
        if (!granted) throw new Exception("Permission for the backup folder was removed. Choose the folder again.");
        String name = null;
        Cursor c = ctx.getContentResolver().query(parentDoc(tree), new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME}, null, null, null);
        if (c == null) throw new Exception("The backup folder can't be reached (drive unplugged or app signed out?).");
        try { if (c.moveToFirst()) name = c.getString(0); } finally { c.close(); }
        if (name == null) throw new Exception("The backup folder can't be reached (drive unplugged or app signed out?).");
        String where = storageName(ctx, tree);
        return where == null || where.isEmpty() ? name : name + " — " + where;
    }

    private static String storageName(Context ctx, Uri tree) {
        String auth = tree.getAuthority();
        if ("com.android.externalstorage.documents".equals(auth)) {
            String id = DocumentsContract.getTreeDocumentId(tree);
            return id.startsWith("primary:") ? "phone storage" : "SD card / USB drive";
        }
        try {
            ProviderInfo pi = ctx.getPackageManager().resolveContentProvider(auth, 0);
            if (pi != null) return String.valueOf(pi.applicationInfo.loadLabel(ctx.getPackageManager()));
        } catch (Exception ignored) { }
        return auth;
    }

    static void keepPermission(Context ctx, Uri tree) {
        ctx.getContentResolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
    }

    static void release(Context ctx, Uri tree) {
        try { ctx.getContentResolver().releasePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION); }
        catch (Exception ignored) { }
    }

    static String start(final Context ctx, final File src, final Uri tree, final String name, final int keep) {
        final String id = Long.toString(System.nanoTime(), 36);
        final Job job = new Job();
        synchronized (jobs) { jobs.put(id, job); }
        new Thread(new Runnable() {
            public void run() {
                try {
                    job.where = write(ctx, src, tree, name, keep);
                    job.state = "done";
                } catch (Exception e) {
                    job.msg = e.getMessage() == null ? e.toString() : e.getMessage();
                    job.state = "error";
                } finally {
                    src.delete();
                }
            }
        }, "auto-backup").start();
        return id;
    }

    static String status(String id) {
        Job j;
        synchronized (jobs) { j = jobs.get(id); }
        try {
            JSONObject o = new JSONObject();
            if (j == null) return o.put("state", "error").put("msg", "Unknown backup job").toString();
            o.put("state", j.state).put("msg", j.msg).put("where", j.where);
            if (!"running".equals(j.state)) synchronized (jobs) { jobs.remove(id); }
            return o.toString();
        } catch (Exception e) {
            return "{\"state\":\"error\"}";
        }
    }

    private static void copy(ContentResolver cr, File src, Uri dest) throws Exception {
        OutputStream out = cr.openOutputStream(dest, "w");
        if (out == null) throw new Exception("Could not write to the backup folder.");
        InputStream in = new FileInputStream(src);
        try {
            byte[] buf = new byte[256 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            out.flush();
        } finally {
            in.close();
            out.close();
        }
    }

    /** Write as NAME.part, rename to NAME when complete (so an interrupted copy never looks finished), then prune. */
    private static String write(Context ctx, File src, Uri tree, String name, int keep) throws Exception {
        ContentResolver cr = ctx.getContentResolver();
        String where = label(ctx, tree);
        Uri parent = parentDoc(tree);
        Uri part = DocumentsContract.createDocument(cr, parent, "application/octet-stream", name + ".part");
        if (part == null) throw new Exception("Could not create a file in the backup folder.");
        boolean renamed = false;
        try {
            copy(cr, src, part);
            try {
                Uri fin = DocumentsContract.renameDocument(cr, part, name);
                renamed = fin != null;
            } catch (Exception unsupported) { renamed = false; }
            if (!renamed) {
                // Some cloud providers can't rename: write the final file directly instead.
                Uri fin = DocumentsContract.createDocument(cr, parent, "application/zip", name);
                if (fin == null) throw new Exception("Could not create the backup file.");
                copy(cr, src, fin);
                try { DocumentsContract.deleteDocument(cr, part); } catch (Exception ignored) { }
                renamed = true;
            }
        } catch (Exception e) {
            if (!renamed) try { DocumentsContract.deleteDocument(cr, part); } catch (Exception ignored) { }
            throw e;
        }
        prune(cr, tree, keep);
        return where;
    }

    private static void prune(ContentResolver cr, Uri tree, int keep) {
        String treeId = DocumentsContract.getTreeDocumentId(tree);
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, treeId);
        List<String[]> autos = new ArrayList<String[]>();
        Cursor c = null;
        try {
            c = cr.query(children, new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME}, null, null, null);
            if (c == null) return;
            while (c.moveToNext()) {
                String id = c.getString(0), nm = c.getString(1);
                if (nm == null || !nm.startsWith(AUTO_PREFIX)) continue;
                if (nm.endsWith(".zip.part")) { // leftovers from an interrupted backup
                    try { DocumentsContract.deleteDocument(cr, DocumentsContract.buildDocumentUriUsingTree(tree, id)); } catch (Exception ignored) { }
                } else if (nm.endsWith(".zip")) {
                    autos.add(new String[]{nm, id});
                }
            }
        } catch (Exception ignored) {
            return;
        } finally {
            if (c != null) c.close();
        }
        if (keep <= 0 || autos.size() <= keep) return;
        Collections.sort(autos, new java.util.Comparator<String[]>() {
            public int compare(String[] a, String[] b) { return b[0].compareTo(a[0]); } // newest first (names are timestamped)
        });
        for (int i = keep; i < autos.size(); i++) {
            try { DocumentsContract.deleteDocument(cr, DocumentsContract.buildDocumentUriUsingTree(tree, autos.get(i)[1])); } catch (Exception ignored) { }
        }
    }
}
