// 사진 모드: 실제 게임 화면을 UI 없이, 원하는 카메라 구도로 찍는다(게임 코드는 건드리지 않음).
//   (dev 서버 실행 중)
//   node tools/photomode.mjs survey [장면...]           장면별 인물·지점 위치 출력
//   node tools/photomode.mjs shoot <샷.json> <출력폴더>   샷 목록대로 촬영
//
// 샷 형식: { name, scene, cam:[x,y,z], look:[x,y,z], fov?, place?: { "char:flower": { pos:[x,y,z], face:[x,z] } },
//           hide?: ["char:cloud"], voyage?: 초(해파리 항해 연출), w?, h?, scale?, wait? }
// 이야기를 끝까지 마친 저장(다리 복원·빛 설치·꽃 열림·작은 해파리 합류)으로 연다.
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

import { DOCKS, createInitialState, reduce } from '../src/game/state.js';

const BASE = process.env.LUMINA_URL ?? 'http://localhost:5190';

function run(state, ...actions) {
  let s = state;
  for (const a of actions) {
    const r = reduce(s, a);
    if (!r.error) s = r.state;
  }
  return s;
}
const at = (s, scene) => ({ ...s, scene });
const moveTo = (s, scene) => ({ ...s, scene, arrival: DOCKS[scene] ?? null });
const light = (d) => [...Object.entries(d).map(([key, value]) => ({ type: 'setDraft', key, value })), { type: 'craftLight' }];

/**
 * 장면에 맞는 진행 저장. 플레이 화면처럼 목표 카드·안내 문구·목표 표시가 뜨도록 진행 중인 부탁을 남겨 둔다.
 *   ice      얼음 흔적 세 곳을 밝히고 방향 읽기 직전
 *   solar    꽃이 열리고 흔적 살피기 직전
 *   routes   두 흔적을 엮어 황혼 항로가 열린 직후(전망대)
 *   twilight 작은 해파리를 만나 빛길 1/3
 *   reply    답장 부탁 진행 중(쉼터 자리만 놓음)
 *   done     이야기를 모두 마침
 */
export function stageSave(stage) {
  const S = {};
  let s = run(
    createInitialState(),
    { type: 'setProfile', profile: { name: '루미' }, confirm: true },
    { type: 'seeOpening' },
    { type: 'openBench' },
    { type: 'craftLight' },
    { type: 'acceptQuest', id: 'q02' },
    { type: 'placeLight', slot: 'lantern' },
    { type: 'tuned' },
    { type: 'restoreBridge' },
    { type: 'claimReward', id: 'q02' },
    { type: 'acceptQuest', id: 'shelter' },
    ...light({ color: 'lilac', motion: 'pulse', brightness: 40 }),
    { type: 'placeLight', slot: 'shelter' },
    { type: 'claimReward', id: 'shelter' },
    { type: 'acceptQuest', id: 'q03' },
    { type: 'wakeBud' },
    { type: 'trade' },
    { type: 'weave' },
    { type: 'claimReward', id: 'q03' },
  );
  s = run(at(s, 'overlook'), { type: 'acceptQuest', id: 'q04' }, { type: 'feedOrgan' }, { type: 'chooseRoute', route: 'ice' }, { type: 'depart' }, { type: 'arrivalControl' });
  s = run(s, { type: 'seeTrace' }, { type: 'acceptQuest', id: 'icepath' }, { type: 'discover', id: 'iceAurora' }, ...light({ color: 'aurora', form: 'mist' }));
  s = run(s, { type: 'lightIceTrace', index: 0 }, { type: 'lightIceTrace', index: 1 }, { type: 'lightIceTrace', index: 2 });
  S.ice = s;
  s = run(s, { type: 'readIceClue' }, { type: 'claimReward', id: 'icepath' });
  s = run(moveTo(s, 'overlook'), { type: 'showClues' }, { type: 'chooseRoute', route: 'solar' }, { type: 'depart' }, { type: 'arrivalControl' });
  s = run(s, { type: 'acceptQuest', id: 'flower' }, ...light({ color: 'apricot', form: 'orb', brightness: 35 }), { type: 'lightFlower' });
  S.solar = s;
  s = run(s, { type: 'readFlowerClue' }, { type: 'claimReward', id: 'flower' });
  s = run(moveTo(s, 'overlook'), { type: 'showClues' }, { type: 'weaveClues' });
  S.routes = s;
  s = run(s, { type: 'chooseRoute', route: 'twilight' }, { type: 'depart' }, { type: 'arrivalControl' });
  s = run(s, { type: 'meetJelly' }, ...light({ color: 'apricot', form: 'orb', brightness: 30 }), { type: 'guideLight', index: 0 });
  S.twilight = s;
  s = run(s, { type: 'guideLight', index: 1 }, { type: 'guideLight', index: 2 }, { type: 'claimReward', id: 'guide' });
  s = run(moveTo(s, 'overlook'), { type: 'acceptQuest', id: 'reply' });
  s = run(moveTo(s, 'neighborhood'), ...light({ color: 'apricot', brightness: 40 }), { type: 'placeLight', slot: 'replyRest' });
  S.reply = s;
  S.done = storyDoneSave();
  return S[stage] ?? S.done;
}

