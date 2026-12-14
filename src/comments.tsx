import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { Check, MessageCircle, RotateCcw, Trash2, X } from 'lucide-react'
import { planeBox, type Camera } from './geometry'
import type { SetCamera } from './camera'
import type { Design } from './model'
import { identity, rememberIdentity, RequestError, useFeed, type Anchor, type Channel, type Comment, type Feed, type Thread } from './threads'

type Place = { x: number; y: number; detached: boolean }
const detachedNote = 'The layer this comment was on was removed.'

function message(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

function ago(time: number) {
  const seconds = (Date.now() - time) / 1000
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
  return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function useComments(channel: Channel, onFeed?: (feed: Feed) => void) {
  const { feed, connection, apply, setConnection } = useFeed(channel, onFeed)
  const [open, setOpen] = useState<string>()
  const [draft, setDraft] = useState<Anchor>()
  const [showResolved, setShowResolved] = useState(false)
  const [reveal, setReveal] = useState(0)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const threads = feed?.threads ?? []
  const active = threads.find(thread => thread.id === open)

  async function run(action: () => Promise<Feed>) {
    setPending(true)
    setError('')
    try {
      const next = await action()
      apply(next)
      return next
    } catch (e) {
      if (channel.guest && e instanceof RequestError && e.status === 404 && /link/.test(e.message)) setConnection('gone')
      setError(message(e))
    } finally {
      setPending(false)
    }
  }

  function close() {
    setOpen(undefined)
    setDraft(undefined)
    setError('')
  }

  return {
    feed, connection, threads, active, draft, open, showResolved, setShowResolved, reveal, error, pending, guest: channel.guest,
    openCount: threads.filter(thread => !thread.resolved).length,
    visible: threads.filter(thread => showResolved || !thread.resolved || thread.id === open),
    select(id: string, show = false) {
      setDraft(undefined)
      setOpen(id)
      setError('')
      if (show) setReveal(n => n + 1)
    },
    start(anchor: Anchor) {
      setOpen(undefined)
      setDraft(anchor)
      setError('')
    },
    close,
    async post(body: string, name: string, email: string) {
      const target = draft ? { anchor: draft } : open ? { thread: open } : undefined
      if (!target) return false
      const me = rememberIdentity({ ...identity(), name, email })
      const before = new Set(threads.map(thread => thread.id))
      const next = await run(() => channel.post({ name: me.name, ...me.email && { email: me.email }, body, ...target }))
      if (!next) return false
      const created = next.threads.find(thread => !before.has(thread.id))
      if (created) {
        setDraft(undefined)
        setOpen(created.id)
      }
      return true
    },
    async resolve(thread: Thread) {
      await run(() => channel.resolve(thread.id, !thread.resolved))
    },
    async remove(comment: Comment, thread: Thread) {
      const whole = comment.id === thread.id
      if (whole && thread.replies.length && !confirm('Delete this thread and its replies?')) return
      const next = await run(() => channel.remove(comment.id))
      if (next && whole) close()
    },
  }
}

export type Comments = ReturnType<typeof useComments>

function contains(layers: Design['layers'], ids: Set<string>, found = new Set<string>()) {
  for (const layer of layers) {
    if (ids.has(layer.id)) found.add(layer.id)
    if (layer.kind === 'frame') contains(layer.children, ids, found)
  }
  return found
}

function usePlaces(anchors: [string, Anchor][], plane: RefObject<HTMLDivElement | null>, zoom: number, design: Design) {
  const [places, setPlaces] = useState(new Map<string, Place>())
  const key = JSON.stringify(anchors)
  const scale = useRef(zoom)
  scale.current = zoom
  useLayoutEffect(() => {
    const root = plane.current
    if (!root) return
    let live = true
    const ids = new Set(anchors.flatMap(([, anchor]) => anchor.layer ? [anchor.layer] : []))
    const nodes = new Map<string, HTMLElement>()
    if (ids.size) root.querySelectorAll<HTMLElement>('[data-id]').forEach(el => { if (ids.has(el.dataset.id ?? '')) nodes.set(el.dataset.id ?? '', el) })
    const existing = nodes.size === ids.size ? ids : contains(design.layers, ids)
    const measure = () => {
      if (!live) return
      const next = new Map<string, Place>()
      for (const [id, anchor] of anchors) {
        const box = anchor.layer && nodes.has(anchor.layer) ? planeBox(anchor.layer, root, scale.current) : undefined
        next.set(id, box
          ? { x: box.x + anchor.fx * box.w, y: box.y + anchor.fy * box.h, detached: false }
          : { x: anchor.x, y: anchor.y, detached: anchor.layer !== null && !existing.has(anchor.layer) })
      }
      setPlaces(prev => JSON.stringify([...prev]) === JSON.stringify([...next]) ? prev : next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    for (const el of root.children) observer.observe(el)
    for (const el of nodes.values()) if (el.parentElement !== root) observer.observe(el)
    void document.fonts.ready.then(measure)
    return () => {
      live = false
      observer.disconnect()
    }
  }, [key, plane, design])
  return places
}

type Overlay = { comments: Comments; plane: RefObject<HTMLDivElement | null>; camera: Camera; setCamera: SetCamera; design: Design }

export function CommentOverlay({ comments, plane, camera, setCamera, design }: Overlay) {
  const { zoom } = camera
  const anchors: [string, Anchor][] = comments.visible.map(thread => [thread.id, thread.anchor])
  if (comments.draft) anchors.push(['draft', comments.draft])
  const places = usePlaces(anchors, plane, zoom, design)
  const screen = (place: Place) => ({ left: camera.x + place.x * zoom, top: camera.y + place.y * zoom })
  const local = (place: Place) => ({ translate: `${place.x * zoom}px ${place.y * zoom}px` })
  const current = comments.draft ? places.get('draft') : comments.open ? places.get(comments.open) : undefined
  const cameraRef = useRef(camera)
  cameraRef.current = camera

  useEffect(() => {
    const place = comments.open && places.get(comments.open)
    const area = plane.current?.parentElement
    if (!comments.reveal || !place || !area) return
    const { zoom } = cameraRef.current
    setCamera({ zoom, x: Math.round(area.clientWidth / 2 - 150 - place.x * zoom), y: Math.round(area.clientHeight / 2 - place.y * zoom) })
  }, [comments.reveal])

  return <>
    <div className="overlay" style={{ transform: `translate(${camera.x}px,${camera.y}px)` }}>
    {comments.visible.map(thread => {
      const place = places.get(thread.id)
      if (!place) return null
      const classes = ['pin', thread.role, thread.resolved && 'resolved', place.detached && 'detached', comments.open === thread.id && 'open']
      return <button key={thread.id} className={classes.filter(Boolean).join(' ')} style={local(place)} data-thread={thread.id}
        aria-label={`Comment by ${thread.name}`} aria-pressed={comments.open === thread.id}
        title={place.detached ? detachedNote : `${thread.name}: ${thread.body.split('\n')[0]}`}
        onPointerDown={event => event.stopPropagation()}
        onClick={() => comments.open === thread.id ? comments.close() : comments.select(thread.id)}>
        <span>{thread.name.slice(0, 1).toUpperCase()}</span>
      </button>
    })}
    {comments.draft && current && <span className="pin draft" style={local(current)} aria-hidden="true"><span>+</span></span>}
    </div>
    {current && (comments.draft || comments.active) &&
      <ThreadCard comments={comments} at={screen(current)} detached={current.detached} plane={plane}/>}
  </>
}

function CommentView({ comment, thread, comments }: { comment: Comment; thread: Thread; comments: Comments }) {
  const first = comment.id === thread.id
  const removable = comment.mine && (!comments.guest || !first || thread.replies.length === 0)
  return <div className="comment">
    <div className="comment-head">
      <strong>{comment.name}</strong>
      {comment.role === 'owner' && <span className="badge">Owner</span>}
      <time dateTime={new Date(comment.created).toISOString()} title={new Date(comment.created).toLocaleString()}>{ago(comment.created)}</time>
      {removable && <button className="quiet" title={first ? 'Delete thread' : 'Delete comment'} aria-label={first ? 'Delete thread' : 'Delete comment'}
        disabled={comments.pending} onClick={() => void comments.remove(comment, thread)}><Trash2/></button>}
    </div>
    <p>{comment.body}</p>
    {comment.email && <small>{comment.email}</small>}
  </div>
}

function ThreadCard({ comments, at, detached, plane }: { comments: Comments; at: { left: number; top: number }; detached: boolean; plane: RefObject<HTMLDivElement | null> }) {
  const card = useRef<HTMLFormElement>(null)
  const me = identity()
  const askName = !me.name
  const [name, setName] = useState(me.name)
  const [email, setEmail] = useState(me.email)
  const [body, setBody] = useState('')
  const [height, setHeight] = useState(0)
  const thread = comments.draft ? undefined : comments.active
  const area = plane.current?.parentElement
  const width = 300
  const right = at.left + 22 + width + 8 > (area?.clientWidth ?? Infinity)
  const left = Math.max(8, right ? at.left - width - 14 : at.left + 22)
  const top = Math.max(8, Math.min(at.top - 34, (area?.clientHeight ?? Infinity) - height - 8))

  useLayoutEffect(() => {
    const next = card.current?.offsetHeight ?? 0
    if (next !== height) setHeight(next)
  })
  useEffect(() => {
    const el = card.current
    if (!el) return
    const stop = (event: WheelEvent) => event.stopPropagation()
    el.addEventListener('wheel', stop)
    return () => el.removeEventListener('wheel', stop)
  }, [])
  useEffect(() => { setBody('') }, [comments.open, comments.draft])

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (comments.pending || !body.trim() || !name.trim()) return
    if (await comments.post(body, name.trim(), email.trim())) setBody('')
  }

  return <form ref={card} className="thread-card" style={{ transform: `translate(${left}px,${top}px)`, width }} role="dialog"
    aria-label={thread ? `Thread by ${thread.name}` : 'New comment'}
    onPointerDown={event => event.stopPropagation()} onSubmit={submit}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        comments.close()
      } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        void submit()
      }
    }}>
    <div className="thread-head">
      <span>{thread ? thread.resolved ? 'Resolved' : 'Comment' : 'New comment'}</span>
      {thread && <button type="button" title={thread.resolved ? 'Reopen' : 'Resolve'} aria-label={thread.resolved ? 'Reopen' : 'Resolve'}
        disabled={comments.pending} onClick={() => void comments.resolve(thread)}>{thread.resolved ? <RotateCcw/> : <Check/>}</button>}
      <button type="button" title="Close" aria-label="Close" onClick={comments.close}><X/></button>
    </div>
    {detached && thread && <p className="thread-note">{detachedNote}</p>}
    {thread?.link && <p className="thread-note">Through the link “{thread.link}”</p>}
    {thread && <div className="thread-comments">
      {[thread, ...thread.replies].map(comment => <CommentView key={comment.id} comment={comment} thread={thread} comments={comments}/>)}
    </div>}
    <div className="thread-reply">
      {askName && <input aria-label="Your name" placeholder="Your name" maxLength={40} required value={name} onChange={e => setName(e.target.value)}/>}
      {askName && comments.guest && <input aria-label="Email (optional)" placeholder="Email (optional)" type="email" maxLength={254} value={email} onChange={e => setEmail(e.target.value)}/>}
      <textarea aria-label={thread ? 'Reply' : 'Comment'} placeholder={thread ? 'Reply' : 'Add a comment'} maxLength={2000} rows={2}
        autoFocus={!askName} value={body} onChange={e => setBody(e.target.value)}/>
      {comments.error && <div className="thread-error" role="alert">{comments.error}</div>}
      <button type="submit" className="post" disabled={comments.pending || !body.trim() || !name.trim()}>Post</button>
    </div>
  </form>
}

