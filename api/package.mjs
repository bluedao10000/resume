import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import {
  loadConfiguration,
  runtimeSecretKeys,
  workerConfiguration,
} from '../scripts/configure.mjs'

const config = loadConfiguration()
if (config.APP_MARKET !== 'cn') throw new Error('Expected CN configuration')
const target = 'dist/api-release'
rmSync(target, { recursive: true, force: true })
mkdirSync(target, { mode: 0o700 })
const bindings = { ...workerConfiguration(config).vars }
for (const key of runtimeSecretKeys(config)) bindings[key] = config[key]
writeFileSync(target + '/config.json', JSON.stringify(bindings), {
  mode: 0o600,
})
cpSync('dist/client', target + '/site/dist/client', { recursive: true })
cpSync('dist/server', target + '/site/dist/server', {
  recursive: true,
  filter: (path) => !/(?:^|[/\\])\.|\.map$|wrangler\.json$/.test(path),
})
for (const name of ['bindings', 'server', 'storage'])
  cpSync('api/' + name + '.mjs', target + '/site/api/' + name + '.mjs')
writeFileSync(target + '/site/package.json', '{"type":"module"}')