/** 두 번째 이야기까지 끝낸 저장 */
export function storyDoneSave() {
  let s = run(
    createInitialState(),
    { type: 'setProfile', profile: { name: '루미' }, confirm: true },
    { type: 'seeOpening' },
    { type: 'openBench' },
    { type: 'craftLight' },
    { type: 'acceptQuest', id: 'q02' },
    { type: 'placeLight', slot: 'lantern' },
    { type: 'tuned' },
    { type: 'restoreBridge' },
    { type: 'claimReward', id: 'q02' },
    { type: 'acceptQuest', id: 'q03' },
    { type: 'wakeBud' },
    { type: 'trade' },
    { type: 'weave' },
    { type: 'claimReward', id: 'q03' },
  );
  s = run(at(s, 'overlook'), { type: 'acceptQuest', id: 'q04' }, { type: 'feedOrgan' }, { type: 'chooseRoute', route: 'ice' }, { type: 'depart' }, { type: 'arrivalControl' });
  s = run(s, { type: 'seeTrace' }, { type: 'acceptQuest', id: 'icepath' }, { type: 'discover', id: 'iceAurora' }, ...light({ color: 'aurora', form: 'mist' }));
  s = run(s, { type: 'lightIceTrace', index: 0 }, { type: 'lightIceTrace', index: 1 }, { type: 'lightIceTrace', index: 2 }, { type: 'readIceClue' }, { type: 'claimReward', id: 'icepath' });
  s = run(moveTo(s, 'overlook'), { type: 'showClues' }, { type: 'chooseRoute', route: 'solar' }, { type: 'depart' }, { type: 'arrivalControl' });
  s = run(s, { type: 'acceptQuest', id: 'flower' }, ...light({ color: 'apricot', form: 'orb', brightness: 35 }), { type: 'lightFlower' }, { type: 'readFlowerClue' }, { type: 'claimReward', id: 'flower' });
  s = run(moveTo(s, 'overlook'), { type: 'showClues' }, { type: 'weaveClues' }, { type: 'chooseRoute', route: 'twilight' }, { type: 'depart' }, { type: 'arrivalControl' });
  s = run(s, { type: 'meetJelly' }, ...light({ color: 'apricot', form: 'orb', brightness: 30 }), { type: 'guideLight', index: 0 }, { type: 'guideLight', index: 1 }, { type: 'guideLight', index: 2 }, { type: 'claimReward', id: 'guide' });
  s = run(moveTo(s, 'overlook'), { type: 'acceptQuest', id: 'reply' });
  s = run(moveTo(s, 'neighborhood'), ...light({ color: 'apricot', brightness: 40 }), { type: 'placeLight', slot: 'replyRest' });
  s = run(moveTo(s, 'walkway'), ...light({ color: 'mint', form: 'flower', brightness: 65 }), { type: 'placeLight', slot: 'replyPath' });
  s = run(moveTo(s, 'overlook'), ...light({ color: 'aurora', form: 'thread', brightness: 95 }), { type: 'placeLight', slot: 'replySignal' }, { type: 'sendReply' }, { type: 'claimReward', id: 'reply' });
  s = run(moveTo(s, 'neighborhood'), { type: 'acceptQuest', id: 'shelter' }, ...light({ color: 'lilac', motion: 'pulse', brightness: 40 }), { type: 'placeLight', slot: 'shelter' }, { type: 'claimReward', id: 'shelter' });
  return s;
}

