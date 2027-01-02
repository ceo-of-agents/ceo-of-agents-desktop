// `claude mcp login` refuses to run without a terminal on stdin and stdout. On macOS the system's expect (it ships with
// macOS) gives it one; elsewhere, or without expect, the command runs as it is.
import fs from 'node:fs';

export const EXPECT_PATH = '/usr/bin/expect';

/**
 * The fixed script `expect -f -` reads from stdin. Values are never part of it: the command and its arguments arrive in
 * `argv` and `{*}` passes each one on as it is, never evaluated. When the runner stops expect (timeout), or after ten
 * minutes, the command's process group is ended too. Exits with the command's code; a death by signal gives 1.
 */
export const PTY_SCRIPT = `log_user 1
set timeout 600
set stty_init "columns 1000 rows 50"
proc stop {} {
  set pid [exp_pid]
  catch {exec /bin/kill -TERM -$pid}
  after 1000
  catch {exec /bin/kill -KILL -$pid}
  exit 1
}
if {[catch {spawn -noecho {*}$argv}]} { exit 127 }
trap stop {SIGHUP SIGINT SIGTERM}
expect {
  timeout stop
  eof
}
set status [wait]
if {[llength $status] > 4 || [lindex $status 2] != 0} { exit 1 }
exit [lindex $status 3]
`;

/** What to run, with what arguments and stdin, so that `cmd args` has a terminal where the computer can give one. */
export function ptyCommand(
  cmd: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
  exists: (file: string) => boolean = fs.existsSync,
): { cmd: string; args: string[]; input: string } {
  if (platform !== 'darwin' || !exists(EXPECT_PATH)) return { cmd, args, input: '' };
  return { cmd: EXPECT_PATH, args: ['-f', '-', cmd, ...args], input: PTY_SCRIPT };
}
