package pt.desbravadores.vanalocal;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

/** O WebView dos ecrãs do anfitrião: só abre páginas do servidor deste telemóvel. */
final class WebScreen {
    private WebScreen() {}

    static WebView create(Activity activity, FrameLayout root, int port, Runnable onUrlChange) {
        return create(activity, activity, root, port, onUrlChange);
    }

    /** `context` é o do ecrã onde o WebView vai aparecer (o do telemóvel ou o ligado por cabo ou sem fios). */
    static WebView create(Activity activity, Context context, FrameLayout root, int port, Runnable onUrlChange) {
        final String origin = "http://127.0.0.1:" + port + "/";
        WebView web = new WebView(context);
        web.setBackgroundColor(Color.rgb(23, 37, 84));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri url = req.getUrl();
                if (url.toString().startsWith(origin)) return false;
                openExternal(activity, url);
                return true;
            }

            @Override
            public void doUpdateVisitedHistory(WebView v, String url, boolean reload) {
                if (onUrlChange != null) onUrlChange.run();
            }
        });
        web.addJavascriptInterface(new SharedImages.Bridge(activity), "VanaShare");
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        return web;
    }

    /** Páginas de fora (site do clube, versão nova): sempre no browser do telemóvel. */
    static void openExternal(Activity activity, Uri url) {
        if (!"https".equals(url.getScheme()) && !"http".equals(url.getScheme())) return;
        try {
            activity.startActivity(new Intent(Intent.ACTION_VIEW, url));
        } catch (android.content.ActivityNotFoundException ignored) {
            // Sem browser instalado: não se abre nada.
        }
    }

    /** Desde o Android 15 a app desenha por baixo das barras: afasta o conteúdo delas e do teclado. */
    @SuppressWarnings("deprecation")
    static FrameLayout root(Activity activity) {
        FrameLayout root = new FrameLayout(activity);
        root.setBackgroundColor(Color.rgb(23, 37, 84));
        root.setOnApplyWindowInsetsListener((View v, WindowInsets in) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(),
                    in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
            return in.consumeSystemWindowInsets();
        });
        activity.setContentView(root);
        return root;
    }
}
