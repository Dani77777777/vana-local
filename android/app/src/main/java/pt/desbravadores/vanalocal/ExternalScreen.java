package pt.desbravadores.vanalocal;

import android.app.Activity;
import android.app.Presentation;
import android.content.Context;
import android.graphics.Color;
import android.hardware.display.DisplayManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Display;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.FrameLayout;

/**
 * A apresentação do jogo num ecrã ligado ao telemóvel (cabo USB-C ou sem fios), enquanto o telemóvel fica com o
 * comando. Aparece quando há sala aberta e ecrã ligado, seja qual for a ordem, e continua lá se o anfitrião for ao
 * menu ou a outra app.
 */
final class ExternalScreen implements DisplayManager.DisplayListener {
    private final Activity activity;
    private final Runnable onChange;
    private final DisplayManager displays;
    private Screen screen;
    private int port;
    private String secret;
    private String room;
    private volatile boolean showing;

    ExternalScreen(Activity activity, Runnable onChange) {
        this.activity = activity;
        this.onChange = onChange;
        displays = (DisplayManager) activity.getSystemService(Context.DISPLAY_SERVICE);
        displays.registerDisplayListener(this, new Handler(Looper.getMainLooper()));
    }

    /** O servidor está pronto (ou voltou noutra porta). */
    void server(int port, String secret) {
        close();
        this.port = port;
        this.secret = secret;
        refresh();
    }

    void room(String id) {
        if (id.equals(room)) return;
        close();
        room = id;
        refresh();
    }

    /** A sala fechou: o ecrã volta ao que mostrava antes. */
    void roomClosed(String id) {
        if (!id.equals(room)) return;
        room = null;
        refresh();
    }

    boolean showing() {
        return showing;
    }

    void destroy() {
        displays.unregisterDisplayListener(this);
        close();
    }

    @SuppressWarnings("deprecation") // getDefaultDisplay: funciona em todas as versões desde o Android 8.
    void refresh() {
        // No DeX a própria app pode estar no ecrã ligado: aí não se tapa o comando.
        int own = activity.getWindowManager().getDefaultDisplay().getDisplayId();
        Display target = null;
        for (Display d : displays.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION)) {
            if (d.getDisplayId() != own && d.isValid()) { target = d; break; }
        }
        if (room == null || secret == null) target = null;
        if (screen != null && (target == null || screen.getDisplay().getDisplayId() != target.getDisplayId())) close();
        if (screen == null && target != null) {
            Screen s = new Screen(target);
            try {
                s.show();
                screen = s;
            } catch (WindowManager.InvalidDisplayException | WindowManager.BadTokenException gone) {
                // O ecrã desligou-se entretanto, ou o sistema não deixa: fica só o telemóvel.
                s.destroyWeb();
            }
        }
        boolean now = screen != null;
        if (now == showing) return;
        showing = now;
        onChange.run();
    }

    private void close() {
        if (screen == null) return;
        Screen s = screen;
        screen = null;
        s.setOnDismissListener(null);
        s.dismiss();
        s.destroyWeb();
    }

    @Override
    public void onDisplayAdded(int id) {
        refresh();
    }

    @Override
    public void onDisplayRemoved(int id) {
        refresh();
    }

    @Override
    public void onDisplayChanged(int id) {
        // Só interessa se ainda não há nada no ecrã: uma mudança (rotação, brilho) não recomeça a apresentação.
        if (screen == null) refresh();
    }

    private final class Screen extends Presentation {
        private WebView web;

        Screen(Display display) {
            super(activity, display);
            // O Android fecha-a sozinho se o ecrã mudar de tamanho: volta a abrir no tamanho novo.
            setOnDismissListener(d -> {
                if (screen != this) return;
                screen = null;
                destroyWeb();
                refresh();
            });
        }

        @Override
        @SuppressWarnings("deprecation")
        protected void onCreate(Bundle state) {
            super.onCreate(state);
            setCancelable(false);
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE);
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
            FrameLayout root = new FrameLayout(getContext());
            root.setBackgroundColor(Color.rgb(23, 37, 84));
            setContentView(root);
            web = WebScreen.create(activity, getContext(), root, port, null);
            // A página pede uma largura de computador (ver ExternalRoomPage): aqui é preciso obedecer-lhe.
            web.getSettings().setUseWideViewPort(true);
            web.getSettings().setLoadWithOverviewMode(true);
            web.addJavascriptInterface(new Bridge(), "VanaAndroid");
            web.loadUrl("http://127.0.0.1:" + port + "/ecra/" + Uri.encode(room));
        }

        void destroyWeb() {
            if (web != null) web.destroy();
            web = null;
        }
    }

    /** O ecrã externo só precisa da chave do anfitrião e de avisar que a sala fechou. */
    private final class Bridge {
        @JavascriptInterface
        public String secret() {
            return secret;
        }

        @JavascriptInterface
        public void roomClosed(String id) {
            activity.runOnUiThread(() -> ExternalScreen.this.roomClosed(id));
        }
    }
}
