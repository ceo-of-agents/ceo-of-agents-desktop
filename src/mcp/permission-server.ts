// MCP stdio server that Claude Code launches for --permission-prompt-tool.
// It speaks newline-delimited JSON-RPC 2.0 on stdin/stdout and forwards each tool call to the app over a unix socket.
// stdout carries JSON-RPC only; logs go to stderr. With `COA_PLAN_TOOL=1` it also has `propose_scheduled_task`, which hands a
// scheduled task to the app to show and creates nothing.
import net from 'node:net';
import { PLAN_TOOL } from '../shared/remote-trigger-name';

type Obj = Record<string, unknown>;
export type Forward = (args: { tool_name: string; input: unknown; tool_use_id?: string }) => Promise<object>;
/** Hands the arguments of `propose_scheduled_task` to the app, which answers `{ ok, message }`. */
export type Propose = (plan: Obj) => Promise<object>;

const TOOL = {
  name: 'permission_prompt',
  description: 'Ask the user in the app whether Claude may use a tool.',
  inputSchema: {
    type: 'object',
    properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } },
    required: ['tool_name', 'input'],
  },
};

const PLAN_NAME = PLAN_TOOL.slice('mcp__coa__'.length);

const PLAN = {
  name: PLAN_NAME,
  description:
    'Show the user a card with exactly what would be created as a scheduled task on Claude (one that runs later, or again and again). This creates nothing: nothing is created until the user presses the button on that card. Never say the task was created. One call per task.',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'A short title for the task.' },
      instructions: {
        type: 'string',
        description: 'What the task is asked to do, complete in itself: it runs without this conversation, with no web, files or commands, and only the connectors named in `connectors`.',
      },
      schedule: {
        type: 'object',
        description:
          "When it runs, in the user's local time. One of: " +
          '{"kind":"daily","at":"09:00"}; ' +
          '{"kind":"weekdays","at":"09:00"} (Monday to Friday); ' +
          '{"kind":"weekly","day":1,"at":"09:00"} (day 0 is Sunday, 6 is Saturday); ' +
          '{"kind":"monthly","day":1,"at":"09:00"} (day 1 to 28); ' +
          '{"kind":"hours","every":2,"from":9,"to":17,"days":"weekdays"} (every 1, 2, 3, 4 or 6 hours; from and to are whole hours, 0 to 23; days is "daily" or "weekdays"); ' +
          '{"kind":"once","date":"2027-03-09","at":"09:00"}. ' +
          '"at" is HH:MM on a 24-hour clock, any minute. The first run must be a few minutes ahead at least.',
        properties: {
          kind: { type: 'string', enum: ['daily', 'weekdays', 'weekly', 'monthly', 'hours', 'once'] },
          at: { type: 'string' },
          day: { type: 'integer' },
          date: { type: 'string' },
          every: { type: 'integer', enum: [1, 2, 3, 4, 6] },
          from: { type: 'integer' },
          to: { type: 'integer' },
          days: { type: 'string', enum: ['daily', 'weekdays'] },
        },
        required: ['kind'],
      },
      in_charge: { type: 'string', description: 'Who is in charge: "cos" (the chief of staff, the default) or a department id.' },
      reads: { type: 'string', description: 'What it reads that other people may write, such as a channel, a page or a board. Leave it out when you do not know.' },
      updates: { type: 'string', description: 'What it changes or writes to. Leave it out when you do not know.' },
      connectors: {
        type: 'array',
        items: { type: 'string' },
        description: 'The names of the connectors of the Claude account it needs, exactly as they are named. It can use no other. The card may ask for a trial before the task can be created.',
      },
    },
    required: ['name', 'instructions', 'schedule'],
  },
};

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Pure message handler: returns the JSON-RPC response, or null when none is due. */
export async function handleMessage(msg: unknown, forward: Forward, propose?: Propose): Promise<object | null> {
  if (!isObj(msg)) return null;
  const id = msg.id;
  const hasId = typeof id === 'number' || typeof id === 'string';
  const method = typeof msg.method === 'string' ? msg.method : '';
  if (!hasId) return null; // notifications and stray responses
  const ok = (result: object) => ({ jsonrpc: '2.0', id, result });
  const err = (code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
  const params = isObj(msg.params) ? msg.params : {};
  switch (method) {
    case 'initialize':
      return ok({
        protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'coa', version: '0.1.0' },
      });
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: propose ? [TOOL, PLAN] : [TOOL] });
    case 'tools/call': {
      const args = isObj(params.arguments) ? params.arguments : {};
      if (params.name === PLAN_NAME) {
        if (!propose) return err(-32602, `Unknown tool: ${PLAN_NAME}`);
        let answer: Obj = {};
        try {
          answer = (await propose(args)) as Obj;
        } catch {
          // said below, without what was sent
        }
        const text = typeof answer.message === 'string' ? answer.message : 'Could not reach the app. Nothing was created.';
        return ok({ content: [{ type: 'text', text }], ...(answer.ok === true ? {} : { isError: true }) });
      }
      let decision: object;
      try {
        decision = await forward({
          tool_name: typeof args.tool_name === 'string' ? args.tool_name : 'unknown',
          input: args.input ?? {},
          tool_use_id: typeof args.tool_use_id === 'string' ? args.tool_use_id : undefined,
        });
      } catch (e) {
        decision = { behavior: 'deny', message: `Could not reach the app to ask for permission: ${e instanceof Error ? e.message : String(e)}` };
      }
      return ok({ content: [{ type: 'text', text: JSON.stringify(decision) }] });
    }
    default:
      return err(-32601, `Method not found: ${method}`);
  }
}

/** Sends one request line to the app's socket and waits for one reply line. */
export function forwardToSocket(socketPath: string, token: string): (args: object) => Promise<object> {
  return (args) =>
    new Promise<object>((resolve, reject) => {
      const sock = net.createConnection(socketPath);
      let buf = '';
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        sock.destroy();
        fn();
      };
      sock.setEncoding('utf8');
      sock.on('connect', () => sock.write(JSON.stringify({ token, ...args }) + '\n'));
      sock.on('data', (c: string) => {
        buf += c;
        const i = buf.indexOf('\n');
        if (i < 0) return;
        try {
          const v: unknown = JSON.parse(buf.slice(0, i));
          finish(() => (isObj(v) ? resolve(v) : reject(new Error('bad reply'))));
        } catch {
          finish(() => reject(new Error('bad reply')));
        }
      });
      sock.on('error', (e) => finish(() => reject(e)));
      sock.on('close', () => finish(() => reject(new Error('connection closed'))));
    });
}

function main(): void {
  const socketPath = process.env.COA_PERM_SOCKET || '';
  const token = process.env.COA_PERM_TOKEN || '';
  const forward = forwardToSocket(socketPath, token);
  const propose: Propose | undefined = process.env.COA_PLAN_TOOL === '1' ? (plan) => forward({ plan }) : undefined;
  let buf = '';
  const out = (o: object) => process.stdout.write(JSON.stringify(o) + '\n');
  const onLine = (line: string) => {
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      process.stderr.write('permission-server: ignoring non-JSON line\n');
      return;
    }
    handleMessage(msg, forward, propose).then(
      (res) => {
        if (res) out(res);
      },
      (e) => process.stderr.write(`permission-server: ${String(e)}\n`),
    );
  };
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c: string) => {
    buf += c;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (line.trim()) onLine(line);
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

if (typeof require !== 'undefined' && require.main === module) main();
