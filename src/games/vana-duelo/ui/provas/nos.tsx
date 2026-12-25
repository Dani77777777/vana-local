import type { EcraProva } from './tipos'
import { ListaOrdem, PorOrdem } from './comum'

export const nos: EcraProva<'nos'> = {
  Jogador: ({ pergunta, ...resto }) => (
    <>
      <p className="text-center text-white font-black text-2xl">{pergunta.no}: qual é a ordem?</p>
      <PorOrdem itens={pergunta.passos} {...resto} />
    </>
  ),
  Mostra: ({ pergunta, solucao, grande }) => (
    <>
      <p className={`text-center text-white font-black ${grande ? 'text-5xl' : 'text-xl'}`}>{pergunta.no}</p>
      <ListaOrdem itens={pergunta.passos} solucao={solucao} grande={grande} />
    </>
  ),
}
