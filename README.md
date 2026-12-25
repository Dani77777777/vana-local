# Vana Local

Os jogos ao vivo dos Desbravadores na rede local, **com ou sem internet**.
Um PC instala a app e passa a ser o anfitrião; os jogadores entram pelo browser do
telemóvel, na mesma rede Wi-Fi (ou no hotspot do PC), lendo um QR code.
Um telemóvel ou tablet Android também pode ser o anfitrião, sem PC: ver [android/README.md](android/README.md).

Jogos: **VanaQuest**, **VanaCamp: Infiltrados**, **VanaEspada · Onde Está?**, **VanaWords** e **VanaDuelo** (este só existe aqui, não no site). Há três modos:

- **Comunidade** — para qualquer pessoa, sem conta nem ativação; o conteúdo é criado na app e nunca dá XP nem Gold.
- **Oficial** — num PC ativado por um coordenador do clube; usa o conteúdo e os membros do clube e envia os
  pontos ao site, que os recalcula.
- **Evento** (só VanaQuest) — num PC ativado para um evento nacional; jogam vários núcleos e os resultados vão para o
  hub nacional, onde o líder de cada núcleo decide quanto valem no seu clube.

O **VanaDuelo** não é de nenhum dos três: cada jogo vale pontos ou é a brincar conforme as contas que estão na sala.

> Estado (versão 1.2.0): fases 1 a 6 feitas — núcleo e atualizações, modo Oficial, pontos enviados ao site,
> VanaCamp, VanaEspada, VanaWords, contas ligadas, VanaQuests do clube, app para Android, modo Evento e VanaDuelo com pontos. O VanaSketch fica para depois.

## Como funciona

| Ecrã | Onde | Endereço |
|---|---|---|
| Menus e apresentação | janela da app no PC (projetor) | `/` — só abre na janela da app |
| Comando do anfitrião | telemóvel do anfitrião ou janela no PC | `/control?room=…&token=…` (QR "Comando do anfitrião") |
| Jogador | telemóvel de cada jogador | `/play?pin=…` (QR da sala) |

- O PC é o único relógio do jogo: as intros e o fim do tempo avançam sozinhos no servidor,
  por isso o jogo **não para** se o telemóvel do anfitrião bloquear ou perder a rede.
- Cada ecrã recebe só o que pode ver (o telemóvel nunca recebe a resposta certa).
- Tudo fica gravado num SQLite local: se a app fechar à força a meio, a sala pode ser
  retomada ou terminada no ecrã inicial.

### Modo Comunidade
Sempre disponível, sem ativação. O conteúdo é criado na app (**Conteúdo → Quests**) e pode
ser trocado em ficheiros **`.vana`** (Importar/Exportar). Tem sempre a faixa
*"Conteúdo criado pelos jogadores — não é conteúdo oficial dos Desbravadores."*,
não mostra o logo do clube e **nunca dá XP/Gold**. No modo Oficial aparece o logo do clube (o da app do
site no telemóvel), que vem no pacote oficial.

### Modo Oficial
1. **Ativar** (uma vez, com internet): no início, "Ativar modo Oficial" → escolher o clube e o nome do PC.
   A app gera as chaves do PC (Ed25519; a privada fica cifrada com o `safeStorage` do Windows),
   mostra um código curto e abre o site do clube no browser. Um **coordenador** confirma o código no site.
2. A app descarrega o **pacote oficial assinado** pelo site (membros, quests, definições, época) e
   verifica a assinatura com a chave do clube guardada na ativação. Um pacote alterado não é usado.
3. O coordenador escolhe o **PIN local** (4–6 algarismos, guardado só como hash). O PIN é preciso
   para **ver** as quests oficiais (têm as respostas) e para **iniciar** jogos oficiais.
4. Com net, a app volta a descarregar o pacote ao arrancar e de 30 em 30 minutos, o que renova a
   ativação. 30 dias sem net = expirado (o pacote é apagado; o Comunidade continua). Revogado no site
   = tudo apagado. "Terminar ativação" apaga as chaves, o PIN e o pacote.
5. Nos jogos oficiais os jogadores escolhem o nome numa grelha de membros ("Quem és tu?") ou entram
   como convidados. Um membro só está uma vez na sala; o anfitrião pode **libertá-lo** para outro
   telemóvel. Os convidados escolhem no fim a quem doam os pontos. "Guardar prémios" fecha o jogo.

