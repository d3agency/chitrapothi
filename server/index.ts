import { resolve } from 'node:path'
import { createApp } from './app.ts'

const host = process.env.HOST ?? '127.0.0.1'
const port = Number(process.env.PORT ?? '3000')
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')

const server = createApp({
  dataDir: resolve(process.env.DATA_DIR ?? 'data'),
  distDir: resolve('dist'),
  appOrigin: process.env.APP_ORIGIN,
  dockerLoopback: process.env.DOCKER_LOOPBACK === '1',
})

server.listen(port, host, () => process.stdout.write(`Listening on ${host}:${port}\n`))
process.once('SIGTERM', () => server.close())
process.once('SIGINT', () => server.close())
