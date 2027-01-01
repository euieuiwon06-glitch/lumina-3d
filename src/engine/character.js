// 루미 6종. hexa는 캐릭터모델링.blend의 파츠(팔·다리 회전축)를, 재모델링한 flame·flower·crystal·cloud·vine은 뼈대를 움직여 걷기·인사를 연출한다.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

import { CHAR_V } from '../ui/assets.js';
import { BASE, gltfLoader } from './world.js';

export const CHARACTER_IDS = ['flame', 'flower', 'crystal', 'vine', 'cloud', 'hexa'];
/** 게임 속 키(m). 블렌더 모델은 약 2.2 단위 */
export const CHARACTER_HEIGHT = 1.15;

const templates = new Map();

// 재모델링한 루미의 재질(tools/blender/export_rigged.py): 정점 색 = 바탕색, uv.x = 물들임(1 몸 / 0.5 고정 / 0 가슴 빛·불꽃), 1-uv.y = 스스로 빛나는 정도
const DEFAULT_BODY = new THREE.Color('#F7E6D6');
const DEFAULT_CHEST = '#FFB98A';
function rigMaterial(src) {
  const m = src.clone();
  const glint = /flame_eye/.test(src.name); // 눈동자 반짝임(꽃은 정점 색에 들어 있다)
  m.toneMapped = false;
  const u = { uBody: { value: new THREE.Color(1, 1, 1) }, uChest: { value: new THREE.Color(1, 1, 1) }, uChestOn: { value: 0 }, uHideMark: { value: 0 } };
  m.userData = { lumi: u };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLumi;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLumi = uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLumi;\nuniform vec3 uBody;\nuniform vec3 uChest;\nuniform float uChestOn;\nuniform float uHideMark;')
      .replace(
        '#include <color_fragment>',
        `if (uHideMark > 0.5 && vLumi.x < 0.02) discard; // 다른 심볼을 고르면 원래 가슴 빛(8자·별)을 감춘다
        vec3 lumiBase = vColor.rgb;
        float lumiTint = vLumi.x * 2.0 - 1.0;
        lumiBase = mix(lumiBase, lumiBase * uBody, max(lumiTint, 0.0));
        lumiBase = mix(lumiBase, uChest * (0.55 + 0.6 * dot(lumiBase, vec3(0.2126, 0.7152, 0.0722))), max(-lumiTint, 0.0) * uChestOn);
        diffuseColor.rgb *= lumiBase;`,
      )
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // 반투명한 살결처럼 그늘이 탁해지지 않게 바탕을 조금 띄운다
        totalEmissiveRadiance += lumiBase * (1.0 - vLumi.y + 0.16);
        ${glint ? 'totalEmissiveRadiance += vec3(0.85) * smoothstep(0.955, 0.985, dot(normal, normalize(vec3(-0.3, 0.5, 0.81))));' : ''}`);
  };
  m.customProgramCacheKey = () => `lumi-rig${glint ? '-glint' : ''}`;
  return m;
}

export async function loadCharacters(ids = CHARACTER_IDS) {
  const meta = await fetch(`${BASE}characters/characters.json${CHAR_V}`).then((r) => r.json());
  await Promise.all(
    ids.map(async (id) => {
      const gltf = await gltfLoader.loadAsync(`${BASE}characters/${id}.glb${CHAR_V}`);
      // 캐릭터모델링.blend는 Standard 뷰로 색을 잡았다 → AgX를 거치지 않게 해 원래 크림·파스텔 색을 지킨다
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.toneMapped = false;
      });
      templates.set(id, { scene: gltf.scene, height: meta[id]?.height ?? 2.2, meta: meta[id] ?? {} });
    }),
  );
}

function blobShadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(40,28,90,0.55)');
  grad.addColorStop(0.6, 'rgba(40,28,90,0.22)');
  grad.addColorStop(1, 'rgba(40,28,90,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
let shadowTex = null;
/** 손 위에 뜬 수정의 빛무리 */
function gemHalo(size) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(250,236,255,0.6)');
  grad.addColorStop(0.45, 'rgba(244,226,255,0.2)');
  grad.addColorStop(1, 'rgba(240,220,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  haloTex ??= new THREE.CanvasTexture(c);
  haloTex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, transparent: true, depthWrite: false, toneMapped: false }));
  s.scale.setScalar(size);
  s.raycast = () => {};
  return s;
}
let haloTex = null;
// 바닥에서 그림자를 띄우는 높이. 돌 질감처럼 GPU에서 지면을 솟게 하는 장면은 그만큼 올린다
let shadowBase = 0.02;
export function setShadowBase(v) {
  shadowBase = v;
}

/** 파츠 역할 이름(메시가 여러 재질로 쪼개진 경우 부모 노드 이름을 본다) */
export function roleOf(o) {
  for (let cur = o; cur; cur = cur.parent) {
    const part = cur.name.split('__')[1];
    if (part) return part;
  }
  return '';
}

const symbolCache = new Map();
function symbolTexture(id) {
  if (symbolCache.has(id)) return symbolCache.get(id);
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.translate(64, 64);
  g.beginPath();
  if (id === 'star') {
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 22 : 52;
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
    g.fill();
  } else if (id === 'moon') {
    g.arc(0, 0, 48, 0, Math.PI * 2);
    g.fill();
    g.globalCompositeOperation = 'destination-out';
    g.beginPath();
    g.arc(22, -14, 42, 0, Math.PI * 2);
    g.fill();
  } else {
    g.moveTo(0, -54);
    g.bezierCurveTo(30, -18, 42, 6, 42, 20);
    g.arc(0, 20, 42, 0, Math.PI);
    g.bezierCurveTo(-42, 6, -30, -18, 0, -54);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  symbolCache.set(id, t);
  return t;
}

export class Character {
  constructor(id, { height = CHARACTER_HEIGHT } = {}) {
    const tpl = templates.get(id);
    if (!tpl) throw new Error(`캐릭터 ${id} 없음`);
    this.id = id;
    this.object = new THREE.Group();
    this.object.name = `char:${id}`;
    this.meta = tpl.meta;
    this.rig = !!tpl.meta.rig;
    this.model = this.rig ? cloneSkinned(tpl.scene) : tpl.scene.clone(true);
    const s = height / tpl.height;
    this.model.scale.setScalar(s);
    this.baseScale = this.model.scale.clone();
    this.object.add(this.model);
    this.height = height;

    shadowTex ??= blobShadowTexture();
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(height * 0.9, height * 0.9),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, toneMapped: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = shadowBase;
    this.shadow.renderOrder = 1;
    this.object.add(this.shadow);

    this.arms = [];
    this.legs = [];
    this.floaters = [];
    this.body = [];
    this.fires = [];
    this.petals = [];
    this.curls = [];
    if (this.rig) this.setupRig();
    else this.model.traverse((o) => {
      const role = o.name.split('__')[1] ?? '';
      if (/^Arm/.test(role)) this.arms.push({ o, rest: o.quaternion.clone(), side: this.arms.length % 2 ? -1 : 1 });
      else if (/^Leg/.test(role)) this.legs.push({ o, rest: o.quaternion.clone(), side: this.legs.length % 2 ? -1 : 1 });
      else if (/^(Floating_Gem|Star|Flame|Curl|Seed|ChestGem)/.test(role)) this.floaters.push({ o, rest: o.position.clone(), phase: Math.random() * 6 });
      if (o.isMesh) {
        o.castShadow = false;
        o.userData.character = id;
      }
    });
    this.phase = Math.random() * 10;
    this.walkBlend = 0;
    this.wave = 0;
    this.yaw = 0;
    this.targetYaw = 0;
    this._q = new THREE.Quaternion();
    this._axisX = new THREE.Vector3(1, 0, 0);
    this._axisZ = new THREE.Vector3(0, 0, 1);
  }

  /** 뼈대 캐릭터: 모델 기준 축(x 좌우, z 앞)을 뼈의 로컬 축으로 바꿔 둔다 */
  setupRig() {
    this.model.updateMatrixWorld(true);
    const inv = this.model.getWorldQuaternion(new THREE.Quaternion()).invert();
    const meshes = [];
    this.model.traverse((o) => {
      if (o.isMesh) {
        meshes.push(o);
        return;
      }
      if (!o.isBone) return;
      const role = o.name.split('__')[1] ?? '';
      const toLocal = inv.clone().multiply(o.getWorldQuaternion(new THREE.Quaternion())).invert();
      const axis = (x, y, z) => new THREE.Vector3(x, y, z).normalize().applyQuaternion(toLocal);
      const side = role.endsWith('_R') ? 1 : -1;
      const b = { o, rest: o.quaternion.clone(), side, ax: axis(1, 0, 0), az: axis(0, 0, 1) };
      if (/^Arm/.test(role)) {
        // 팔이 비스듬히 벌어져 있어, 앞뒤로 흔들리는 축은 팔 방향에 수직으로 잡는다
        b.ax = axis(0.41, -0.91 * side, 0);
        if (!this.meta.holds && role !== this.meta.holdArm) this.arms.push(b);
      } else if (/^Leg/.test(role)) this.legs.push(b);
      else if (/^Fire/.test(role)) this.fires.push(b);
      else if (/^Petal/.test(role)) this.petals.push(b);
      else if (/^Curl/.test(role)) this.curls.push({ ...b, chain: role[5] === 'B' ? 1 : 0, step: Number(role.at(-1)) - 1 });
      else if (role === 'Head') this.head = b;
      else if (role === 'Gem') {
        this.gem = { o, rest: o.position.clone(), up: new THREE.Vector3(0, 1, 0).applyQuaternion(inv.clone().multiply(o.parent.getWorldQuaternion(new THREE.Quaternion())).invert()) };
        const halo = gemHalo(0.34);
        halo.position.y = 0.055;
        o.add(halo);
      }
    });
    this.arms.sort((a, b) => b.side - a.side); // 오른팔로 인사
    for (const o of meshes) {
      o.material = rigMaterial(o.material);
      o.castShadow = false;
      o.userData.character = this.id;
      o.frustumCulled = false; // 뼈를 움직이면 경계가 달라진다
      o.raycast = () => {}; // 뼈대 메시 검사는 무거워, 클릭은 아래 투명 덩어리로 받는다
    }
    const h = this.meta.height;
    const hit = new THREE.Mesh(new THREE.CapsuleGeometry(h * 0.24, h * 0.5, 4, 10), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.y = h * 0.5;
    hit.userData.character = this.id;
    this.model.add(hit);
  }

  /** 뼈대 캐릭터의 색·심볼·장식 */
  applyRigProfile({ body, chest, chestHex, symbol, accessory }) {
    const { meta } = this;
    const ownSymbol = meta.symbolOwn ?? 'drop'; // 원래 가슴에 있는 빛이 곧 심볼(구름은 별, 나머지는 물방울)
    // 몸이 원래 크림색이 아닌 캐릭터는 제 바탕색을 기준으로 물들이고, 제 색을 고르면 원래 모습 그대로 둔다
    const from = meta.bodyBase ? new THREE.Color(meta.bodyBase) : DEFAULT_BODY;
    const ratio = meta.bodyOwn && body.equals(new THREE.Color(meta.bodyOwn)) ? new THREE.Color(1, 1, 1) : new THREE.Color(body.r / from.r, body.g / from.g, body.b / from.b);
    if (meta.bodySoft) ratio.lerp(new THREE.Color(1, 1, 1), 1 - meta.bodySoft); // 그라데이션이 큰 구름은 은은하게만 물들인다
    this.model.traverse((o) => {
      const u = o.material?.userData?.lumi;
      if (!u) return;
      u.uBody.value.copy(ratio);
      u.uChest.value.copy(chest);
      u.uHideMark.value = meta.mark && symbol && symbol !== ownSymbol ? 1 : 0;
      u.uChestOn.value = chestHex.toUpperCase() === DEFAULT_CHEST ? 0 : 1; // 기본 살구빛이면 원래 불꽃색
    });
    const add = (o, parent = this.model) => {
      parent.add(o);
      this.decor.push(o);
    };
    if (meta.chest && symbol && symbol !== ownSymbol) this.addSymbol(symbol, chest, meta.chestSize, new THREE.Vector3(meta.chest[0], meta.chest[1], meta.chest[2] + 0.015));
    if (meta.neck && (accessory === 'scarf' || accessory === 'petalScarf')) this.addScarf(accessory, new THREE.Vector3(...meta.neck), meta.neckR);
    if (meta.wrist && accessory === 'bracelet') {
      const { bone, pos, dir, r } = meta.wrist;
      const band = new THREE.Mesh(new THREE.TorusGeometry(r, r * 0.24, 10, 28), new THREE.MeshStandardMaterial({ color: chest, emissive: chest, emissiveIntensity: 0.4, toneMapped: false }));
      band.position.set(...pos);
      band.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...dir).normalize());
      add(band);
      this.model.updateMatrixWorld(true);
      this.model.getObjectByName(`${this.id}__${bone}`)?.attach(band); // 팔 흔들림을 따라간다
    }
  }

  addSymbol(symbol, chest, size, pos) {
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshBasicMaterial({ map: symbolTexture(symbol), color: chest, transparent: true, depthWrite: false, toneMapped: false }),
    );
    plane.position.copy(pos);
    plane.renderOrder = 3;
    this.model.add(plane);
    this.decor.push(plane);
  }

  addScarf(accessory, c, r) {
    const scarfMat = new THREE.MeshStandardMaterial({ color: accessory === 'petalScarf' ? '#FFC4D6' : '#FFD0A9', roughness: 0.7, toneMapped: false });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, r * 0.26, 12, 32), scarfMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(c.x, c.y, c.z);
    this.model.add(ring);
    this.decor.push(ring);
    const tail = new THREE.Mesh(new THREE.CapsuleGeometry(r * 0.22, r * 0.7, 4, 8), scarfMat);
    tail.position.set(c.x + r * 0.5, c.y - r * 0.55, c.z + r * 0.85);
    tail.rotation.z = 0.3;
    this.model.add(tail);
    this.decor.push(tail);
    if (accessory === 'petalScarf') {
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const petal = new THREE.Mesh(new THREE.SphereGeometry(r * 0.22, 10, 8), new THREE.MeshStandardMaterial({ color: '#FFF0C9', toneMapped: false }));
        petal.scale.set(1, 0.5, 1.4);
        petal.position.set(c.x + Math.cos(a) * r, c.y + r * 0.12, c.z + Math.sin(a) * r);
        this.model.add(petal);
        this.decor.push(petal);
      }
    }
  }

  /** 내 모습 만들기: 몸 색·가슴 빛·심볼·장식 (재질은 이 캐릭터 전용으로 복제) */
  applyProfile({ bodyHex, chestHex, symbol, accessory }) {
    const body = new THREE.Color(bodyHex);
    const chest = new THREE.Color(chestHex);
    if (this.rig) {
      for (const d of this.decor ?? []) d.removeFromParent();
      this.decor = [];
      this.applyRigProfile({ body, chest, chestHex, symbol, accessory });
      return;
    }
    this.model.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.model.matrixWorld).invert();
    let torsoBox = null;
    let headBox = null;
    let handPos = null;
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      const role = roleOf(o);
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const cloned = mats.map((m) => {
        const c = m.clone();
        c.userData.baseColor ??= m.color.clone();
        return c;
      });
      o.material = cloned.length === 1 ? cloned[0] : cloned;
      for (const m of cloned) {
        const isDark = m.userData.baseColor.getHSL({}).l < 0.25; // 눈
        if (/^(Head|Torso|Arm|Leg|Hand|Foot|Thumb|Wrist|Ankle|Face)/.test(role) && !isDark) {
          // 원래 음영 차이(손·발이 약간 진한 등)는 밝기 비율로 남긴다
          const k = m.userData.baseColor.getHSL({}).l / 0.85;
          m.color.copy(body).multiplyScalar(Math.min(1.1, Math.max(0.75, k)));
        }
        if (/^(Seed|ChestGem|Flame|Floating_Gem|Star)/.test(role)) {
          m.color.copy(chest);
          if (m.emissive) {
            m.emissive.copy(chest);
            m.emissiveIntensity = 0.9;
          }
        }
      }
      const box = new THREE.Box3().setFromObject(o).applyMatrix4(inv);
      if (role.startsWith('Torso')) torsoBox = torsoBox ? torsoBox.union(box) : box;
      if (role.startsWith('Head') || role.startsWith('Face')) headBox = headBox ? headBox.union(box) : box;
      if (!handPos && /^(Hand_Down|Hand_R|Hand_L|Hand_Out)/.test(role)) {
        handPos = { obj: o, box };
      }
    });
    for (const d of this.decor ?? []) d.removeFromParent();
    this.decor = [];
    if (torsoBox && symbol) {
      const c = torsoBox.getCenter(new THREE.Vector3());
      const size = torsoBox.getSize(new THREE.Vector3());
      this.addSymbol(symbol, chest, size.x * 0.34, new THREE.Vector3(c.x, c.y + size.y * 0.08, torsoBox.max.z + 0.02));
    }
    if (torsoBox && (accessory === 'scarf' || accessory === 'petalScarf')) {
      const size = torsoBox.getSize(new THREE.Vector3());
      const c = torsoBox.getCenter(new THREE.Vector3());
      const neckY = headBox ? Math.max(torsoBox.max.y - size.y * 0.08, Math.min(torsoBox.max.y, headBox.min.y + 0.05)) : torsoBox.max.y;
      const r = Math.max(size.x, size.z) * 0.42;
      this.addScarf(accessory, new THREE.Vector3(c.x, neckY, c.z), r);
    }
    if (accessory === 'bracelet' && handPos) {
      const s = handPos.box.getSize(new THREE.Vector3());
      const band = new THREE.Mesh(
        new THREE.TorusGeometry(Math.max(s.x, s.z) * 0.55, Math.max(s.x, s.z) * 0.13, 10, 24),
        new THREE.MeshStandardMaterial({ color: chest, emissive: chest, emissiveIntensity: 0.4, toneMapped: false }),
      );
      // 손 파츠의 자식으로 붙여 팔 흔들림을 따라가게 한다
      const local = handPos.obj.worldToLocal(this.model.localToWorld(handPos.box.getCenter(new THREE.Vector3())));
      band.position.copy(local);
      band.position.y += s.y * 0.35;
      band.rotation.x = Math.PI / 2;
      const ws = handPos.obj.getWorldScale(new THREE.Vector3());
      const ms = this.model.getWorldScale(new THREE.Vector3());
      band.scale.setScalar(ms.x / ws.x);
      handPos.obj.add(band);
      this.decor.push(band);
    }
  }

  get position() {
    return this.object.position;
  }

  faceTowards(x, z) {
    const dx = x - this.object.position.x;
    const dz = z - this.object.position.z;
    if (Math.hypot(dx, dz) > 1e-3) this.targetYaw = Math.atan2(dx, dz);
  }

  setYaw(yaw, immediate = false) {
    this.targetYaw = yaw;
    if (immediate) this.yaw = yaw;
  }

  greet() {
    this.wave = 1.6;
  }

  /** 점프 자세: air 0(땅) → 1(공중), landed가 참이면 착지 눌림 */
  setAir(air, landed = false) {
    this.airTarget = air;
    if (landed) this.squash = 1;
  }

  /** 불꽃 끝·꽃잎·고개의 살랑임. 씨앗을 든 꽃은 손 대신 고개와 꽃잎으로 인사한다 */
  swayRig(time, w, air) {
    const turn = (b, x, z) => {
      this._q.setFromAxisAngle(b.ax, x);
      b.o.quaternion.copy(b.rest).multiply(this._q).multiply((this._q2 ??= new THREE.Quaternion()).setFromAxisAngle(b.az, z));
    };
    this.fires.forEach((b, i) => {
      const k = 0.035 + 0.03 * i;
      turn(b, Math.sin(time * 2.3 - i * 0.8) * k * 0.6 - w * 0.07 + air * 0.08, Math.sin(time * 3.1 - i * 0.9) * k);
    });
    // 덩굴은 끝으로 갈수록 조금 더 크게, 물결처럼 따라온다
    for (const b of this.curls) {
      const k = 0.022 + 0.014 * b.step;
      const ph = b.step * 0.75 + b.chain * 1.4;
      turn(b, Math.sin(time * 1.7 - ph) * k - w * 0.03 + air * 0.05, Math.sin(time * 2.2 - ph) * k * 0.7 + Math.sin(this.phase - ph) * 0.02 * w);
    }
    const hello = this.meta.holds && this.wave > 0 ? Math.min(1, this.wave * 2, (1.6 - this.wave) * 4) : 0;
    this.petals.forEach((b, i) => turn(b, Math.sin(time * 1.9 + i * 1.3) * 0.025 - w * 0.04 - air * 0.08, Math.sin(time * 12 + i) * 0.05 * hello));
    if (this.gem) this.gem.o.position.copy(this.gem.rest).addScaledVector(this.gem.up, Math.sin(time * 2) * 0.022 + 0.012);
    if (this.head) turn(this.head, Math.sin(time * 1.6) * 0.012, Math.sin(this.phase) * 0.03 * w + Math.sin(time * 5) * 0.13 * hello);
  }

  /** speed: 초당 이동 거리(m) */
  update(dt, speed = 0, time = performance.now() / 1000) {
    let d = this.targetYaw - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, dt * 10);
    this.object.rotation.y = this.yaw;

    const walking = Math.min(1, speed / 2.6);
    this.walkBlend += (walking - this.walkBlend) * Math.min(1, dt * 8);
    this.phase += dt * (2.2 + speed * 3.2);
    this.airBlend = (this.airBlend ?? 0) + ((this.airTarget ?? 0) - (this.airBlend ?? 0)) * Math.min(1, dt * 14);
    this.squash = Math.max(0, (this.squash ?? 0) - dt * 5);
    const air = this.airBlend;
    const w = this.walkBlend * (1 - air);
    const swing = Math.sin(this.phase);

    for (const L of this.legs) {
      // 공중에서는 두 다리를 살짝 모아 접는다
      this._q.setFromAxisAngle(L.ax ?? this._axisX, swing * 0.55 * w * L.side - air * 0.45);
      L.o.quaternion.copy(L.rest).multiply(this._q);
    }
    this.wave = Math.max(0, this.wave - dt);
    const armLift = this.meta.lift ?? 1; // 머리가 크고 낮은 캐릭터는 팔을 덜 든다
    this.arms.forEach((A, i) => {
      let angle = -swing * 0.45 * w * A.side;
      if (this.wave > 0 && i === 0) {
        // 첫 번째 팔로 손 흔들기
        const k = Math.min(1, this.wave * 2, (1.6 - this.wave) * 4);
        // 뼈대 캐릭터는 팔이 내려가 있어 들어 올린 채 흔든다
        if (this.rig) this._q.setFromAxisAngle(A.az, -A.side * (0.55 + Math.sin(time * 11) * 0.2) * k * armLift);
        else this._q.setFromAxisAngle(this._axisZ, Math.sin(time * 14) * 0.35 * k);
        A.o.quaternion.copy(A.rest).multiply(this._q);
        return;
      }
      // 서 있을 때는 숨 쉬듯 살짝
      angle += Math.sin(time * 2 + i) * 0.04 * (1 - w);
      this._q.setFromAxisAngle(A.ax ?? this._axisX, angle);
      // 공중에서는 팔을 양옆 위로 벌린다
      if (air > 0.01) A.o.quaternion.copy(A.rest).multiply(this._q.multiply(new THREE.Quaternion().setFromAxisAngle(A.az ?? this._axisZ, -A.side * air * (this.rig ? 0.6 * armLift : 0.9))));
      else A.o.quaternion.copy(A.rest).multiply(this._q);
    });
    if (this.rig) this.swayRig(time, w, air);
    // 몸 튕김·기울임(착지 순간 살짝 눌렸다 펴짐)
    this.model.position.y = Math.abs(Math.sin(this.phase)) * 0.05 * w + Math.sin(time * 2.1 + this.phase * 0.1) * 0.008 * (1 - w);
    this.model.rotation.x = 0.08 * w;
    const sq = Math.sin(this.squash * Math.PI) * 0.12;
    this.model.scale.set(this.baseScale.x * (1 + sq * 0.6), this.baseScale.y * (1 - sq + air * 0.06), this.baseScale.z * (1 + sq * 0.6));
    for (const f of this.floaters) {
      f.o.position.y = f.rest.y + Math.sin(time * 2 + f.phase) * 0.04;
    }
    // 그림자는 바닥에 남는다: 뛰어오른 높이(lift)만큼 내려 두고, 높을수록 작고 옅게
    const lift = Math.max(0, this.shadowLift ?? 0);
    this.shadow.position.y = shadowBase - lift;
    const far = Math.min(1, lift / 1.2);
    this.shadow.scale.setScalar((1 - Math.abs(Math.sin(this.phase)) * 0.08 * w) * (1 - far * 0.35));
    this.shadow.material.opacity = 1 - far * 0.45;
  }
}