6. **Pontos (fase 3):** "Guardar prémios" cria um lote com quem jogou e todas as respostas,
   assinado logo pela chave do PC e guardado no SQLite. A app envia a fila ao arrancar, sempre
   que o site responde e de minuto a minuto (com espera crescente se falhar). O lote só sai da
   fila com "aplicado"/"já aplicado"; rejeitados ficam visíveis com o motivo; se o site pedir
   uma app mais nova, não envia e avisa. O site recalcula tudo — os totais da app não contam.
   No início aparece "N jogos por enviar ao clube" e **Enviar agora**.

### Modo Evento (jogos nacionais)
1. **Ativar** (com internet): no início, «Evento nacional» → nome do PC. Um super-admin confirma o código no hub e escolhe
   o evento. É uma ativação à parte: o PC continua ativado para o clube, com o seu pacote, PIN e jogos por enviar.
2. Os jogadores escolhem o **núcleo** e depois o **nome** (com pesquisa). Quem não está inscrito entra como convidado e pode
   dizer o núcleo; aqui os convidados não doam pontos.
3. No fim aparece «Os pontos são confirmados pelo líder do teu núcleo». «Guardar resultados» usa a mesma fila do Oficial.
4. O conteúdo apaga-se 2 dias depois do evento. Os jogos por enviar nunca se apagam; o hub aceita-os até 30 dias depois.

Código: `src/main/official.ts` (a mesma classe para os dois modos, com ficheiros e definições separados),
`src/renderer/pages/EventPage.tsx`, `src/games/vana-quest/ui/EventPicker.tsx`. O hub está em `HUB_URL` (`src/shared/constants.ts`).

**Quantos telemóveis:** com 200 simulados num PC, nenhuma resposta se perdeu e 95% foram aceites em menos de 30 ms; com 600
(o máximo do hub), em cerca de 80 ms. São medições sem Wi-Fi: numa sala a sério o limite é o router, não a app.
Nas salas com mais de 40 ecrãs, o que os jogadores fazem grava-se e envia-se em blocos de 100 ms (`src/main/rooms.ts`).

### VanaCamp: Infiltrados (fase 4)
- **Comunidade:** no início, VanaCamp → as opções do site (discussão presencial ou no telemóvel,
  Diretor do Clube, atribuição de papéis) → **Criar sala**. Os jogadores escrevem o nome. Sem XP/Gold.
  Na sala de espera o Narrador pode juntar bots (para experimentar ou completar a sala).
- **Oficial** (página Oficial, com o PIN): só membros do clube ("Quem és tu?", sem convidados);
  o preview dos papéis mostra os papéis de cada membro nos últimos jogos feitos neste PC.
  "Guardar prémios" envia ao site os papéis, as noites e os votos; **o site volta a jogar o jogo** e
  só dá pontos se chegar ao mesmo fim. Sem bots.
- O PC é o Narrador: o comando (telemóvel) vê todos os papéis e conduz as fases; o projetor nunca
  mostra papéis durante o jogo. Cada telemóvel recebe só o que o site lhe deixaria ver (o seu papel;
  os infiltrados veem-se uns aos outros; o chat dos infiltrados e dos que já foram para casa só
  chega a quem pode).
- Os ecrãs são os do site, copiados sem mudanças de fundo: `src/renderer/shims/supabase-client.ts`
  responde às consultas e ao "realtime" deles a partir do estado da sala, e
  `src/games/vana-camp/ui/actions.ts` liga as 44 ações do site ao servidor local.

### VanaEspada · Onde Está? (fase 5)
- **Comunidade:** Conteúdo → **Versículos** — o banco de versículos com o editor da Gestão do site
  (livro, capítulo, versículos, excerto, tradução, dificuldade), importar/exportar `.vana` e
  **Nova partida** (rondas, dificuldade, tempo). Sem XP/Gold.
- **Oficial** (página Oficial, com o PIN): os versículos vêm do pacote do clube; membros e convidados
  (que doam os prémios no fim), como no VanaQuest. "Guardar prémios" envia as rondas e cada palpite
  com o tempo; o site recalcula os pontos.
- O PC é o relógio: o aviso "Ronda X/Y" e o fim do tempo avançam sozinhos. A resposta certa nunca
  chega a um telemóvel ou ao projetor antes da revelação; os palpites dos outros também não.
