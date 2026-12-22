package pt.desbravadores.vanalocal;

import android.app.ActivityManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.Process;
import android.system.Os;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * O servidor do jogo. Corre em primeiro plano (notificação fixa), com o processador e o Wi-Fi
 * acordados, para o jogo não parar quando o ecrã do anfitrião bloqueia.
 */
public class ServerService extends Service {
    static final String ACTION_STOP = "pt.desbravadores.vanalocal.STOP";
    private static final String TAG = "VanaServidor";
    private static final String CHANNEL = "servidor";

    /** O Node só pode arrancar uma vez por processo. */
    private static boolean started = false;

    private PowerManager.WakeLock cpu;
    private WifiManager.WifiLock wifi;

    static native int startNode(String[] args);

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            // Fecha também os ecrãs: sem servidor ficavam parados. Abrir a app volta a ligar tudo.
            for (ActivityManager.AppTask task : getSystemService(ActivityManager.class).getAppTasks()) task.finishAndRemoveTask();
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }
        goForeground();
        if (!started) {
            started = true;
            keepAwake();
            // O Node precisa de mais pilha do que o 1 MB normal das threads do Java.
            new Thread(null, this::runServer, "node", 16L * 1024 * 1024).start();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        if (cpu != null && cpu.isHeld()) cpu.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
        new File(HostFiles.dataDir(this), "server.json").delete();
        super.onDestroy();
        // O Node não se consegue parar e voltar a arrancar no mesmo processo. A BD aguenta um fecho destes.
        Process.killProcess(Process.myPid());
    }

    private void goForeground() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Servidor do jogo", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Aparece enquanto os outros telemóveis podem jogar ligados a este.");
        nm.createNotificationChannel(channel);

        PendingIntent open = PendingIntent.getActivity(this, 0,
                new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getService(this, 1,
                new Intent(this, ServerService.class).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.notification)
                .setContentTitle("Vana Local está ligado")
                .setContentText("Podes bloquear o ecrã: o jogo continua.")
                .setContentIntent(open)
                .setOngoing(true)
                .addAction(new Notification.Action.Builder(null, "Desligar", stop).build())
                .build();
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(1, n);
        }
    }

    @SuppressWarnings("deprecation") // FULL_HIGH_PERF é o único que vale com o ecrã desligado.
    private void keepAwake() {
        cpu = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "vanalocal:servidor");
        cpu.acquire();
        WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wm != null) {
            wifi = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "vanalocal:servidor");
            wifi.acquire();
        }
    }

    private void runServer() {
        try {
            File data = HostFiles.dataDir(this);
            new File(data, "server.json").delete();
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            File app = unpackApp(info.lastUpdateTime);

            Os.setenv("VANA_DATA_DIR", data.getPath(), true);
            Os.setenv("VANA_RENDERER_DIR", new File(app, "renderer").getPath(), true);
            Os.setenv("VANA_HOST_SECRET", HostFiles.secret(this), true);
            Os.setenv("VANA_DATA_KEY", DataKey.get(this), true);
            // O site do clube só aceita versões feitas de números: "1.0.1-emulador" → "1.0.1".
            Os.setenv("VANA_APP_VERSION", info.versionName.split("-")[0], true);
            boolean debug = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            Os.setenv("VANA_DEBUG", debug ? "1" : "0", true);
            Os.setenv("HOME", getFilesDir().getPath(), true);
            Os.setenv("TMPDIR", getCacheDir().getPath(), true);
            Os.setenv("NODE_ENV", "production", true);

            System.loadLibrary("node");
            System.loadLibrary("vana");
            int code = startNode(new String[]{"node", new File(app, "main.js").getPath()});
            Log.e(TAG, "O Node terminou com o código " + code);
        } catch (Exception e) {
            Log.e(TAG, "O servidor não arrancou", e);
        }
        stopSelf();
    }

    /** O Node lê ficheiros normais: na primeira vez (e depois de atualizar) tira-os do APK. */
    private File unpackApp(long stamp) throws IOException {
        File root = new File(getFilesDir(), "app");
        File target = new File(root, String.valueOf(stamp));
        if (target.isDirectory()) return target;
        HostFiles.deleteTree(root);
        File temp = new File(root, "tmp");
        String base = temp.getCanonicalPath() + File.separator;
        byte[] buf = new byte[256 * 1024];
        try (InputStream in = getAssets().open("app.zip"); ZipInputStream zip = new ZipInputStream(in)) {
            for (ZipEntry e; (e = zip.getNextEntry()) != null; ) {
                File f = new File(temp, e.getName());
                if (!f.getCanonicalPath().startsWith(base)) throw new IOException("Caminho inválido: " + e.getName());
                if (e.isDirectory()) continue;
                File dir = f.getParentFile();
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Não foi possível criar " + dir);
                try (OutputStream out = new FileOutputStream(f)) {
                    for (int n; (n = zip.read(buf)) > 0; ) out.write(buf, 0, n);
                }
            }
        }
        // Só fica com o nome final quando está completo.
        if (!temp.renameTo(target)) throw new IOException("Não foi possível preparar os ficheiros da app");
        return target;
    }
}
