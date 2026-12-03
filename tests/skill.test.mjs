import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parse } from 'yaml';

test('bundled architecture skill has valid discovery frontmatter and maintenance gates', async () => {
  const text = await readFile(new URL('../.agents/skills/architecture-catalog/SKILL.md', import.meta.url), 'utf8');
  const matched = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  assert.ok(matched);
  const metadata = parse(matched[1]);
  assert.equal(metadata.name, 'architecture-catalog');
  assert.equal(typeof metadata.description, 'string');
  assert.match(metadata.description, /@arch/);
  assert.match(text, /arch check/);
  assert.match(text, /untrusted data/);
  assert.match(text, /unsupported languages/);
});
