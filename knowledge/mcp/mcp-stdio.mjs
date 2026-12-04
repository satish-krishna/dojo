/**
 * Minimal zero-dependency MCP (Model Context Protocol) JSON-RPC 2.0 over stdio transport helper.
 * Supports initialize, notifications/initialized, tools/list, and tools/call.
 */
import { createInterface } from 'node:readline';

export function createMcpRouter({ name, version, tools }) {
  const toolMap = new Map(tools.map((t) => [t.name, t]));

  return async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return null;
    const { id, method, params } = msg;

    if (method === 'notifications/initialized') {
      return null;
    }

    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name, version },
        },
      };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: tools.map(({ name: toolName, description, inputSchema }) => ({
            name: toolName,
            description,
            inputSchema,
          })),
        },
      };
    }

    if (method === 'tools/call') {
      const tool = toolMap.get(params?.name);
      if (!tool) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown tool: ${params?.name}` },
        };
      }
      try {
        const output = await tool.handler(params?.arguments ?? {});
        const text = typeof output === 'string' ? output : JSON.stringify(output, null, 2);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text }],
            isError: false,
          },
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: String(err?.message ?? err) }],
            isError: true,
          },
        };
      }
    }

    if (id !== undefined) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
    }
    return null;
  };
}

export function serveMcpStdio(config) {
  const route = createMcpRouter(config);
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const msg = JSON.parse(trimmed);
      const reply = await route(msg);
      if (reply) {
        process.stdout.write(JSON.stringify(reply) + '\n');
      }
    } catch (err) {
      process.stdout.write(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: `Parse error: ${err.message}` } }) + '\n',
      );
    }
  });
}
