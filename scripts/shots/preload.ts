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

// A scene's `bootSample`: a sampler in the page from before the app's own scripts: it evaluates `script` on every DOM change and every animation frame,
// and keeps a row ([ms, value]) whenever the value changes. The steps' end writes the rows (main.cjs).
if (scene.bootSample) {
  void webFrame.executeJavaScript(`(() => {
    const rec = (window.__samples = window.__samples || {})[${JSON.stringify(scene.bootSample.as)}] = { stop: false, rows: [] };
    const t0 = performance.now();
    let last = null;
    const f = () => (${scene.bootSample.script});
    const take = () => {
      let v; try { v = f(); } catch (e) { v = String(e); }
      if (v !== last) { last = v; rec.rows.push([Math.round((performance.now() - t0) * 10) / 10, v]); }
    };
    new MutationObserver(take).observe(document, { childList: true, subtree: true, attributes: true });
    const tick = () => { if (performance.now() - t0 < 4000) { take(); requestAnimationFrame(tick); } };
    requestAnimationFrame(tick);
  })()`);
}