const UI_CSS =
  '#ui,.hud-left,.hud-right,.cam-controls,.palette,.dock-wrap,.story-hint,.obj-pointer,.toast,.chapter-banner,.prompt,.bubble,.dialogue-layer,.modal-layer{display:none!important}';

async function openScene(browser, scene, { w = 1280, h = 720, scale = 1, save: stage = 'done', ui = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  const save = { ...stageSave(stage), scene, arrival: DOCKS[scene] ?? null };
  await page.addInitScript(
    ([k, v, ui]) => {
      localStorage.setItem(k, v);
      localStorage.setItem('lumina-3d-settings', JSON.stringify({ reducedMotion: false, hints: ui, guide: ui, muted: true }));
    },
    ['lumina-3d-save-v2', JSON.stringify(save), ui],
  );
  await page.goto(`${BASE}/?skipIntro&dev&scene=${scene}`);
  await page.waitForFunction(() => window.lumina && (window.lumina.world?.root || document.querySelector('.title-screen:not([hidden])')), null, { timeout: 120000 });
  if (await page.locator('.title-screen:not([hidden]) .title-card .btn-quiet').count()) await page.locator('.title-card .btn-quiet').first().click();
  await page.waitForFunction(() => window.lumina.world?.root && window.lumina.view.mode === 'play', null, { timeout: 120000 });
  if (!ui) await page.addStyleTag({ content: UI_CSS });
  // 대화·연출이 떠 있으면 닫는다
  for (let i = 0; i < 6 && (await page.isVisible('.dialogue')); i++) {
    await page.locator('.dialogue .dlg-choices button').first().click().catch(() => {});
    await page.waitForTimeout(200);
  }
  await page.evaluate((ui) => {
    const L = window.lumina;
    const r = L.world.renderer;
    const photo = { cam: null, look: null, fov: null, place: {}, hide: [] };
    const orig = r.render.bind(r);
    const dyn = L.world.dynamic;
    r.render = (scene, cam) => {
      // 게임 카메라가 매 프레임 lookAt으로 자리를 잡으므로, 거기서 사진 구도로 바꿔 둔다.
      // 그래야 렌더 전에 계산되는 목표 표시·말풍선 위치도 같은 카메라 기준이 된다.
      if (cam.isPerspectiveCamera && !cam.__photo) {
        const lookAt = cam.lookAt.bind(cam);
        cam.lookAt = (...a) => {
          if (!photo.cam) return lookAt(...a);
          cam.position.set(...photo.cam);
          return lookAt(...photo.look);
        };
        cam.__photo = true;
      }
      if (photo.cam && cam.isPerspectiveCamera) {
        for (const [name, p] of Object.entries(photo.place)) {
          const o = dyn.getObjectByName(name);
          if (!o) continue;
          if (p.pos) o.position.set(...p.pos);
          if (p.face) o.rotation.y = Math.atan2(p.face[0] - o.position.x, p.face[1] - o.position.z);
        }
        dyn.traverse((o) => {
          if (o.name?.startsWith('char:')) {
            o.visible = !photo.hide.includes(o.name);
            // UI를 뺀 사진에서는 머리 위 부탁 표시도 뺀다
            if (!ui) for (const c of o.children) if (c.isSprite) c.visible = false;
          }
        });
        cam.position.set(...photo.cam);
        cam.lookAt(...photo.look);
        if (photo.fov) cam.fov = photo.fov;
        cam.updateProjectionMatrix();
      }
      return orig(scene, cam);
    };
    window.__photo = photo;
  }, ui);
  return { ctx, page, errs };
}

const [cmd, ...rest] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });

if (cmd === 'survey') {
  const scenes = rest.length ? rest : ['workshop', 'neighborhood', 'walkway', 'overlook', 'nursery', 'solar', 'ice', 'twilight'];
  for (const scene of scenes) {
    const { ctx, page, errs } = await openScene(browser, scene);
    await page.waitForTimeout(1500);
    const info = await page.evaluate(() => {
      const L = window.lumina;
      const r2 = (v) => v.toArray().map((n) => Math.round(n * 10) / 10);
      const chars = [];
      L.world.dynamic.traverse((o) => o.name?.startsWith('char:') && chars.push(`${o.name}@${r2(o.position)}`));
      const cam = L.world.renderer.info ? null : null;
      return { chars, spots: L.spots().map((s) => `${s.kind}:${s.id}@${s.pos}`), state: L.state.scene };
    });
    console.log(`\n## ${scene}  ${errs.length ? `오류 ${errs.length}` : ''}`);
    console.log('  인물:', info.chars.join('  '));
    console.log('  지점:', info.spots.join('  '));
    await ctx.close();
  }
} else if (cmd === 'shoot') {
  const shots = JSON.parse(readFileSync(rest[0], 'utf8'));
  const out = rest[1];
  mkdirSync(out, { recursive: true });
  const only = rest[2] ? new RegExp(rest[2]) : null;
  for (const s of shots) {
    if (only && !only.test(s.name)) continue;
    const { ctx, page, errs } = await openScene(browser, s.scene, s);
    if (s.depart) {
      // 실제 출항: 항해 나무에서 항로를 고르고 떠나 항해 화면(자막·건너뛰기)을 그대로 찍는다
      await page.evaluate(() => window.lumina.approach('organ', 'organ'));
      await page.waitForSelector('.routes', { state: 'visible', timeout: 60000 });
      await page.locator('.route-card', { hasText: s.depart }).click();
      await page.locator('.routes .qm-actions .btn-primary').click();
      await page.waitForFunction(() => window.lumina.view.mode === 'voyage', null, { timeout: 30000 });
      const t0 = Date.now();
      for (const [i, t] of s.times.entries()) {
        await page.waitForTimeout(Math.max(0, t * 1000 - (Date.now() - t0)));
        const file = path.join(out, `${s.names[i]}.png`);
        await page.screenshot({ path: file });
        console.log(s.names[i]);
      }
      await ctx.close();
      continue;
    } else if (s.voyage != null) {
      // 해파리 항해 연출: 원하는 시점에서 멈춘 듯 찍는다
      await page.evaluate((t) => window.lumina.voyagePreview(t, 12), s.voyage);
      await page.waitForTimeout(s.wait ?? 1200);
    } else {
      await page.evaluate((spec) => Object.assign(window.__photo, { cam: spec.cam, look: spec.look, fov: spec.fov ?? null, place: spec.place ?? {}, hide: spec.hide ?? [] }), s);
      await page.waitForTimeout(s.wait ?? 3500);
    }
    const file = path.join(out, `${s.name}.png`);
    await page.screenshot({ path: file });
    console.log(`${s.name}${errs.length ? `  오류: ${errs[0]}` : ''}`);
    await ctx.close();
  }
}
await browser.close();