export function CommentsPanel({ comments, className = '' }: { comments: Comments; className?: string }) {
  const rows = comments.threads.filter(thread => comments.showResolved || !thread.resolved)
  return <aside className={`comments-panel ${className}`} aria-label="Comments">
    <div className="panel-heading">
      <span>Comments{comments.openCount ? ` (${comments.openCount})` : ''}</span>
      <label className="switch"><input type="checkbox" checked={comments.showResolved}
        onChange={e => comments.setShowResolved(e.target.checked)}/>Show resolved</label>
    </div>
    {comments.connection === 'reconnecting' && <p className="panel-note" role="status">Reconnecting…</p>}
    <div className="thread-list">
      {rows.length === 0 && <p className="panel-note"><MessageCircle/>{comments.threads.length
        ? 'No open comments.' : comments.guest ? 'Click anywhere on the design to leave a comment.' : 'No comments yet. Share this file, or click the canvas to add one.'}</p>}
      {rows.map(thread => <button key={thread.id} className={`thread-row${thread.resolved ? ' resolved' : ''}`}
        aria-pressed={comments.open === thread.id} onClick={() => comments.select(thread.id, true)}>
        <span className="thread-row-head"><strong>{thread.name}</strong>{thread.role === 'owner' && <span className="badge">Owner</span>}
          <time>{ago(thread.created)}</time>{thread.resolved && <Check/>}</span>
        <span className="thread-row-body">{thread.body.split('\n')[0]}</span>
        {thread.replies.length > 0 && <small>{thread.replies.length} {thread.replies.length === 1 ? 'reply' : 'replies'}</small>}
      </button>)}
    </div>
  </aside>
}
