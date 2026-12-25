// The services a test made, and the wait for what they still run behind the calls the test awaited: a process left running
// keeps its working folder, which Windows then refuses to remove.
import type { ScheduledTasks } from '../../src/main/scheduled/service';

/** Every place the service holds work under way (`idle()` covers only the first). */
interface Busy {
  collecting: Promise<unknown>;
  adding: Promise<unknown>;
  queues: Map<string, Promise<unknown>>;
  trying: Map<string, { done: Promise<unknown> }>;
}

const made: ScheduledTasks[] = [];

export function remember(service: ScheduledTasks): ScheduledTasks {
  made.push(service);
  return service;
}

const underWay = (): Promise<unknown>[] =>
  made.flatMap((service) => {
    const busy = service as unknown as Busy;
    return [busy.collecting, busy.adding, ...busy.queues.values(), ...[...busy.trying.values()].map((t) => t.done)];
  });

/** Until nothing new was started by what was waited for. */
export async function allIdle(): Promise<void> {
  let waited: Promise<unknown>[] = [];
  for (let now = underWay(); now.length !== waited.length || now.some((p, i) => p !== waited[i]); now = underWay()) {
    await Promise.allSettled((waited = now));
    // What is chained on the end of one has started by the next turn.
    await new Promise((resolve) => setImmediate(resolve));
  }
  made.length = 0;
}
