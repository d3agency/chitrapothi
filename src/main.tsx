import { createRoot } from 'react-dom/client'
import { installFonts } from './font-files'
import { startWorkspace } from './workspace'
import { Studio } from './studio'

installFonts()
const app = document.getElementById('app')
if (!app) throw new Error('Missing workspace')
startWorkspace(app, (mount, options) => {
  const root = createRoot(mount)
  root.render(<Studio {...options}/>)
  return () => root.unmount()
})
