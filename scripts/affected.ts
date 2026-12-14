import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

declare const Bun: { Transpiler: new (options: { loader: 'tsx' }) => { scanImports(source: string): { path: string }[] } }

const root = resolve(import.meta.dirname, '..')
const bin = (name: string) => join(root, 'node_modules', '.bin', name)
const args = process.argv.slice(2)
const dry = args.includes('--dry-run')
const all = args.includes('--all')
const baseArg = args.find(arg => arg.startsWith('--base='))?.slice(7)

const git = (...cmd: string[]) => {
  const out = spawnSync('git', cmd, { cwd: root, encoding: 'utf8' })
  if (out.status !== 0) throw new Error(`git ${cmd.join(' ')} failed: ${out.stderr}`)
  return out.stdout.split('\n').filter(Boolean)
}

const base = baseArg ?? git('merge-base', 'HEAD', 'origin/main')[0]!
const changed = [...new Set([
  ...git('diff', '--name-only', base),
  ...git('ls-files', '--others', '--exclude-standard'),
])].sort()

const everything = /^(package(-lock)?\.json|tsconfig\.json|[^/]+\.config\.ts|scripts\/affected\.ts)$/
const ignored = /(\.md|^LICENSE.*|^Dockerfile|^compose\.yaml|^\.dockerignore|^\.gitignore|^\.github\/.*)$/
const bundle = /^(src\/|examples\/|index\.html$|render\.html$)/
const code = /\.(ts|tsx)$/

const transpiler = new Bun.Transpiler({ loader: 'tsx' })
const graph = new Map<string, string[]>()
function imports(file: string): string[] {
  const known = graph.get(file)
  if (known) return known
  graph.set(file, [])
  const source = readFileSync(join(root, file), 'utf8')
  const found = transpiler.scanImports(source).flatMap(({ path }) => {
    if (!path.startsWith('.')) return []
    const target = resolve(root, dirname(file), path.replace(/\?.*$/, ''))
    const candidates = [target, target.replace(/\.js$/, '.ts'), `${target}.ts`, `${target}.tsx`]
    const hit = candidates.find(candidate => existsSync(candidate) && !candidate.includes('/node_modules/'))
    return hit ? [relative(root, hit)] : []
  })
  graph.set(file, found)
  return found
}
function reach(file: string, seen = new Set<string>()) {
  if (seen.has(file) || !code.test(file)) return seen
  seen.add(file)
  for (const next of imports(file)) reach(next, seen)
  return seen
}

type Suite = { name: string; files: string[]; run: (files: string[]) => string[] }
const tests = git('ls-files', 'server/*.test.ts', 'checks/*.spec.ts', 'tests/*.spec.ts')
const suites: Suite[] = [
  { name: 'unit', files: tests.filter(f => f.startsWith('server/')), run: files => [process.execPath, 'test', ...files] },
  { name: 'studio', files: tests.filter(f => f.startsWith('checks/')), run: files => [bin('playwright'), 'test', '-c', 'studio.config.ts', ...files] },
  { name: 'lab', files: tests.filter(f => f.startsWith('tests/')), run: files => [bin('playwright'), 'test', '--grep-invert', '@measure', ...files] },
]

const reasons = new Map<string, string>()
const full = all || changed.some(f => everything.test(f))
const relevant = changed.filter(f => !ignored.test(f))
for (const test of tests) {
  if (full) { reasons.set(test, all ? '--all' : 'config or lockfile changed'); continue }
  const deps = reach(test)
  const usesBundle = test.startsWith('checks/') || deps.has('server/render.ts')
  const hit = relevant.find(f => deps.has(f)) ??
    (usesBundle ? relevant.find(f => bundle.test(f)) : undefined) ??
    (test.startsWith('tests/') ? relevant.find(f => f.startsWith('lab/')) : undefined) ??
    relevant.find(f => !code.test(f) && !bundle.test(f) && !f.startsWith('lab/'))
  if (hit) reasons.set(test, hit)
}

const selected = suites.map(suite => ({ ...suite, files: suite.files.filter(f => reasons.has(f)) })).filter(s => s.files.length)
const typecheck = full || relevant.some(f => code.test(f))
const build = selected.some(s => s.name === 'studio') || [...reasons.keys()].some(f => reach(f).has('server/render.ts'))

console.log(`Base ${base.slice(0, 7)}, ${changed.length} changed file(s)${full ? ', running everything' : ''}`)
for (const [test, why] of reasons) console.log(`  ${test}  <-  ${why}`)
if (!typecheck && !selected.length) {
  console.log('Nothing to test.')
  process.exit(0)
}

const steps: string[][] = [
  ...(typecheck ? [[bin('tsc'), '--noEmit']] : []),
  ...(build ? [[bin('vite'), 'build', '--logLevel', 'warn']] : []),
  ...selected.map(s => s.run(s.files)),
]
for (const step of steps) {
  console.log(`\n$ ${step.map(part => relative(root, part) || part).join(' ')}`)
  if (dry) continue
  const result = spawnSync(step[0]!, step.slice(1), { cwd: root, stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}
