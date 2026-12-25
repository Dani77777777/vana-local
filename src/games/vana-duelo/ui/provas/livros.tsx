import type { EcraProva } from './tipos'
import { ListaOrdem, PorOrdem } from './comum'

export const livros: EcraProva<'livros'> = {
  Jogador: ({ pergunta, ...resto }) => (
    <>
      <p className="text-center text-white font-black text-2xl">Qual vem primeiro na Bíblia?</p>
      <PorOrdem itens={pergunta.livros} {...resto} />
    </>
  ),
  Mostra: ({ pergunta, solucao, grande }) => (
    <>
      <p className={`text-center text-white font-black ${grande ? 'text-5xl' : 'text-xl'}`}>Pela ordem da Bíblia</p>
      <ListaOrdem itens={pergunta.livros} solucao={solucao} grande={grande} />
    </>
  ),
}
