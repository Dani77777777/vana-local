// Constrói o APK do Vana Local só com as ferramentas do Android SDK (sem Gradle).
//
//   npm run android                APK para telemóveis (arm64), assinado com a chave definitiva
//   npm run android -- --emulador  APK depurável para o emulador do PC (x86_64)
//
// Precisa de: Android SDK (platforms/android-36, build-tools), JDK 17+ e, em android/.tools
// (fora do Git): ndk/android-ndk-r27c e nodejs-mobile (v18.20.4). Ver android/README.md.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build as esbuild } from 'esbuild'
import { build as vite } from 'vite'

const exec = promisify(execFile)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const p = (...a) => path.join(root, ...a)
const win = process.platform === 'win32'
const exe = (f) => (win ? `${f}.exe` : f)
const MIN_SDK = 26
const emulator = process.argv.includes('--emulador')
const ABIS = emulator ? { x86_64: 'x86_64-linux-android' } : { 'arm64-v8a': 'aarch64-linux-android' }

/** Os textos dizem "telemóvel" em vez de "PC" (src/shared/device.ts). */
const ANDROID = { __VANA_ANDROID__: 'true' }

const pkg = JSON.parse(fs.readFileSync(p('package.json'), 'utf8'))
const [major, minor, patch] = pkg.version.split('.').map(Number)
const versionName = emulator ? `${pkg.version}-emulador` : pkg.version
const versionCode = major * 10000 + minor * 100 + patch

function need(file, what) {
  if (!fs.existsSync(file)) throw new Error(`Falta ${what}: ${file}`)
  return file
}
const last = (dir) => fs.readdirSync(dir).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1)

const sdk = need(process.env.ANDROID_HOME ?? (win
  ? path.join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk')
  : path.join(os.homedir(), 'Android', 'Sdk')), 'o Android SDK')
const tools = path.join(sdk, 'build-tools', last(path.join(sdk, 'build-tools')))
const androidJar = need(path.join(sdk, 'platforms', 'android-36', 'android.jar'), 'a plataforma android-36')
const ndkRoot = need(p('android/.tools/ndk/android-ndk-r27c'), 'o NDK r27c')
const llvm = path.join(ndkRoot, 'toolchains/llvm/prebuilt', win ? 'windows-x86_64' : process.platform === 'darwin' ? 'darwin-x86_64' : 'linux-x86_64')
const nodeMobile = need(p('android/.tools/nodejs-mobile'), 'o nodejs-mobile')
const src = p('android/app/src/main')
const out = p('android/build')
const o = (...a) => path.join(out, ...a)

async function run(cmd, args, opts = {}) {
  try {
    return await exec(cmd, args, { maxBuffer: 1 << 26, ...opts })
  } catch (e) {
    throw new Error(`${path.basename(cmd)} falhou:\n${e.stdout ?? ''}${e.stderr ?? e.message}`)
  }
}
const files = (dir, ext) => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((d) => d.isFile() && d.name.endsWith(ext)).map((d) => path.join(d.parentPath, d.name))

/** Letras latinas com acento (o Node do telemóvel não tem ICU; ver src/mobile/unicode.ts). */
async function latinTable() {
  const res = await esbuild({ entryPoints: [p('src/mobile/unicode.ts')], bundle: true, format: 'esm', write: false, logLevel: 'warning' })
  const mod = await import(`data:text/javascript;base64,${Buffer.from(res.outputFiles[0].contents).toString('base64')}`)
  return mod.latinDecompositions()
}

/**
 * Sem ICU, `\p{ID_Start}` e `\p{ID_Continue}` nem sequer compilam. O path-to-regexp (Express) só os usa nos
 * nomes dos parâmetros das rotas (`:id`), que nesta app são ASCII.
 */
const noIcu = {
  name: 'sem-icu',
  setup(b) {
    b.onLoad({ filter: /path-to-regexp[\\/]dist[\\/]index\.js$/ }, (args) => ({
      contents: fs.readFileSync(args.path, 'utf8').replaceAll('\\p{ID_Start}', 'A-Za-z').replaceAll('\\p{ID_Continue}', '\\w'),
      loader: 'js',
    }))
  },
}

