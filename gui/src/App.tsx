import { ChatPanel } from './components/Chat/ChatPanel'
import { Composer } from './components/Composer/Composer'
import { ModeSelect } from './components/ModeSelect/ModeSelect'
import { AgentFlow } from './components/AgentFlow/AgentFlow'
import { ChangesPanel } from './components/Changes/ChangesPanel'
import { Marketplace } from './components/Marketplace/Marketplace'
import { AccountPanel } from './components/Account/AccountPanel'
import './styles/app.css'

export default function App() {
  return (
    <main className="app-shell">
      <aside className="app-sidebar">
        <ModeSelect />
        <Marketplace />
        <AccountPanel />
      </aside>
      <section className="app-workspace">
        <ChatPanel />
        <AgentFlow />
        <ChangesPanel />
        <Composer />
      </section>
    </main>
  )
}
