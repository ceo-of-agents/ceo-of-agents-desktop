// Preload of the screenshot harness: exposes the mock API as window.coa, like src/preload.ts does with the real one.
// The scene name comes from the `--shots-scene=<name>` argument given by main.cjs.
import { contextBridge, webFrame } from 'electron';
import { createMockApi } from './mock-api';
import { buildScenes } from './scenes';

const arg = process.argv.find((a) => a.startsWith('--shots-scene='));
const name = arg ? arg.slice('--shots-scene='.length) : '';
const scene = buildScenes().find((x) => x.name === name);
if (!scene) throw new Error(`unknown scene: ${name}`);

contextBridge.exposeInMainWorld('coa', createMockApi(scene));

// A scene's `now`: the page's Date starts at that local time and runs on from there. Runs before the page's own scripts. Timers are not touched.
if (scene.now) {
  const target = new Date(scene.now).getTime();
  if (Number.isNaN(target)) throw new Error(`bad now: ${scene.now}`);
  void webFrame.executeJavaScript(`(() => {
    const Real = Date;
    const offset = ${target} - Real.now();
    class FakeDate extends Real {
      constructor(...a) { if (a.length === 0) super(Real.now() + offset); else super(...a); }
      static now() { return Real.now() + offset; }
    }
    window.Date = FakeDate;
  })()`);
}
