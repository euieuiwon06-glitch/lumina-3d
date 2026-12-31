// 버전별 비교 촬영: 같은 자리·같은 방향에서 황혼 합류지를 찍는다(UI는 숨김).
//   node tools/compareshot.mjs <기본 주소> <태그> [출력 폴더]
//   예) node tools/compareshot.mjs http://localhost:5191 before tools/screens/compare
// 자리는 저장 위치(positions)로 정한다: 캐릭터를 그 자리에 세우면 카메라가 바로 뒤에서 목표 쪽을 본다.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

import { createInitialState, reduce } from '../src/game/state.js';

const [base = 'http://localhost:5190', tag = 'now', dir = 'tools/screens/compare'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });

// [이름, 선 자리(x, z), 바라볼 곳(x, z)] — 좌표는 three 기준. null이면 도착 테라스 기본 자리
const SHOTS = [
  ['overview', null, null],
  ['floating-buds', [-11.6, -16.5], [-11.6, -20.5]],
  ['stone-reed', [-10.14, -3.88], [-14.3, -5.6]],
  ['stone-bank', [-13.6, -10.6], [-19.6, -10.6]],
  ['terrace-edge', [1, 22], [9, 20]],
];

const run = (state, ...actions) => actions.reduce((s, a) => reduce(s, a).state, state);
const baseSave = run(createInitialState(), { type: 'setProfile', profile: { name: '루미' }, confirm: true }, { type: 'seeOpening' });

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
for (const [name, at, look] of SHOTS) {
  const save = structuredClone(baseSave);
  if (at) {
    // 카메라 yaw = atan2(선 자리 - 바라볼 곳), 캐릭터는 그 반대를 본다
    const cam = Math.atan2(at[0] - look[0], at[1] - look[1]);
    save.positions = { ...save.positions, twilight: { x: at[0], y: 3, z: at[1], yaw: cam - Math.PI } };
  }
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(
    ([k, v]) => {
      localStorage.setItem(k, v);
      localStorage.setItem('lumina-3d-settings', JSON.stringify({ reducedMotion: true, hints: false, guide: false, muted: true }));
    },
    ['lumina-3d-save-v2', JSON.stringify(save)],
  );
  await page.goto(`${base}/?skipIntro&dev&scene=twilight`);
  await page.waitForFunction(() => window.lumina && (window.lumina.world?.root || document.querySelector('.title-screen:not([hidden])')), null, { timeout: 120000 });
  if (await page.locator('.title-screen:not([hidden]) .title-card .btn-quiet').count()) {
    await page.locator('.title-card .btn-quiet').first().click();
  }
  await page.waitForFunction(() => window.lumina.world?.root && window.lumina.view.mode === 'play', null, { timeout: 120000 });
  await page.addStyleTag({
    content: '.hud-left,.hud-right,.cam-controls,.palette,.dock-wrap,.story-hint,.obj-pointer,.toast,.chapter-banner,.prompt,.bubble{display:none!important}',
  });
  await page.waitForTimeout(4500);
  await page.screenshot({ path: `${dir}/${tag}-${name}.png` });
  console.log(`${tag}-${name}`);
  await ctx.close();
}
await browser.close();
