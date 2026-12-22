export const scriptPattern = /\.(tsx|jsx|ts|js|mts|cts|mjs|cjs)$/i;

export function sourceSupport(path: string) {
  const extension = path.split('.').at(-1)?.toLowerCase();
  if (scriptPattern.test(path)) return { extension, adapter: 'typescript' as const, inventory: true, declarations: 'source-and-yaml', discovery: 'configured-static-clients', audit: 'mapped-usage', write: 'managed-comments' };
  return { extension, adapter: null, inventory: true, declarations: 'yaml-only', discovery: 'unsupported', audit: 'unsupported', write: 'never', reason: 'No source adapter for this language; use native YAML declarations.' };
}