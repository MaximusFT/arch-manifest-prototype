import { execFileSync } from 'node:child_process';

const { PILOT_NODE_URL, PILOT_STATIC_URL, PILOT_STATIC_NESTED_URL, COMMERCE_CATALOG } = process.env;
const safety = process.argv.includes('--safety');
for (const [name, value] of Object.entries({ PILOT_NODE_URL, PILOT_STATIC_URL, ...(safety ? { PILOT_STATIC_NESTED_URL } : {}) })) {
  if (!value || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(value).hostname)) throw new Error(`${name} must point to a synthetic loopback viewer`);
}
if (!COMMERCE_CATALOG) throw new Error('COMMERCE_CATALOG must point to the synthetic Commerce combined YAML');
if (safety && new URL(PILOT_STATIC_URL).pathname === new URL(PILOT_STATIC_NESTED_URL).pathname) throw new Error('Safety verification needs two distinct static site paths');
execFileSync(process.execPath, ['--test', 'tests/manifest-maintenance.test.mjs', 'tests/manifest-annotations.test.mjs', 'tests/manifest-baseline.test.mjs', 'tests/manifest-recovery.test.mjs', 'tests/manifest-rollout-boundaries.test.mjs'], { stdio: 'inherit' });
execFileSync(process.execPath, ['scripts/check-explorer-browser.mjs', '--node', PILOT_NODE_URL, '--static', PILOT_STATIC_URL, ...(safety ? ['--static', PILOT_STATIC_NESTED_URL] : [])], {
  env: { ...process.env, EXPLORER_RESEARCH: '1', EXPLORER_FIXTURES_URL: PILOT_STATIC_URL }, stdio: 'inherit',
});