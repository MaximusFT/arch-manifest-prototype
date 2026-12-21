import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  root: { type: 'string' }, config: { type: 'string' }, bindings: { type: 'string' },
  base: { type: 'string' }, head: { type: 'string' }, strict: { type: 'boolean' }, cli: { type: 'string' },
} });
const { root, base, head, config, bindings } = values;
if (!root || !base || !head) throw new Error('CI check requires --root, --base and --head');
const command = values.cli ?? fileURLToPath(new URL('../../dist/bin.js', import.meta.url));
const run = args => spawnSync(process.execPath, [command, ...args], { stdio: 'inherit', timeout: 120000 });
const context = ['--root', root, ...(config ? ['--config', config] : [])];
const status = spawnSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8', timeout: 20000 });
if (status.status !== 0 || status.stdout.trim() !== head) throw new Error('CI checkout HEAD differs from the selected head');
const generated = run(['check', ...context]);
const audited = run(['audit', ...context, '--base', base, '--head', head, '--json', ...(bindings ? ['--bindings', bindings] : []), ...(values.strict ? ['--strict'] : [])]);
process.exitCode = Math.max(generated.status ?? 2, audited.status ?? 2);