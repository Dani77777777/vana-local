package pt.desbravadores.vanalocal;

import android.content.Context;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.SecureRandom;

/** Ficheiros privados da app partilhados entre os ecrãs e o processo do servidor. */
final class HostFiles {
    private HostFiles() {}

    static File dataDir(Context c) {
        File dir = new File(c.getFilesDir(), "dados");
        dir.mkdirs();
        return dir;
    }

    /** Chave do anfitrião: criada uma vez, guardada na área privada da app (as outras apps não a leem). */
    static String secret(Context c) throws IOException {
        File f = new File(c.getFilesDir(), "anfitriao.key");
        if (!f.exists()) {
            byte[] raw = new byte[32];
            new SecureRandom().nextBytes(raw);
            StringBuilder hex = new StringBuilder();
            for (byte b : raw) hex.append(String.format("%02x", b));
            // O ecrã e o servidor podem chegar aqui ao mesmo tempo: só o primeiro cria o ficheiro.
            File temp = File.createTempFile("chave", null, c.getFilesDir());
            try (FileOutputStream out = new FileOutputStream(temp)) {
                out.write(hex.toString().getBytes(StandardCharsets.US_ASCII));
            }
            try {
                android.system.Os.link(temp.getPath(), f.getPath());
            } catch (android.system.ErrnoException e) {
                if (!f.exists() && !temp.renameTo(f)) throw new IOException(e);
            }
            temp.delete();
        }
        return read(f);
    }

    static String read(File f) throws IOException {
        return new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
    }

    static void deleteTree(File f) {
        File[] children = f.listFiles();
        if (children != null) for (File c : children) deleteTree(c);
        f.delete();
    }
}
