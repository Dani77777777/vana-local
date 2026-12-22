package pt.desbravadores.vanalocal;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Janela principal: liga o servidor, espera que responda e mostra os menus e a sala (comando ou apresentação). */
public class MainActivity extends Activity {
    private static final int OPEN_FILE = 1;
    private static final int SAVE_FILE = 2;
    private static final int MAX_FILE = 3 * 1024 * 1024;
    private static final long START_TIMEOUT_MS = 180_000;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private FrameLayout root;
    private TextView message;
    private WebView web;
    private ExternalScreen external;
    private String secret;
    private int port;
    private boolean fullscreen;
    /** Onde a pessoa estava, se o Android recriou a janela (letra maior, falta de memória…). */
    private String startPath = "/";
    private volatile boolean closed;
    private boolean waiting;

    /** Pedido de ficheiro à espera da resposta do sistema. */
    private String fileRequest;
    private String fileContent;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) startPath = state.getString("path", "/");
        root = WebScreen.root(this);
        external = new ExternalScreen(this, () -> {
            if (web != null) web.evaluateJavascript("window.dispatchEvent(new Event('vana-ecra'))", null);
        });
        message = new TextView(this);
        message.setTextColor(Color.WHITE);
        message.setTextSize(18);
        message.setGravity(Gravity.CENTER);
        message.setPadding(48, 48, 48, 48);
        root.addView(message, new FrameLayout.LayoutParams(-1, -1));
        // No Android 16 o "voltar" já não chama onBackPressed: sem isto, o sistema fechava a janela.
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 0);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        String url = web == null ? null : web.getUrl();
        // Sem os parâmetros: a sala volta sempre ao comando.
        String path = url == null ? null : Uri.parse(url).getPath();
        state.putString("path", path == null || path.isEmpty() || path.equals("/control") ? startPath : path);
    }

    @Override
    protected void onStart() {
        super.onStart();
        // Também ao voltar à app: o servidor pode ter sido desligado na notificação.
        connect();
    }

    private void connect() {
        if (waiting) return;
        waiting = true;
        startForegroundService(new Intent(this, ServerService.class));
        if (web == null) message.setText("A preparar o Vana Local…\nDa primeira vez demora um pouco.");
        new Thread(() -> {
            int found = 0;
            String key = null;
            long limit = System.currentTimeMillis() + START_TIMEOUT_MS;
            while (!closed && found == 0 && System.currentTimeMillis() < limit) {
                try {
                    key = HostFiles.secret(this);
                    int p = new JSONObject(HostFiles.read(new File(HostFiles.dataDir(this), "server.json"))).getInt("port");
                    if (answers(p, key)) found = p;
                } catch (Exception notReady) {
                    // Ainda a arrancar.
                }
                if (found == 0) {
                    try { Thread.sleep(200); } catch (InterruptedException e) { return; }
                }
            }
            final int readyPort = found;
            final String readyKey = key;
            ui.post(() -> {
                waiting = false;
                if (closed) return;
                if (readyPort == 0) message.setText("O servidor não arrancou.\nFecha a app e volta a abrir.");
                else show(readyPort, readyKey);
            });
        }, "espera-servidor").start();
    }

    /** O ficheiro pode ser de uma vez anterior: só conta se o servidor responder a esta chave. */
    private static boolean answers(int port, String key) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + port + "/api/host/status").openConnection();
        try {
            c.setConnectTimeout(1000);
            c.setReadTimeout(3000);
            c.setRequestProperty("x-vana-host", key);
            return c.getResponseCode() == 200;
        } finally {
            c.disconnect();
        }
    }

    private void show(int newPort, String key) {
        if (web != null && newPort == port) return;
        if (web != null) {
            root.removeView(web);
            web.destroy();
        }
        port = newPort;
        secret = key;
        web = WebScreen.create(this, root, port, this::onUrlChange);
        web.addJavascriptInterface(new Bridge(), "VanaAndroid");
        web.loadUrl("http://127.0.0.1:" + port + startPath);
        startPath = "/";
        message.setVisibility(View.GONE);
        external.server(port, secret);
    }

    /**
     * Na sala o ecrã não se apaga sozinho. O comando usa-se ao alto; a apresentação é desenhada para um projetor e
     * abre ao baixo (o endereço dela acaba em "?ver=apresentacao", ver RoomPage.tsx).
     */
    private void onUrlChange() {
        String url = web == null ? null : web.getUrl();
        String origin = "http://127.0.0.1:" + port;
        boolean room = url != null && (url.startsWith(origin + "/sala/") || url.startsWith(origin + "/control"));
        boolean presentation = room && url.endsWith("?ver=apresentacao");
        setRequestedOrientation(presentation
                ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        if (room) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (!presentation && fullscreen) setFullscreen(false);
    }

    /** No DeX a janela pode passar de um ecrã para o outro. */
    @Override
    public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        external.refresh();
    }

    @SuppressWarnings("deprecation") // Funciona em todas as versões desde o Android 8.
    private void setFullscreen(boolean on) {
        fullscreen = on;
        getWindow().getDecorView().setSystemUiVisibility(on
                ? View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                : View.SYSTEM_UI_FLAG_VISIBLE);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        goBack();
    }

    private void goBack() {
        if (fullscreen) setFullscreen(false);
        else if (web != null && web.canGoBack()) web.goBack();
        else moveTaskToBack(true);
    }

    @Override
    protected void onDestroy() {
        closed = true;
        external.destroy();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    // ── Ficheiros .vana ─────────────────────────────────────────────────

    private void reply(String request, String value) {
        if (request == null || web == null) return;
        String v = value == null ? "null" : JSONObject.quote(value);
        web.evaluateJavascript("window.__vanaReply && window.__vanaReply(" + JSONObject.quote(request) + "," + v + ")", null);
    }

    private void pickFile(int code, Intent intent, String request, String content) {
        reply(fileRequest, null); // um pedido anterior que ficou sem resposta
        fileRequest = request;
        fileContent = content;
        try {
            startActivityForResult(intent.addCategory(Intent.CATEGORY_OPENABLE), code);
        } catch (android.content.ActivityNotFoundException e) {
            fileRequest = null;
            reply(request, null);
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        String request = fileRequest;
        String content = fileContent;
        fileRequest = null;
        fileContent = null;
        Uri uri = data == null ? null : data.getData();
        if (result != RESULT_OK || uri == null) {
            reply(request, null);
            return;
        }
        new Thread(() -> {
            String value = null;
            String error = null;
            try {
                if (code == SAVE_FILE) {
                    try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                        out.write(content.getBytes(StandardCharsets.UTF_8));
                    }
                    value = "ok";
                } else {
                    value = readText(uri);
                }
            } catch (IOException | RuntimeException e) {
                error = e.getMessage();
            }
            final String v = value;
            final String err = error;
            ui.post(() -> {
                if (closed) return;
                if (err != null) new AlertDialog.Builder(this).setMessage("Não foi possível usar o ficheiro.\n" + err).setPositiveButton("OK", null).show();
                reply(request, v);
            });
        }, "ficheiro").start();
    }

    private String readText(Uri uri) throws IOException {
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[64 * 1024];
            for (int n; (n = in.read(buf)) > 0; ) {
                out.write(buf, 0, n);
                if (out.size() > MAX_FILE) throw new IOException("O ficheiro é demasiado grande.");
            }
            return out.toString("UTF-8");
        }
    }

    /** O mesmo papel do preload.ts no PC (ver androidBridge em src/renderer/lib/host.ts). */
    private final class Bridge {
        @JavascriptInterface
        public String secret() {
            return secret;
        }

        @JavascriptInterface
        public void showRoom(String room) {
            ui.post(() -> external.room(room));
        }

        @JavascriptInterface
        public void roomClosed(String room) {
            ui.post(() -> external.roomClosed(room));
        }

        /** A apresentação está num ecrã ligado ao telemóvel? */
        @JavascriptInterface
        public boolean hasScreen() {
            return external.showing();
        }

        @JavascriptInterface
        public void openExternal(String url) {
            ui.post(() -> WebScreen.openExternal(MainActivity.this, Uri.parse(url)));
        }

        @JavascriptInterface
        public void toggleFullscreen() {
            ui.post(() -> setFullscreen(!fullscreen));
        }

        @JavascriptInterface
        public void openFile(String request) {
            ui.post(() -> pickFile(OPEN_FILE, new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*"), request, null));
        }

        @JavascriptInterface
        public void saveFile(String request, String name, String content) {
            ui.post(() -> pickFile(SAVE_FILE, new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, name), request, content));
        }
    }
}