/** Servidor + interface → app.zip (o serviço extrai-o na primeira vez). */
async function web() {
  await Promise.all([
    vite({ configFile: p('vite.config.ts'), logLevel: 'warn', define: ANDROID, build: { outDir: o('app/renderer'), emptyOutDir: true } }),
    esbuild({
      entryPoints: [p('src/mobile/index.ts')],
      outfile: o('app/main.js'),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node18',
      logLevel: 'warning',
      define: { ...ANDROID, __LATIN__: JSON.stringify(await latinTable()) },
      plugins: [noIcu],
      alias: { 'better-sqlite3': p('src/mobile/sqlite.ts') },
      // Aceleradores opcionais do ws e o Vite (só em desenvolvimento).
      external: ['bufferutil', 'utf-8-validate', 'vite'],
    }),
  ])
  // Uma dependência nova com \p{…} só falharia no telemóvel: falha já aqui.
  if (/\\p\{/.test(fs.readFileSync(o('app/main.js'), 'utf8'))) throw new Error('O servidor usa \\p{…}, que o Node do telemóvel não suporta.')
  fs.copyFileSync(p('node_modules/node-sqlite3-wasm/dist/node-sqlite3-wasm.wasm'), o('app/node-sqlite3-wasm.wasm'))
  fs.mkdirSync(o('apk/assets'), { recursive: true })
  await run('jar', ['--create', '--no-manifest', '--file', o('apk/assets/app.zip'), '-C', o('app'), '.'])
}

/** Recursos + manifesto → base.apk; Java → classes.dex. */
async function java() {
  fs.mkdirSync(o('res/drawable'), { recursive: true })
  fs.cpSync(path.join(src, 'res'), o('res'), { recursive: true })
  fs.copyFileSync(p('build/icon.png'), o('res/drawable/icon.png'))
  const aapt2 = path.join(tools, exe('aapt2'))
  await run(aapt2, ['compile', '--dir', o('res'), '-o', o('res.zip')])
  await run(aapt2, ['link', '-I', androidJar, '--manifest', path.join(src, 'AndroidManifest.xml'), '--java', o('gen'),
    '--version-code', String(versionCode), '--version-name', versionName,
    // Só no emulador: deixa os testes automáticos ler a chave do anfitrião (adb run-as).
    ...(emulator ? ['--debug-mode'] : []), '-o', o('base.apk'), o('res.zip')])
  await run('javac', ['--release', '17', '-Xlint:all,-options,-serial', '-Werror', '-encoding', 'UTF-8', '-classpath', androidJar, '-d', o('classes'),
    ...files(path.join(src, 'java'), '.java'), ...files(o('gen'), '.java')])
  fs.mkdirSync(o('apk'), { recursive: true })
  await run('java', ['-cp', path.join(tools, 'lib/d8.jar'), 'com.android.tools.r8.D8', '--release', '--min-api', String(MIN_SDK),
    '--lib', androidJar, '--output', o('apk'), ...files(o('classes'), '.class')])
}

async function native([abi, triple]) {
  const lib = o('apk/lib', abi)
  fs.mkdirSync(lib, { recursive: true })
  const nodeLib = path.join(nodeMobile, 'bin', abi)
  await run(path.join(llvm, 'bin', exe('clang++')), [
    `--target=${triple}${MIN_SDK}`, '-std=c++17', '-O2', '-fPIC', '-shared', '-Wall', '-Wl,-z,max-page-size=16384',
    '-isystem', path.join(nodeMobile, 'include/node'), path.join(src, 'cpp/native.cpp'),
    '-L', nodeLib, '-lnode', '-llog', '-o', path.join(lib, 'libvana.so'),
  ])
  fs.copyFileSync(path.join(nodeLib, 'libnode.so'), path.join(lib, 'libnode.so'))
  fs.copyFileSync(path.join(llvm, 'sysroot/usr/lib', triple, 'libc++_shared.so'), path.join(lib, 'libc++_shared.so'))
}

/**
 * Telemóveis: a chave definitiva, fora do repositório. Nunca se cria sozinha: um APK só atualiza outro assinado
 * com a mesma chave. Emulador: uma chave de testes, criada na primeira vez.
 */
async function keystore() {
  if (!emulator) {
    const dir = process.env.VANA_ANDROID_KEY_DIR ?? path.join(os.homedir(), '.vana-local-android')
    return {
      file: need(path.join(dir, 'vana-local.keystore'), 'a chave de assinatura (repõe a cópia de segurança; ver android/README.md)'),
      pass: `file:${need(path.join(dir, 'senha.txt'), 'a senha da chave de assinatura')}`,
    }
  }
  const file = p('android/teste.keystore')
  if (!fs.existsSync(file)) {
    await run('keytool', ['-genkeypair', '-keystore', file, '-storepass', 'android', '-keypass', 'android', '-alias', 'teste',
      '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=Vana Local (teste)'])
  }
  return { file, pass: 'pass:android' }
}

const started = Date.now()
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
const key = await keystore() // antes de tudo: sem chave não vale a pena compilar
await Promise.all([web(), java(), ...Object.entries(ABIS).map(native)])

// O app.zip já vai comprimido: guardá-lo tal e qual torna a primeira abertura (e o build) mais rápida.
await run('jar', ['--update', '--no-manifest', '--file', o('base.apk'), '-C', o('apk'), 'lib', '-C', o('apk'), 'classes.dex'])
await run('jar', ['--update', '--no-manifest', '--no-compress', '--file', o('base.apk'), '-C', o('apk'), 'assets'])
await run(path.join(tools, exe('zipalign')), ['-P', '16', '-f', '4', o('base.apk'), o('aligned.apk')])
// O nome é o que a app procura no Release (src/mobile/updater.ts).
const apk = o(`Vana-Local-${versionName}.apk`)
await run('java', ['-jar', path.join(tools, 'lib/apksigner.jar'), 'sign', '--ks', key.file, '--ks-pass', key.pass, '--out', apk, o('aligned.apk')])
await run('java', ['-jar', path.join(tools, 'lib/apksigner.jar'), 'verify', apk])
console.log(`${path.relative(root, apk)} — ${(fs.statSync(apk).size / 1e6).toFixed(0)} MB em ${((Date.now() - started) / 1000).toFixed(0)} s`)
