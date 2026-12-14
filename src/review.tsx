import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { Hand, Maximize, MessageCircle, MessagesSquare, Minus, Plus } from 'lucide-react'
import { useCamera } from './camera'
import { AssetBase } from './layers'
import { Session } from './session'
import { Stage, type Tool } from './stage'
import { CommentOverlay, CommentsPanel, useComments } from './comments'
import { guestChannel, identity, RequestError, sharedDesign } from './threads'
import type { Design } from './model'
import './studio.css'

type Shared = { name: string; revision: number; document: Design; commenting: boolean }

function Mark() {
  return <svg className="review-mark" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
    <path d="M1 10 23 2l-7.2 16-5.4-5.2L19 5.7 8.1 11.8ZM2 14l5.6 1.2 7 6.7L9 20Z"/>
  </svg>
}

export function Unavailable() {
  return <div className="review-screen" role="alert">
    <Mark/>
    <h1>This link is no longer available.</h1>
    <p>Ask the person who sent it for a new one.</p>
  </div>
}

export function Review({ token }: { token: string }) {
  const [shared, setShared] = useState<Shared>()
  const [problem, setProblem] = useState<'gone' | string>()
  useEffect(() => {
    sharedDesign(token).then(setShared, (e: unknown) => {
      setProblem(e instanceof RequestError && e.status === 404 ? 'gone' : e instanceof Error ? e.message : 'Something went wrong.')
    })
  }, [token])
  if (problem === 'gone') return <Unavailable/>
  if (problem) return <div className="review-screen" role="alert"><Mark/><p>{problem}</p>
    <button onClick={() => location.reload()}>Try again</button></div>
  if (!shared) return <div className="review-screen"><p>Loading…</p></div>
  return <Guest token={token} shared={shared}/>
}

function Guest({ token, shared }: { token: string; shared: Shared }) {
  const [session] = useState(() => {
    const created = new Session({ document: shared.document, readOnly: true, save() {} })
    created.select()
    return created
  })
  const [, redraw] = useReducer(n => n + 1, 0)
  session.update = redraw
  const plane = useRef<HTMLDivElement>(null)
  const { camera, setCamera, zoomAt, fit } = useCamera(plane)
  const { zoom } = camera
  const [tool, setTool] = useState<Tool>(shared.commenting ? 'comment' : 'pan')
  const [commenting, setCommenting] = useState(shared.commenting)
  const [panel, setPanel] = useState(false)
  const [space, setSpace] = useState(false)
  const [name, setName] = useState(shared.name)
  const revision = useRef(shared.revision)
  const channel = useMemo(() => guestChannel(token), [token])
  const loading = useRef(false)
  const wanted = useRef(shared.revision)
  async function refresh() {
    if (loading.current) return
    loading.current = true
    try {
      while (revision.current < wanted.current) {
        const latest = await sharedDesign(token)
        revision.current = latest.revision
        session.receive([latest.document])
      }
    } catch (e) {
      if (!(e instanceof RequestError && e.status === 404)) setTimeout(() => void refresh(), 3000)
    } finally {
      loading.current = false
    }
  }
  const comments = useComments(channel, next => {
    setName(next.name)
    setCommenting(next.commenting)
    if (!next.commenting) {
      setTool('pan')
      comments.close()
    }
    wanted.current = next.revision
    void refresh()
  })
  const { connection } = comments
  const fitAll = () => fit(session.current.document.layers.map(layer => layer.id))

  useLayoutEffect(() => { fitAll() }, [])
  useEffect(() => {
    function keys(event: KeyboardEvent) {
      const target = event.target
      if (target instanceof HTMLElement && target.matches('input,textarea,select')) return
      const key = event.key.toLowerCase()
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (key === ' ') setSpace(true)
      else if (key === 'h') setTool('pan')
      else if (key === 'c' && commenting) setTool('comment')
      else if (key === 'escape') comments.close()
      else if (key === '=' || key === '+') zoomAt(zoom * 1.25)
      else if (key === '-') zoomAt(zoom / 1.25)
      else if (event.shiftKey && (key === '1' || key === '!')) fitAll()
      else return
      event.preventDefault()
    }
    const release = () => setSpace(false)
    const keyup = (event: KeyboardEvent) => { if (event.key === ' ') release() }
    window.addEventListener('keydown', keys)
    window.addEventListener('keyup', keyup)
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('keydown', keys)
      window.removeEventListener('keyup', keyup)
      window.removeEventListener('blur', release)
    }
  })

  if (connection === 'gone') return <Unavailable/>
  return <div className={`studio review${commenting ? ' with-comments' : ''}`}>
    <header>
      <div className="studio-file">
        <Mark/>
        <strong>{name}</strong>
        {connection === 'reconnecting' && <span className="review-status" role="status">Reconnecting…</span>}
      </div>
      <div className="toolbar">
        <button title="Move (H)" aria-label="Move" aria-pressed={tool === 'pan'} onClick={() => {
          setTool('pan')
          comments.close()
        }}><Hand/></button>
        {commenting && <button title="Comment (C)" aria-label="Comment" aria-pressed={tool === 'comment'} onClick={() => setTool('comment')}><MessageCircle/></button>}
      </div>
      <div className="end">
        {commenting && identity().name && <span className="review-name">{identity().name}</span>}
        {commenting && <button className="review-panel-toggle" aria-label="Show comments" aria-pressed={panel} onClick={() => setPanel(!panel)}>
          <MessagesSquare/>{comments.openCount || ''}</button>}
      </div>
    </header>
    <main>
      <div className="viewport">
        <AssetBase.Provider value={`/api/share/${token}/assets/`}>
          <Stage session={session} plane={plane} camera={camera} setCamera={setCamera} tool={tool} setTool={setTool}
            space={space} zoomAt={zoomAt} upload={() => {}} menu={() => {}} onComment={comments.start}>
            {commenting && <CommentOverlay comments={comments} plane={plane} camera={camera} setCamera={setCamera}
              design={session.current.document}/>}
          </Stage>
        </AssetBase.Provider>
        <div className="zoom-bar">
          <button title="Zoom out" onClick={() => zoomAt(zoom / 1.25)}><Minus/></button>
          <button title="Actual size" onClick={() => zoomAt(1)}>{Math.round(zoom * 100)}%</button>
          <button title="Zoom in" onClick={() => zoomAt(zoom * 1.25)}><Plus/></button>
          <button title="Fit all (Shift+1)" onClick={fitAll}><Maximize/></button>
        </div>
      </div>
      {commenting && <CommentsPanel comments={comments} className={panel ? 'shown' : ''}/>}
    </main>
  </div>
}
