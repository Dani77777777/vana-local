# Vana Local para Android

O telemóvel ou tablet faz de anfitrião em vez do PC. Os jogadores continuam a entrar pelo browser.

## Como funciona
- `ServerService` corre o mesmo servidor do PC (`src/main/server.ts`) num Node embutido (nodejs-mobile), com uma
  notificação fixa e o processador e o Wi-Fi acordados: o jogo continua com o ecrã bloqueado.
- `MainActivity` mostra os menus e a sala num WebView. A sala abre no **comando** (`/sala/<id>`); "Ver apresentação"
  mostra a apresentação no telemóvel (`/sala/<id>?ver=apresentacao`).
- No VanaDuelo o anfitrião também pode jogar: «Jogar neste telemóvel» (`/sala/<id>?ver=jogar`). O ecrã passa a ser o de um
  jogador, com um menu de anfitrião. Se a página for recriada, volta sozinho ao jogo.
- `ExternalScreen` põe a apresentação (`/ecra/<id>`) num ecrã ligado por cabo ou sem fios, com a Presentation API.
- `src/mobile/` tem o que é só do telemóvel: o arranque, o SQLite em WebAssembly (no lugar do `better-sqlite3`) e o
  tratamento dos acentos (este Node vem sem ICU).
- **Conta e modo Oficial:** iguais aos do PC. As chaves e o pacote do clube ficam cifrados (`src/mobile/secrets.ts`) com
  uma chave que o Android Keystore protege (`DataKey.java`). Desinstalar a app apaga-as: é preciso ligar tudo outra vez.
- **Site do clube e APK novo:** abrem no browser do telemóvel (`openExternal`).
- **Partilhar o pódio:** o WebView não tem `navigator.share`; `SharedImages.java` faz esse papel.
- **Textos:** `src/shared/device.ts` troca "PC" por "telemóvel" no build do Android.

## Versões
- A app consulta o último Release do GitHub e avisa se ele tiver um ficheiro `Vana-Local-<versão>.apk`.
  O `npm run release` cria-o e envia-o com o instalador do PC: a versão é a mesma para os dois.
- O site só aceita versões feitas de números. O servidor recebe `1.0.1` mesmo que o nome traga um sufixo (`1.0.1-emulador`).

## O que ainda não tem
- Instalação automática das versões novas: a app avisa, mas quem instala é a pessoa.
- Ecrã "Novidades" depois de atualizar.
- Telemóveis de 32 bits e aparelhos com páginas de memória de 16 KB (o nodejs-mobile v18.20.4 não as suporta).

## Construir
Precisa do Android SDK (`platforms/android-36` e `build-tools`), JDK 17 ou mais recente e, em `android/.tools` (fora do Git):

| Pasta | De onde vem |
|---|---|
| `ndk/android-ndk-r27c` | https://dl.google.com/android/repository/android-ndk-r27c-windows.zip |
| `nodejs-mobile/{bin,include}` | https://github.com/nodejs-mobile/nodejs-mobile/releases/tag/v18.20.4 (`…-android.zip`) |

```
npm run android                  # APK para telemóveis, em android/build
npm run android -- --emulador    # APK depurável para o emulador (x86_64)
```

## Chave de assinatura
O APK para telemóveis é assinado com a chave definitiva, em `~/.vana-local-android` (`vana-local.keystore` e
`senha.txt`; outra pasta: `VANA_ANDROID_KEY_DIR`). **Nunca vai para o Git e precisa de uma cópia de segurança:** sem ela
não há atualizações, e quem tiver a app tem de a desinstalar e perde o conteúdo. O build não a cria sozinho.

O APK do emulador usa `android/teste.keystore`, criada na primeira vez.

## Testar no emulador, com o ecrã bloqueado (Git Bash)
```
adb forward tcp:47800 tcp:47800            # anfitrião
adb emu redir add tcp:47801:47800          # jogadores, pela rede do telemóvel
adb shell "dumpsys battery unplug; input keyevent 223; dumpsys deviceidle force-idle"
VANA_TEST_HOST_SECRET=$(adb shell run-as pt.desbravadores.vanalocal cat files/anfitriao.key) \
VANA_TEST_LAN=http://127.0.0.1:47801 node scripts/e2e-vanaquest.cjs .
```

VanaDuelo (a fase A fecha a app à força; volta a abri-la antes da B):
```
export VANA_TEST_HOST_SECRET=$(adb shell run-as pt.desbravadores.vanalocal cat files/anfitriao.key)
export VANA_TEST_KILL="adb shell am force-stop pt.desbravadores.vanalocal"
node scripts/e2e-vanaduelo.cjs . A
node scripts/e2e-vanaduelo.cjs . B
```

Contas e pontos do VanaDuelo, numa instalação nova e com as mesmas variáveis (só o APK `--emulador` aceita o hub falso):
```
node scripts/fake-hub.cjs
adb reverse tcp:4798 tcp:4798
node scripts/e2e-vanaduelo-contas.cjs . A
node scripts/e2e-vanaduelo-contas.cjs . B
```

Para simular um ecrã ligado ao telemóvel (e `null` para o desligar):
```
adb shell settings put global overlay_display_devices 1920x1080/320
```

Para a conta, o modo Oficial e os outros jogos (`e2e-conta`, `e2e-oficial`, `e2e-resultados`, `e2e-vanacamp`,
`e2e-vanaespada`, `e2e-vanawords`), com o site falso a correr no PC (só o APK `--emulador` o aceita):
```
node scripts/fake-club-site.cjs
adb reverse tcp:4799 tcp:4799
```
