// Electron main process of the page test (run.mjs). Nothing is ever shown; a script never opens a dialog.
const { app, dialog } = require('electron');
require('../shots/guard.cjs').guardMainProcess({ app, dialog });
require(process.env.PAGES_BUNDLE);