- Ecrãs copiados do site; as consultas e as RPC deles são respondidas pelo substituto do Supabase
  a partir do estado que cada ecrã pode ver.

### VanaWords (fase 5)
- **Comunidade:** Conteúdo → **Banco do VanaWords** — o editor da Gestão do site (uma palavra ou uma lista),
  importar/exportar `.vana`, **Criar sala**. Com menos de 25 palavras usa a lista do jogo. Na sala de espera
  o anfitrião pode juntar bots.
- **Oficial** (página Oficial): palavras do pacote do clube; só membros (como no site), sem bots. "Guardar prémios"
  envia as equipas, a grelha e cada turno; o site volta a jogar o jogo e dá 100 XP + 50 Gold a quem ganhou
  e 40 XP + 20 Gold a quem perdeu.
- As cores das palavras escondidas só chegam ao comando e aos telemóveis dos Arautos; o telemóvel do
  Arauto mostra a vista dele sozinho. Sem tempos: o anfitrião avança.
- As fontes do jogo (Newsreader, Source Sans 3) vêm instaladas com a app (sem Google Fonts).

A app nunca pede nem guarda a palavra-passe da conta. O lado do site está em
`desbravadores-abrantes/docs/VanaLocal.md`.

### VanaDuelo
- No início, VanaDuelo → **Criar sala**. De 2 a 8 jogadores, sem conteúdo para preparar. A sala é do modo `duel`, só dele.
- Provas de 10 a 20 segundos, iguais para todos e ao mesmo tempo: Bússola, Morse, Nós, Livros da Bíblia e Pegadas. Ganha quem
  chegar primeiro aos 5 pontos (no máximo 15 provas, e até 5 desempates). O jogo avança sozinho.
- **Não precisa de projetor.** O anfitrião também pode jogar: «Jogar neste telemóvel» (ou PC) abre o ecrã de um jogador com um
  menu para pausar, tirar alguém e terminar. As ordens dele vão por `POST /api/host/rooms/:id/action`.
- Quem perde a ligação tem 60 segundos para voltar; depois conta como saída. Terminar a meio anula o jogo. Se a app fechar a
  meio de uma prova, essa prova não conta.
- `regras.ts` não importa nada: gera as provas a partir de uma semente, corrige, pontua e volta a jogar um registo completo
  (`rejogar`). Mudar uma prova, uma palavra ou uma pontuação obriga a subir `VERSAO_REGRAS`.
- O primeiro toque de cada jogador numa prova fica no registo (`mexeram`), mesmo que outro acerte antes: é o que conta como
  ter começado a responder.
- O hub tem uma cópia exata de `regras.ts` e de `exemplos.json` em `lib/vana-duelo/`. Ao mudar as regras, corre
  `bun scripts/exemplos-vanaduelo.ts` e copia os dois ficheiros.
- Juntar uma prova: um bloco em `regras.ts`, a pergunta em `perguntas.ts` e um ecrã em `ui/provas/`. Os passos dos nós e as
  fontes estão em `nos.ts`. O logótipo (`public/images/VanaDuelo.svg`) é provisório.

**Contas e pontos** (`src/main/duelistas.ts`, ecrãs em `ui/Conta.tsx` e `DuelAccountsCard.tsx`)
- Cada pessoa liga a conta do clube no próprio telemóvel, ao entrar na sala: a app mostra um código, a pessoa confirma-o no hub
  (`/app-local/jogar`) e escolhe um PIN de 4 algarismos. Depois entra com o PIN, mesmo sem internet. São outras contas que não
  «A minha conta»: ver **Definições → Jogadores do VanaDuelo**.
- **O jogo vale pontos** se, ao começar, houver pelo menos duas contas ligadas na sala e o VanaDuelo estiver ligado no hub. A
  sala de espera diz sempre se vale e porquê. Cada desforra decide outra vez. Os valores vêm do hub, nunca do código.
- No fim, o registo do jogo vai para a fila de envios (a mesma dos outros modos; cada destino envia à parte). Leva o id da
  ligação de cada conta e **nenhum nome**. O hub volta a jogar o registo, dá os pontos e responde; repetir não duplica.
- A app só fala com o hub, com uma chave do aparelho criada na primeira vez e guardada cifrada. Guarda de cada conta: id da
  ligação, nome curto, classe, núcleo e o PIN em `scrypt`. Nunca email, foto, palavra-passe ou tokens. Fica tudo em
  `settings.vanaDuelo` (não foi precisa uma migração da base de dados).
