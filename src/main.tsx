import { createRoot } from 'react-dom/client'
import { installFonts } from './font-files'
import { startWorkspace } from './workspace'
import { Studio } from './studio'
import { Review } from './review'

installFonts()
const app = document.getElementById('app')
if (!app) throw new Error('Missing workspace')
const token = /^\/share\/([\w-]{43})\/?$/.exec(location.pathname)?.[1]
if (token) createRoot(app).render(<Review token={token}/>)
else startWorkspace(app, (mount, options) => {
  const root = createRoot(mount)
  root.render(<Studio {...options}/>)
  return () => root.unmount()
})
