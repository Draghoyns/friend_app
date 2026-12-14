import { useEffect, useRef, useState } from 'react'
import { CalendarPlus } from 'lucide-react'
import { Capacitor } from '@capacitor/core'
import { App as CapApp } from '@capacitor/app'
import { useStore } from '@/store/useStore'
import { UiContext } from '@/lib/ui'
import type { Friend, FriendCreate } from '@/types'
import { scheduleWeeklyNudge } from '@/hooks/useLocalNotifications'
import { confirmBundle } from '@/hooks/useLiveUpdate'
import Header             from '@/components/layout/Header'
import OrbitTab           from '@/components/OrbitTab'
import FriendsTab         from '@/components/FriendsTab'
import LevelsTab          from '@/components/LevelsTab'
import TimelineTab        from '@/components/TimelineTab'
import StatsTab           from '@/components/StatsTab'
import Sidebar            from '@/components/Sidebar'
import FriendDetail       from '@/components/FriendDetail'
import FriendModal        from '@/components/FriendModal'
import LogMeetupModal     from '@/components/LogMeetupModal'
import ContactImportModal from '@/components/ContactImportModal'

type Modal =
  | { kind: 'detail'; friend: Friend }
  | { kind: 'edit';   friend: Friend }
  | { kind: 'new';    draft?: Partial<FriendCreate> }
  | { kind: 'log';    friend?: Friend }
  | { kind: 'meetup'; friend: Friend; meetupId: number }
  | { kind: 'import' }
  | null

export default function App() {
  const { activeTab, sidebarOpen, theme, accentColor, setActiveTab, setSidebarOpen, friends, tiers,
          notificationsEnabled, notificationHour, notificationMinute, notificationWeekday } = useStore()
  const [modal, setModal] = useState<Modal>(null)
  // Mirror of `modal` for listeners that must read it synchronously (the
  // Android back button fires outside React's render cycle).
  const modalRef = useRef<Modal>(null)
  modalRef.current = modal

  // The open friend must track the store, otherwise logging a meetup from
  // inside the editor leaves a stale copy on screen.
  const openFriend = modal && 'friend' in modal && modal.friend
    ? friends.find(f => f.id === modal.friend!.id) ?? null
    : null

  const ui = {
    openFriend: (f: Friend) => setModal({ kind: 'detail', friend: f }),
    openEdit:   (f: Friend) => setModal({ kind: 'edit',   friend: f }),
    openNew:    (draft?: Partial<FriendCreate>) => setModal({ kind: 'new', draft }),
    openLog:    (f?: Friend) => setModal({ kind: 'log', friend: f }),
    openEditMeetup: (f: Friend, meetupId: number) => setModal({ kind: 'meetup', friend: f, meetupId }),
    openImport: () => setModal({ kind: 'import' }),
  }

  useEffect(() => {
    document.documentElement.classList.toggle('light', theme === 'light')
  }, [theme])

  useEffect(() => {
    document.documentElement.style.setProperty('--accent', accentColor)
  }, [accentColor])

  // A bundle pulled over WiFi is on probation until the app says it booted;
  // without this the plugin rolls back to the previous one.
  useEffect(() => { confirmBundle() }, [])

  // Re-arm the weekly nudge whenever the app comes to the foreground, so its
  // body always lists the friends who are actually overdue right now.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    const rearm = () => {
      const st = useStore.getState()
      if (st.notificationsEnabled) {
        scheduleWeeklyNudge(st.notificationWeekday, st.notificationHour, st.notificationMinute, st.friends, st.tiers)
      }
    }
    rearm()
    const promise = CapApp.addListener('appStateChange', ({ isActive }) => { if (isActive) rearm() })
    return () => { promise.then(h => h.remove()).catch(() => {}) }
  }, [notificationsEnabled, notificationHour, notificationMinute, notificationWeekday, friends, tiers])

  // Android back button: close the top-most layer instead of quitting.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    window.history.pushState({ capBack: true }, '')
    function onPopState() {
      window.history.pushState({ capBack: true }, '')
      if (useStore.getState().sidebarOpen) { setSidebarOpen(false); return }
      if (modalRef.current) { setModal(null); return }
      CapApp.minimizeApp()
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  // Keyboard shortcuts — desktop only in practice, ignored while typing.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement).tagName
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault()
        setModal({ kind: 'new' })
      } else if (e.key === '/') {
        e.preventDefault()
        setActiveTab('friends')
        setTimeout(() => document.getElementById('friend-search')?.focus(), 50)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <UiContext.Provider value={ui}>
      <div className="flex flex-col h-full">
        <Header />
        <main className="flex-1 overflow-hidden flex flex-col">
          {activeTab === 'orbit'    ? <OrbitTab />
           : activeTab === 'friends' ? <FriendsTab />
           : activeTab === 'levels'  ? <LevelsTab />
           : activeTab === 'timeline' ? <TimelineTab />
           : <StatsTab />}
        </main>

        {/* Logging a meetup is the thing you do most, so it gets a thumb-sized
            target on every tab. Hidden while a modal is up. */}
        {!modal && (
          <button
            onClick={() => ui.openLog()}
            className="fixed bottom-5 right-5 z-30 w-14 h-14 rounded-full shadow-lg shadow-black/40
                       flex items-center justify-center text-slate-950 active:scale-95 transition-transform"
            style={{ backgroundColor: 'var(--accent)' }}
            title="Log a meetup"
            aria-label="Log a meetup"
          >
            <CalendarPlus size={24} />
          </button>
        )}

        {sidebarOpen && <Sidebar />}

        {modal?.kind === 'detail' && openFriend && (
          <FriendDetail
            friend={openFriend}
            onClose={() => setModal(null)}
            onEdit={ui.openEdit}
            onLog={ui.openLog}
            onEditMeetup={ui.openEditMeetup}
          />
        )}
        {modal?.kind === 'edit' && openFriend && (
          <FriendModal friend={openFriend} onClose={() => setModal(null)} />
        )}
        {modal?.kind === 'new' && (
          <FriendModal draft={modal.draft} onClose={() => setModal(null)} />
        )}
        {modal?.kind === 'log' && (
          <LogMeetupModal friend={openFriend ?? undefined} onClose={() => setModal(null)} />
        )}
        {modal?.kind === 'meetup' && openFriend && (
          <LogMeetupModal friend={openFriend} meetupId={modal.meetupId} onClose={() => setModal(null)} />
        )}
        {modal?.kind === 'import' && (
          <ContactImportModal
            onClose={() => setModal(null)}
            onPicked={draft => setModal({ kind: 'new', draft })}
          />
        )}
      </div>
    </UiContext.Provider>
  )
}