- PIN errado: ao 5.º erro espera 30 segundos, e cada vez mais até 10 minutos, mesmo reiniciando a app. Quem se esqueceu do PIN
  liga a conta outra vez e escolhe outro.
- As contas atualizam-se ao arrancar, de 30 em 30 minutos e ao criar uma sala. Remover sem internet tira a conta logo; o hub
  fica a saber depois. Aparelho bloqueado no hub: as contas saem, os jogos por enviar são recusados e há **Começar de novo**.
- **Limites a saber:** quem tem o PIN da sala vê o nome curto, a classe e o núcleo das contas do aparelho. Na rede local os
  telemóveis falam com a app por `http`, por isso alguém da mesma rede com ferramentas próprias podia ler um PIN: por isso a
  app pede para não se usar o do telemóvel ou do banco, e o PIN só serve nos jogos daquele aparelho.

### Conta ligada e VanaQuests do clube (fase 6)
- **Definições → A minha conta:** o membro liga a conta do site do clube a este PC (código curto confirmado no site em
  `/app-local/ligar`). Só coordenação, dirigentes e desbravadores investidos. Só identifica: **não** dá modo Oficial nem
  pontos. A app confirma a ligação ao arrancar e de 30 em 30 minutos; desligada no perfil do site = a app mostra-o.
  Código: `src/main/account.ts`, `src/renderer/components/AccountCard.tsx`.
- **Conteúdo → Quests → Do clube:** as VanaQuests que o clube partilhou na Gestão, só com a conta ligada. Ficam
  guardadas para jogar sem net; são jogos da Comunidade (aviso no ecrã, nunca XP nem Gold). Dá para copiar uma para
  as quests da comunidade e editá-la.
- **Enviar ao clube…:** manda uma quest da comunidade para as sugestões do site, em nome da conta ligada. A Gestão do
  VanaQuest revê; aprovada = quest do clube e XP para o autor. (Também se pode sugerir no site, em
  `/jogos/vana-quest/sugerir`, carregando o `.vana`.) Código: `src/games/vana-quest/ui/ClubQuests.tsx`.

## Desenvolvimento

