package pt.desbravadores.vanalocal;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.Arrays;

import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Chave que cifra a conta e o pacote oficial (src/mobile/secrets.ts). No disco fica cifrada por uma
 * chave do Android Keystore, que não sai deste telemóvel: copiar os ficheiros da app não chega para os ler.
 */
final class DataKey {
    private static final String TAG = "VanaServidor";
    private static final String STORE = "AndroidKeyStore";
    private static final String ALIAS = "vana-local-dados";
    private static final int IV = 12;

    private DataKey() {}

    /**
     * A chave em hexadecimal, ou "" se o Keystore não responder: o jogo arranca na mesma, só a conta e
     * o modo Oficial esperam. Só se cria outra chave quando a antiga já não pode voltar.
     */
    static String get(Context c) {
        File file = new File(c.getFilesDir(), "dados.key");
        for (int attempt = 1; attempt <= 3; attempt++) {
            try {
                if (file.exists()) {
                    try {
                        return hex(open(Files.readAllBytes(file.toPath())));
                    } catch (KeyLostException | AEADBadTagException | KeyPermanentlyInvalidatedException e) {
                        Log.w(TAG, "A chave dos dados perdeu-se: é preciso ligar a conta outra vez", e);
                    }
                }
                return hex(create(file));
            } catch (GeneralSecurityException | IOException | RuntimeException e) {
                Log.w(TAG, "Keystore indisponível (tentativa " + attempt + ")", e);
                try { Thread.sleep(300); } catch (InterruptedException stop) { return ""; }
            }
        }
        return "";
    }

    private static final class KeyLostException extends GeneralSecurityException {}

    private static byte[] open(byte[] data) throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(STORE);
        store.load(null);
        SecretKey key = (SecretKey) store.getKey(ALIAS, null);
        if (key == null || data.length <= IV) throw new KeyLostException();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, data, 0, IV));
        return cipher.doFinal(data, IV, data.length - IV);
    }

    private static byte[] create(File file) throws GeneralSecurityException, IOException {
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, generator.generateKey());
        byte[] raw = new byte[32];
        new SecureRandom().nextBytes(raw);
        byte[] iv = cipher.getIV();
        byte[] sealed = cipher.doFinal(raw);
        byte[] data = Arrays.copyOf(iv, iv.length + sealed.length);
        System.arraycopy(sealed, 0, data, iv.length, sealed.length);

        // Só fica com o nome final quando está completo.
        File temp = new File(file.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(temp)) {
            out.write(data);
            out.getFD().sync();
        }
        if (!temp.renameTo(file)) throw new IOException("Não foi possível guardar a chave dos dados");
        return raw;
    }

    private static String hex(byte[] raw) {
        StringBuilder s = new StringBuilder();
        for (byte b : raw) s.append(String.format("%02x", b));
        return s.toString();
    }
}
