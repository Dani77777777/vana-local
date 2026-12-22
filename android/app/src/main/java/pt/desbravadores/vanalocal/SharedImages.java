package pt.desbravadores.vanalocal;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.nio.file.Files;

/**
 * Partilhar a imagem do pódio. O WebView não tem navigator.share: o src/renderer/lib/android-share.ts
 * manda a imagem para aqui. As outras apps só leem a imagem que a pessoa partilhou com elas.
 */
public class SharedImages extends ContentProvider {
    private static final String AUTHORITY = "pt.desbravadores.vanalocal.imagens";
    private static final int MAX_BASE64 = 20 * 1024 * 1024;

    /** O objeto `VanaShare` das páginas. */
    static final class Bridge {
        private final Activity activity;

        Bridge(Activity activity) {
            this.activity = activity;
        }

        @JavascriptInterface
        public boolean share(String name, String base64, String text) {
            if (!name.matches("[\\w-]{1,100}\\.png") || base64.length() > MAX_BASE64) return false;
            File dir = dir(activity.getCacheDir());
            try {
                HostFiles.deleteTree(dir); // só fica a última
                if (!dir.mkdirs()) return false;
                Files.write(new File(dir, name).toPath(), Base64.decode(base64, Base64.DEFAULT));
            } catch (IOException | IllegalArgumentException e) {
                Log.w("VanaPartilha", e);
                return false;
            }
            Uri uri = new Uri.Builder().scheme("content").authority(AUTHORITY).appendPath(name).build();
            Intent send = new Intent(Intent.ACTION_SEND).setType("image/png")
                    .putExtra(Intent.EXTRA_STREAM, uri).putExtra(Intent.EXTRA_TEXT, text)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            send.setClipData(ClipData.newRawUri(null, uri));
            activity.runOnUiThread(() -> activity.startActivity(Intent.createChooser(send, null)));
            return true;
        }
    }

    private static File dir(File cache) {
        return new File(cache, "partilha");
    }

    private File file(Uri uri) throws FileNotFoundException {
        String name = uri.getLastPathSegment();
        if (name == null || !name.matches("[\\w-]{1,100}\\.png")) throw new FileNotFoundException();
        return new File(dir(getContext().getCacheDir()), name);
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("Só de leitura");
        return ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        String[] columns = projection != null ? projection : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor cursor = new MatrixCursor(columns);
        try {
            File f = file(uri);
            Object[] row = new Object[columns.length];
            for (int i = 0; i < columns.length; i++) {
                if (OpenableColumns.DISPLAY_NAME.equals(columns[i])) row[i] = f.getName();
                else if (OpenableColumns.SIZE.equals(columns[i])) row[i] = f.length();
            }
            cursor.addRow(row);
        } catch (FileNotFoundException e) {
            // Sem linhas: não existe.
        }
        return cursor;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public String getType(Uri uri) {
        return "image/png";
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int delete(Uri uri, String selection, String[] args) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] args) {
        throw new UnsupportedOperationException();
    }
}
