import { Navigate, Route, Routes } from 'react-router'
import { Toaster } from 'sonner'
import { hostBridge } from './lib/host'
import { HostShell } from './pages/HostShell'
import { HomePage } from './pages/HomePage'
import { ContentPage } from './pages/ContentPage'
import { SettingsPage } from './pages/SettingsPage'
import { HelpPage } from './pages/HelpPage'
import { ExternalRoomPage, RoomPage } from './pages/RoomPage'
import { PlayPage } from './pages/PlayPage'
import { ControlPage } from './pages/ControlPage'
import { QuestEditPage } from '@app/games/vana-quest/ui/LibraryPage'
import { OfficialPage } from './pages/OfficialPage'
import { EventPage } from './pages/EventPage'
import { CampSetupPage } from '@app/games/vana-camp/ui/CampSetup'
import { DueloSetupPage } from '@app/games/vana-duelo/ui/DueloSetup'

/** Menus e apresentação: só na janela da app. Um telemóvel que chegue aqui vai para /play. */
function HostOnly({ children }: { children: React.ReactNode }) {
  if (!hostBridge()) return <Navigate to="/play" replace />
  return <>{children}</>
}

export function App() {
  return (
    <>
      <Toaster richColors position="top-center" />
      <Routes>
        <Route path="/play" element={<PlayPage />} />
        <Route path="/control" element={<ControlPage />} />
        <Route path="/sala/:roomId" element={<HostOnly><RoomPage /></HostOnly>} />
        {/* A apresentação num ecrã ligado ao telemóvel (Android) */}
        <Route path="/ecra/:roomId" element={<HostOnly><ExternalRoomPage /></HostOnly>} />
        <Route element={<HostOnly><HostShell /></HostOnly>}>
          <Route index element={<HomePage />} />
          <Route path="/conteudo" element={<ContentPage />} />
          <Route path="/conteudo/:kind" element={<ContentPage />} />
          <Route path="/conteudo/vana-quest/:questId" element={<QuestEditPage />} />
          <Route path="/oficial" element={<OfficialPage />} />
          <Route path="/evento" element={<EventPage />} />
          <Route path="/jogar/vana-camp" element={<CampSetupPage />} />
          <Route path="/jogar/vana-duelo" element={<DueloSetupPage />} />
          <Route path="/definicoes" element={<SettingsPage />} />
          <Route path="/ajuda" element={<HelpPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  )
}
