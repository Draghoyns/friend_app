import { useMemo, useState } from 'react'
import { History, MapPin, Pencil, Users } from 'lucide-react'
import { useStore } from '@/store/useStore'
import { useUi } from '@/lib/ui'
import { humanAgo, parseLocalDate } from '@/lib/dates'
import { INITIATOR_LABEL, kindsOf, meetupEntries } from '@/lib/scoring'
import Avatar from './Avatar'
import TagChip from './TagChip'

/** "September 2026" heading for a YYYY-MM-DD date. */
const monthLabel = (date: string) =>
  parseLocalDate(date).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })

export default function TimelineTab() {
  const { friends, kinds } = useStore()
  const ui = useUi()
  const [kindFilter, setKindFilter] = useState<string[]>([])

  const all = useMemo(() => meetupEntries(friends), [friends])
  // Several kinds selected = meetups carrying all of them, matching how the
  // Friends tab treats circles.
  const entries = useMemo(
    () => (kindFilter.length
      ? all.filter(e => kindFilter.every(k => e.meetup.kindIds?.includes(k)))
      : all),
    [all, kindFilter],
  )

  if (!all.length) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-2 px-6 text-center">
        <History size={32} className="text-slate-600" />
        <p className="text-sm text-slate-400">No meetups logged yet. Every one you log shows up here.</p>
        <button onClick={() => ui.openLog()} className="btn-primary mt-1">Log one now</button>
      </div>
    )
  }

  let lastMonth = ''
  const usedKinds = kinds.filter(k => all.some(e => e.meetup.kindIds?.includes(k.id)))

  return (
    <div className="flex-1 overflow-y-auto px-4 pt-3 pb-24">
      {usedKinds.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-2">
          {usedKinds.map(k => (
            <TagChip
              key={k.id}
              tag={k}
              count={all.filter(e => e.meetup.kindIds?.includes(k.id)).length}
              active={kindFilter.includes(k.id)}
              onClick={() =>
                setKindFilter(sel => (sel.includes(k.id) ? sel.filter(i => i !== k.id) : [...sel, k.id]))
              }
            />
          ))}
          {kindFilter.length > 0 && (
            <button onClick={() => setKindFilter([])} className="text-[10px] text-slate-500 shrink-0 px-1">
              clear
            </button>
          )}
        </div>
      )}

      {!entries.length && (
        <p className="text-sm text-slate-500 text-center py-10">No meetup matches this kind.</p>
      )}

      {entries.map(({ meetup, friends: present }) => {
        const month = monthLabel(meetup.date)
        const heading = month !== lastMonth ? month : null
        lastMonth = month
        const group = present.length > 1

        return (
          <div key={meetup.groupId ?? `${present[0]!.id}-${meetup.id}`}>
            {heading && (
              <h3 className="text-[11px] uppercase tracking-wider text-slate-500 mt-4 mb-2 first:mt-0">
                {heading}
              </h3>
            )}
            <div className="card p-3 mb-2">
              <div className="flex items-start gap-3">
                <div className="flex -space-x-2 shrink-0">
                  {present.slice(0, 3).map(f => (
                    <button key={f.id} onClick={() => ui.openFriend(f)} title={f.name}>
                      <Avatar name={f.name} size={34} ring="#0f172a" />
                    </button>
                  ))}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <span className="font-medium truncate">
                      {present.map(f => f.name).join(', ')}
                    </span>
                    <span className="text-[11px] text-slate-500 shrink-0">{humanAgo(meetup.date)}</span>
                    <button
                      onClick={() => ui.openEditMeetup(present[0]!, meetup.id)}
                      className="ml-auto p-1 -m-1 text-slate-500 hover:text-slate-200 transition-colors shrink-0"
                      title="Edit this meetup"
                      aria-label="Edit this meetup"
                    >
                      <Pencil size={13} />
                    </button>
                  </div>
                  <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5 flex-wrap">
                    <span>{meetup.date}</span>
                    {meetup.place && (
                      <span className="flex items-center gap-0.5 truncate"><MapPin size={10} /> {meetup.place}</span>
                    )}
                    {group && (
                      <span className="flex items-center gap-0.5"><Users size={10} /> {present.length} people</span>
                    )}
                    {meetup.initiator && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-700 text-slate-300">
                        {INITIATOR_LABEL[meetup.initiator]}
                      </span>
                    )}
                    {kindsOf(meetup, kinds).map(k => <TagChip key={k.id} tag={k} />)}
                  </div>
                  {meetup.note && (
                    <p className="text-xs text-slate-400 mt-1 whitespace-pre-wrap">{meetup.note}</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
