// Publica uma versão nova nas GitHub Releases, para o PC e para Android (as apps instaladas atualizam-se a partir
// daí: a do PC sozinha, a do telemóvel avisa e a pessoa instala).
// O token vem da sessão do GitHub CLI (`gh`) da conta dona do repositório: não é preciso criar nenhum.
// Uso: sobe a versão no package.json, fecha o `npm run dev` e corre `npm run release`.
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const yml = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8')
const owner = /^\s*owner:\s*(\S+)/m.exec(yml)?.[1]
const repo = /^\s*repo:\s*(\S+)/m.exec(yml)?.[1]
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
if (!owner || !repo) throw new Error('Falta o publish (owner/repo) no electron-builder.yml.')

const fail = (msg) => { console.error(`\n✖ ${msg}\n`); process.exit(1) }
const gh = (args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

let token
try {
  token = gh(['auth', 'token', '--user', owner])
} catch {
  fail(`O GitHub CLI não tem sessão iniciada na conta ${owner}. Corre: gh auth login`)
}

process.env.GH_TOKEN = token // também para o gh() abaixo
const env = { ...process.env }
try {
  execFileSync('gh', ['api', `repos/${owner}/${repo}`, '--silent'], { env, stdio: 'ignore' })
} catch {
  fail(`O repositório ${owner}/${repo} não existe (ou a conta não tem acesso). Cria-o primeiro no GitHub.`)
}
try {
  execFileSync('gh', ['api', `repos/${owner}/${repo}/releases/tags/v${version}`, '--silent'], { env, stdio: 'ignore' }) // só encontra Releases publicados
  fail(`Já existe um Release v${version}. Sobe a versão no package.json antes de publicar.`)
} catch { /* não existe: ótimo */ }

console.log(`A publicar a versão ${version} em ${owner}/${repo}…`)
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: root, env, stdio: 'inherit', shell: true })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
// O APK primeiro: se faltar a chave ou as ferramentas do Android, para aqui, antes de mexer no GitHub.
run('npm', ['run', 'android'])
const apk = `Vana-Local-${version}.apk`
// O Release é criado primeiro como rascunho: se o electron-builder o criar, envia os ficheiros em paralelo e
// tenta criá-lo duas vezes ao mesmo tempo (a segunda falha e o .exe e o latest.yml ficam por enviar).
const tag = `v${version}`
const draft = () => { try { return JSON.parse(gh(['api', `repos/${owner}/${repo}/releases`])).find((r) => r.tag_name === tag && r.draft) } catch { return null } }
if (!draft()) execFileSync('gh', ['release', 'create', tag, '-R', `${owner}/${repo}`, '--draft', '--title', version, '--notes', ''], { env, stdio: 'ignore' })
run('npm', ['run', 'build'])
run('npx', ['electron-builder', '--win', '--publish', 'always'])
run('gh', ['release', 'upload', tag, `android/build/${apk}`, '-R', `${owner}/${repo}`, '--clobber'])
const names = (draft()?.assets ?? []).map((a) => a.name)
const needed = [`Vana-Local-Setup-${version}.exe`, `Vana-Local-Setup-${version}.exe.blockmap`, 'latest.yml', apk]
const missing = needed.filter((n) => !names.includes(n))
if (missing.length) fail(`O Release ficou em rascunho: faltam ${missing.join(', ')}. Envia-os com: gh release upload ${tag} <ficheiro> -R ${owner}/${repo} (os do PC estão em release/, o APK em android/build/)`)
execFileSync('gh', ['release', 'edit', tag, '-R', `${owner}/${repo}`, '--draft=false', '--latest'], { env, stdio: 'ignore' })
console.log(`\n✔ Versão ${version} publicada. Abre o Release no GitHub e escreve as novidades (aparecem no ecrã "Novidades" da app):`)
console.log(`  https://github.com/${owner}/${repo}/releases/tag/v${version}\n`)
