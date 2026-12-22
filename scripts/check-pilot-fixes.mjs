import { execFileSync } from 'node:child_process';

const { PILOT_NODE_URL, PILOT_STATIC_URL, COMMERCE_CATALOG } = process.env;
for (const [name, value] of Object.entries({ PILOT_NODE_URL, PILOT_STATIC_URL })) {
  if (!value || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(value).hostname)) throw new Error(`${name} must point to a synthetic loopback viewer`);
}
if (!COMMERCE_CATALOG) throw new Error('COMMERCE_CATALOG must point to the synthetic Commerce combined YAML');
execFileSync(process.execPath, ['--test', 'tests/manifest-maintenance.test.mjs', 'tests/manifest-annotations.test.mjs', 'tests/manifest-baseline.test.mjs', 'tests/manifest-recovery.test.mjs', 'tests/manifest-rollout-boundaries.test.mjs'], { stdio: 'inherit' });
execFileSync(process.execPath, ['scripts/check-explorer-browser.mjs', PILOT_NODE_URL, PILOT_STATIC_URL], {
  env: { ...process.env, EXPLORER_RESEARCH: '1', EXPLORER_FIXTURES_URL: PILOT_STATIC_URL }, stdio: 'inherit',
});