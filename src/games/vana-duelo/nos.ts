/**
 * VanaDuelo — os passos dos nós, pela ordem certa. Aprovados pelo Daniel a 2026-12-25.
 * Escritos para só haver uma ordem possível. A ordem desta lista conta para as provas: juntar ou
 * trocar nós obriga a mudar TOTAL_NOS e VERSAO_REGRAS em regras.ts.
 *
 * Fontes:
 *  - https://wiki.pathfindersonline.org/w/AY_Honors/Knot_Tying/Answer_Key (direito, lais de guia, pescador)
 *  - https://en.wikipedia.org/wiki/Reef_knot (direito: «right over left; left over right»)
 *  - https://www.animatedknots.com/bowline-knot (lais de guia)
 *  - https://www.animatedknots.com/clove-hitch-knot-rope-end (volta do fiel)
 *  - https://www.netknots.com/rope_knots/fishermans-knot (pescador)
 *  - https://www.animatedknots.com/figure-8-knot (oito)
 */
export const NOS: { nome: string; passos: [string, string, string, string] }[] = [
  {
    nome: 'Nó direito',
    passos: [
      'Cruza a ponta da direita por cima da ponta da esquerda.',
      'Passa-a por baixo da outra, como ao começar a atar um sapato.',
      'Agora ao contrário: cruza a ponta da esquerda por cima da ponta da direita.',
      'Passa-a por baixo e puxa as duas pontas para apertar.',
    ],
  },
  {
    nome: 'Lais de guia',
    passos: [
      'Faz uma argola pequena na corda e deixa ponta que chegue para a laçada.',
      'Enfia a ponta na argola, de baixo para cima.',
      'Dá a volta com a ponta por trás da corda principal.',
      'Volta a enfiar a ponta na argola, de cima para baixo, e aperta.',
    ],
  },
  {
    nome: 'Volta do fiel',
    passos: [
      'Passa a ponta da corda à volta do poste.',
      'Cruza a ponta por cima da corda principal.',
      'Dá uma segunda volta ao poste.',
      'Enfia a ponta por baixo dessa segunda volta e aperta.',
    ],
  },
  {
    nome: 'Nó de pescador',
    passos: [
      'Põe as duas cordas lado a lado, com as pontas viradas para lados opostos.',
      'Com a ponta de uma, dá um nó simples à volta da outra.',
      'Faz o mesmo com a ponta da segunda corda e aperta os dois nós.',
      'Puxa as duas cordas em sentidos opostos até os nós encostarem.',
    ],
  },
  {
    nome: 'Nó de oito',
    passos: [
      'Cruza a ponta por cima da corda, a fazer uma argola.',
      'Passa a ponta por baixo da corda principal, para o outro lado.',
      'Enfia a ponta na argola.',
      'Puxa os dois lados para apertar o oito.',
    ],
  },
]
