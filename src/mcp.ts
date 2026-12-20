import { querySnapshot, queryTools } from './queries.ts';
import type { Snapshot } from './snapshot.ts';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const maxMessageBytes = 8192;
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));

export async function serveMcp(snapshot: Snapshot, input: AsyncIterable<Buffer | string>, write: (text: string) => void) {
  let initialized = false;
  const send = (id: unknown, payload: object) => write(`${JSON.stringify({ jsonrpc: '2.0', id, ...payload })}\n`);
  const error = (id: unknown, code: number, message: string) => send(id, { error: { code, message } });
  const request = (line: string) => {
    let message: unknown;
    try { message = JSON.parse(line); } catch { error(null, -32700, 'Parse error'); return; }
    if (!record(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string' ||
      ('id' in message && typeof message.id !== 'string' && !Number.isInteger(message.id))) {
      error(null, -32600, 'Invalid request');
      return;
    }
    const { id, method, params } = message;
    if (id === undefined) return;
    if (method === 'ping') { send(id, { result: {} }); return; }
    if (method === 'initialize') {
      if (initialized || !record(params) || typeof params.protocolVersion !== 'string' || !record(params.capabilities) || !record(params.clientInfo)) {
        error(id, -32602, 'Invalid initialization');
        return;
      }
      initialized = true;
      send(id, { result: {
        protocolVersion: versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0],
        capabilities: { tools: {} }, serverInfo: { name: 'architecture-catalog', version: '0.1.0' },
      } });
      return;
    }
    if (!initialized) { error(id, -32002, 'Server not initialized'); return; }
    if (method === 'tools/list') {
      send(id, { result: { tools: Object.entries(queryTools).map(([name, tool]) => ({ name, ...tool, annotations: { readOnlyHint: true } })) } });
    } else if (method === 'tools/call') {
      if (!record(params) || typeof params.name !== 'string') { error(id, -32602, 'Invalid tool request'); return; }
      try {
        const result = querySnapshot(snapshot, params.name, params.arguments === undefined ? {} : params.arguments);
        send(id, { result: { content: [{ type: 'text', text: JSON.stringify(result) }] } });
      } catch (failure) {
        send(id, { result: { isError: true, content: [{ type: 'text', text: failure instanceof Error ? failure.message : 'Tool call failed' }] } });
      }
    } else error(id, -32601, 'Method not found');
  };

  let fragments: Buffer[] = [];
  let length = 0;
  let overflow = false;
  for await (const chunk of input) {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    for (let offset = 0; offset < bytes.length;) {
      const newline = bytes.indexOf(10, offset);
      const end = newline === -1 ? bytes.length : newline;
      if (!overflow) {
        length += end - offset;
        if (length > maxMessageBytes) { overflow = true; fragments = []; }
        else if (end > offset) fragments.push(bytes.subarray(offset, end));
      }
      if (newline === -1) break;
      if (overflow) error(null, -32600, 'Message exceeds 8192 bytes');
      else if (length) request(Buffer.concat(fragments, length).toString('utf8'));
      fragments = [];
      length = 0;
      overflow = false;
      offset = end + 1;
    }
  }
}