Requisitos: Node 22+, npm, [Bun](https://bun.sh) (só para os testes).

```bash
npm install          # instala e compila o better-sqlite3 para o Electron
npm run dev          # app com o Vite (HMR, também nos telemóveis)
npm test             # testes (bun test)
npm run typecheck
npm run build        # compila main (esbuild) + interface (Vite) para dist/
npm start            # corre a versão compilada
```

Estrutura:

```
src/main/        processo principal: servidor Express + Socket.io, salas, SQLite, atualizações
src/renderer/    interface React (menus, rotas /play e /control, ligação à sala)
src/games/<id>/  um módulo por jogo: server.ts (lógica) + ui/ (ecrãs)
src/shared/      tipos e utilitários copiados do site (utils/*.ts, com os testes)
public/          imagens e sons copiados do site
```

### Ficheiros copiados do site
Os ecrãs e a lógica do VanaQuest são **cópias** de `desbravadores-abrantes` (commit `aca118e`).
Cada ficheiro copiado começa com um comentário com o caminho de origem e o commit, para se
poder voltar a sincronizar. Só se trocou a camada de dados (Supabase → Socket.io); os
imports `@/components/…`, `@/utils/…`, `@/lib/actions/…`, `next/navigation` e `next/link`
continuam a funcionar através de aliases (ver `vite.config.ts` e `tsconfig.json`).

### Testes de ponta a ponta sem a janela
Fora da app instalada podem usar-se três variáveis:
`VANA_TEST_HOST_SECRET` (chave do anfitrião fixa, ≥16 caracteres),
`VANA_USER_DATA` (pasta de dados de teste) e `VANA_HUB_URL` (outro hub para o modo Evento e o VanaDuelo). Na app instalada são ignoradas.

```bash
# terminal 1
VANA_TEST_HOST_SECRET=teste-anfitriao-1234567890 VANA_USER_DATA=/tmp/vana-teste npm start
# terminal 2 — quest de 10 perguntas com 15 telemóveis simulados
npm run test:e2e
```

Modo Oficial sem internet nem Supabase: `node scripts/fake-club-site.cjs` (um "site do clube" que segue
o contrato de `/api/app-local/*`) e, com a app a correr numa pasta de dados nova,
`node scripts/e2e-oficial.cjs .` (ativa, PIN, jogo oficial com membros e convidado, pacote alterado,
revogação) e `node scripts/e2e-resultados.cjs . A` / `B` (fila de resultados: sem net, fechar a app à
força e reabrir, envio, app antiga, rejeitado). `node scripts/e2e-vanacamp.cjs .`: VanaCamp com
7 telemóveis (o que cada um vê, jogo completo) e oficial com 4 membros até o lote chegar ao site.
`node scripts/e2e-vanaespada.cjs .`: VanaEspada com 6 telemóveis e oficial (membro + convidado) até ao lote.
`node scripts/e2e-vanawords.cjs .`: VanaWords com 4 telemóveis (quem vê as cores) e oficial até ao lote. Fora da app instalada o site do clube pode ser `http://127.0.0.1`.

`node scripts/e2e-vanaduelo.cjs . A`: VanaDuelo com 2 telemóveis (o que cada um recebe, queda e regresso, desforra) e com 8;
no fim fecha a app à força a meio de uma prova. Volta a abri-la e corre `node scripts/e2e-vanaduelo.cjs . B`. Não precisa do site falso.

Contas e pontos do VanaDuelo: com `node scripts/fake-hub.cjs` a correr e a app numa pasta de dados nova com
`VANA_HUB_URL=http://127.0.0.1:4798`, `node scripts/e2e-vanaduelo-contas.cjs . A` (ligar contas, PIN, jogar sem net; no fim fecha
a app à força), voltar a abri-la e `node scripts/e2e-vanaduelo-contas.cjs . B` (enviar, repetir, remover, bloquear). O hub falso
não volta a jogar o registo: isso testa-se no repositório do hub.

Modo Evento: com `fake-club-site.cjs` e `node scripts/fake-hub.cjs` a correr, `node scripts/e2e-evento.cjs . A`, fechar a app à
força, `curl -X POST "http://127.0.0.1:4798/test/results-mode?mode=lose"`, reabrir a app e `node scripts/e2e-evento.cjs . B`.
Carga: só com o hub falso, `node scripts/carga-evento.cjs . 200` (número de telemóveis; o 3.º argumento são os ms em que todos respondem).

## Instalador e atualizações

```bash
npm run dist         # cria release/Vana-Local-Setup-<versão>.exe (NSIS), sem publicar
npm run android      # cria android/build/Vana-Local-<versão>.apk, sem publicar
npm run release      # cria os dois e publica-os nas GitHub Releases de Dani77777777/vana-local
```

`npm run release` (`scripts/release.mjs`) vai buscar o token à sessão do GitHub CLI da conta dona do repositório
(`gh auth token --user Dani77777777`): não é preciso criar token. Antes de publicar, sobe a versão em `package.json`
e fecha o `npm run dev` (se correr ao mesmo tempo, o instalador sai estragado). Depois escreve as novidades no Release.
O APK precisa da chave de assinatura e das ferramentas descritas em [android/README.md](android/README.md): sem elas o
`release` para antes de mexer no GitHub.

- A app procura atualizações ao arrancar e de 4 em 4 horas e descarrega-as em segundo plano
  (atualizações diferenciais, com blockmap).
- Instala **só quando a app fecha**, ou com *"Reiniciar e atualizar"* — botão desativado
  enquanto houver uma sala aberta. Nunca reinicia a meio de um jogo.
- No Android a app só avisa: a pessoa descarrega o APK e instala-o por cima.
- As notas da versão (texto da GitHub Release) aparecem no ecrã **"Novidades"** depois de atualizar.

### Aviso do Windows SmartScreen
A app ainda não tem certificado de assinatura de código. Ao instalar, o Windows pode mostrar
*"O Windows protegeu o seu PC"*: carrega em **Mais informações → Executar mesmo assim**.

### Firewall
Na primeira vez a app explica o pedido da Firewall do Windows antes de se abrir à rede:
marca **Redes privadas** e carrega em **Permitir acesso**. A ajuda *"Os telemóveis não
entram?"* está no menu **Ajuda** da app.

## Créditos
- Jogos, ecrãs e regras: plataforma dos Desbravadores de Abrantes (`desbravadores-abrantes`).
- Músicas: criadas com o [Suno](https://suno.com).
