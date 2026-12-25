// For the Electron main processes of the scripts: a script never opens a dialog on the screen. Without this, an error
// nobody catches (such as EPIPE when the reader of the output has gone) makes Electron show "A JavaScript error
// occurred in the main process". Call it before anything can write or throw.
function guardMainProcess({ app, dialog, proc = process }) {
  // The output is closed: go on without it.
  proc.stdout.on('error', () => {});
  proc.stderr.on('error', () => {});

  const fail = (error) => {
    try {
      proc.stderr.write(`FAIL  ${(error && error.stack) || error}\n`);
    } catch {
      // nowhere left to write: the exit code still says it
    }
    app.exit(1);
  };
  proc.on('uncaughtException', fail);
  proc.on('unhandledRejection', fail);
  dialog.showErrorBox = (title, content) => fail(`${title}: ${content}`);

  // The script that started this process is gone (even killed outright): end too (macOS and Linux).
  const parent = proc.ppid;
  setInterval(() => {
    if (proc.ppid !== parent) app.exit(1);
  }, 500).unref();
}

module.exports = { guardMainProcess };
