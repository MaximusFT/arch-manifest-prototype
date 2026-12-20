export async function registerTools(context, tools, query, showView) {
  if (!tools || typeof context?.registerTool !== 'function') return false;
  const controller = new AbortController();
  const options = { signal: controller.signal };
  try {
    for (const [name, tool] of Object.entries(tools)) {
      await context.registerTool({ name, ...tool, annotations: { readOnlyHint: true }, execute: args => query(name, args) }, options);
    }
    await context.registerTool({
      name: 'show_view',
      description: 'Open an existing component or select a declared edge in the local viewer. Changes only the visible view.',
      inputSchema: { type: 'object', properties: { scope: { type: 'string' }, edgeId: { type: 'string' } }, additionalProperties: false },
      annotations: { readOnlyHint: false },
      execute: showView,
    }, options);
    return true;
  } catch {
    controller.abort();
    return false;
  }
}