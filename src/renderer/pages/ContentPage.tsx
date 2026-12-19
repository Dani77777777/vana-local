import { NavLink, useParams } from 'react-router'
import { UI_MODULES } from '@app/games/registry.ui'

/** Editor de conteúdo da comunidade: um separador por tipo de conteúdo. */
const TABS = [
  { id: 'vana-quest', label: 'Quests', game: 'VanaQuest', ready: true },
  { id: 'vana-espada', label: 'Versículos', game: 'VanaEspada', ready: true },
  { id: 'vana-sketch', label: 'Packs do VanaSketch', game: 'VanaSketch', ready: false },
  { id: 'vana-words', label: 'Banco do VanaWords', game: 'VanaWords', ready: true },
] as const

export function ContentPage() {
  const { kind = 'vana-quest' } = useParams()
  const tab = TABS.find((t) => t.id === kind) ?? TABS[0]
  const Editor = UI_MODULES[tab.id]?.ContentEditor

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2 border-b pb-3">
        {TABS.map((t) => (
          <NavLink
            key={t.id}
            to={`/conteudo/${t.id}`}
            className={() =>
              `px-4 py-2 rounded-xl text-sm font-bold transition-colors ${
                t.id === tab.id ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'
              } ${t.ready ? '' : 'opacity-60'}`
            }
          >
            {t.label}
          </NavLink>
        ))}
      </div>
      {Editor && tab.ready ? (
        <Editor />
      ) : (
        <div className="bg-white rounded-3xl border p-10 text-center text-gray-500">
          <p className="font-bold text-gray-700">{tab.label} — {tab.game}</p>
          <p className="text-sm mt-1">Este jogo chega numa próxima versão da app.</p>
        </div>
      )}
    </div>
  )
}
