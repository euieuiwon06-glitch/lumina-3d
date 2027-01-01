// 장면 로더: 블렌더에서 내보낸 근경 GLB + 360° 파노라마 하늘 + 조명 + 보행 격자
import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';

import { decodeGrid } from './walkgrid.js';
import { applyCloudSea } from './cloudsea.js';
import { applyRock } from './rock.js';
import { createWaterMaterial } from './water.js';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

export const BASE = `${import.meta.env?.BASE_URL ?? './'}assets/`;

const draco = new DRACOLoader().setDecoderPath(`${import.meta.env?.BASE_URL ?? './'}draco/`);
export const gltfLoader = new GLTFLoader().setDRACOLoader(draco);
const texLoader = new THREE.TextureLoader();

/** 블렌더 와트 → three 광도(cd). 점광원: L = Pρ/(4π²d²) 기준을 three(L = Iρ/(πd²))에 맞춘 값 */
const W_TO_CD = 1 / (4 * Math.PI);
const POOL = 8;

/** 조명 없는(구운) 재질의 최종 색 보정: 채도(saturation)·밝기(gain)·어두운 곳 띄움(lift) */
function gradeMaterial(material, { saturation = 1, gain = 1, lift = [0, 0, 0] }) {
  const f = (v) => Number(v).toFixed(4);
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `{
        float lum = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));
        outgoingLight = mix(vec3(lum), outgoingLight, ${f(saturation)}) * ${f(gain)} + vec3(${f(lift[0])}, ${f(lift[1])}, ${f(lift[2])});
      }
      #include <opaque_fragment>`,
    );
  };
  material.customProgramCacheKey = () => `grade-${saturation}-${gain}-${lift.join(',')}`;
}

const GLOW_MATERIALS = { M_QuestVeinMint: '#C4F7E4', M_QuestGlowPeach: '#FFE2C4' };
// 물 재질: 구운 색만으로는 단색 판이 되어 잔물결·하늘 비침·반짝임을 셰이더로 그린다
const WATER_MATERIALS = {
  M_LilacLagoon: { reflect: 0.78, ripple: 1.15, scale: 0.5, speed: 0.85, alpha: [0.55, 0.96], tint: [1.06, 1.0, 1.12], deep: 0.76, sparkle: 0.7 },
};

// 장면별 보정(파노라마 밝기·환경광·조명). 검수 스크린샷을 기준 렌더와 비교해 조정
export const LOOK = {
  workshop: { env: 0.7, lights: 1.0, exposure: 1.0, sun: 1.0, saturation: 1.45 },
  neighborhood: { env: 0.7, lights: 1.0, exposure: 1.0, sun: 1.0, saturation: 1.45 },
  nursery: { env: 0.7, lights: 1.0, exposure: 1.0, sun: 1.0, saturation: 1.45 },
  walkway: { env: 0.7, lights: 1.0, exposure: 1.0, sun: 1.0, saturation: 1.45 },
  overlook: { env: 0.7, lights: 1.0, exposure: 1.0, sun: 1.0, saturation: 1.45 },
  // 얼음 성운: 구운 색이 회청색으로 가라앉아 보여 채도·밝기를 올리고 라일락·민트빛을 살짝 더한다
  ice: {
    env: 0.7,
    lights: 1.0,
    exposure: 0.95,
    sun: 1.0,
    saturation: 1.45,
    grade: { saturation: 1.6, gain: 1.16, lift: [0.03, 0.02, 0.06], sky: { saturation: 1.45, gain: 1.1, lift: [0.02, 0.01, 0.05] } },
  },
  // 태양 정원 v3: 거리 안개(굽지 않고 실시간), 절벽 아래는 구름바다 파노라마로 스며들게, 잎 군락은 카메라 충돌에서 뺀다
  solar: {
    env: 0.6,
    lights: 1.0,
    exposure: 0.8,
    sun: 1.0,
    saturation: 1.2,
    fog: { color: '#E6C6E2', near: 25, far: 220 },
    cloudSea: { top: -0.6, bottom: -4.6 },
    rock: { mats: ['M_Sandstone'], amp: 0, shade: 0, grain: 0.1 },
    noCollide: /^(Patch|IslePlants|Foreground_Clump|SunSeedFlower_.*_Leaves)/,
  },
  // 황혼 합류지: 매끈하게 떨어지던 테라스·둔덕에 돌 질감(요철·굴곡 음영·잔 알갱이, src/engine/rock.js)
  twilight: {
    env: 0.7,
    lights: 1.0,
    exposure: 1.0,
    sun: 1.0,
    saturation: 1.45,
    rock: { mats: ['M_IvoryTerrace', 'M_IvoryTerraceSide', 'M_LilacBank', 'M_LilacBankUnder', 'M_LilacSoil'], amp: 0.05, shade: 0.12, grain: 0.14 },
  },
};

function loadJSON(url) {
  return fetch(url).then((r) => {
    if (!r.ok) throw new Error(`${url} ${r.status}`);
    return r.json();
  });
}

export class World {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.id = null;
    this.root = null;
    this.meta = null;
    this.grid = null;
    this.nav = {};
    this.colliders = [];
    this.meshByName = new Map();

    // 하늘: 톤매핑 없이 블렌더 렌더 색 그대로
    const skyGeo = new THREE.SphereGeometry(900, 64, 32);
    this.skyMat = new THREE.MeshBasicMaterial({ side: THREE.BackSide, depthWrite: false, toneMapped: false, fog: false });
    this.sky = new THREE.Mesh(skyGeo, this.skyMat);
    // 등장방형 가운데 = 블렌더 +Y = three -Z, 좌우 뒤집힘 보정
    this.sky.scale.x = -1;
    this.sky.rotation.y = -Math.PI / 2;
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);

    this.sun = new THREE.DirectionalLight(0xffffff, 0);
    this.sun.castShadow = false;
    this.scene.add(this.sun, this.sun.target);
    this.pool = Array.from({ length: POOL }, () => {
      const l = new THREE.PointLight(0xffffff, 0, 0, 2);
      this.scene.add(l);
      return l;
    });
    // 바닥이 밝은 파스텔이라 아래에서 올라오는 반사광이 크다(원본 렌더의 GI 대신)
    this.hemi = new THREE.HemisphereLight(0xece6ff, 0xe2d8f6, 0.8);
    this.scene.add(this.hemi);
    // 캐릭터 렌더의 Key 조명을 대신하는 카메라 쪽 보조광
    this.fill = new THREE.DirectionalLight(0xfff1e0, 0.9);
    this.scene.add(this.fill, this.fill.target);
    this.lights = [];
    this.poolTimer = 0;
    this.dynamic = new THREE.Group();
    this.scene.add(this.dynamic);
  }

  async load(id, onProgress = () => {}) {
    const [meta, gltf, pano] = await Promise.all([
      loadJSON(`${BASE}scenes/${id}.json`),
      gltfLoader.loadAsync(`${BASE}scenes/${id}.glb`, (e) => e.total && onProgress(e.loaded / e.total)),
      texLoader.loadAsync(`${BASE}scenes/${id}_pano.jpg`),
    ]);
    this.unload();
    this.id = id;
    this.meta = meta;
    this.grid = meta.grid ? decodeGrid(meta.grid) : null;
    this.nav = Object.fromEntries(Object.entries(meta.nav).map(([k, v]) => [k, { p: new THREE.Vector3(...v.p), dir: v.dir ? new THREE.Vector3(...v.dir) : null }]));
    const look = LOOK[id] ?? LOOK.walkway;
    this.look = look;

    pano.colorSpace = THREE.SRGBColorSpace;
    pano.mapping = THREE.EquirectangularReflectionMapping;
    this.skyMat.map = pano;
    // 장면별 색 보정(하늘도 같은 톤으로): 없으면 원래 셰이더
    if (look.grade) gradeMaterial(this.skyMat, look.grade.sky ?? look.grade);
    else {
      this.skyMat.onBeforeCompile = () => {};
      this.skyMat.customProgramCacheKey = () => 'sky-plain';
    }
    this.skyMat.needsUpdate = true;
    this.panoTex = pano;
    this.envRT = this.pmrem.fromEquirectangular(pano);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = look.env;
    this.scene.fog = look.fog ? new THREE.Fog(look.fog.color, look.fog.near, look.fog.far) : null;
    // PMREM(+X 가운데) ↔ 블렌더 파노라마(-Z 가운데) 맞춤
    this.scene.environmentRotation.set(0, Math.PI / 2, 0);

    this.root = gltf.scene;
    this.colliders = [];
    this.waterMats = [];
    this.meshByName.clear();
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      this.meshByName.set(o.name, o);
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (meta.baked) {
        // Cycles로 조명·발광·무늬를 굽고 블렌더 색 관리(AgX Punchy·노출)까지 적용한 표시 색:
        // 조명·톤매핑 없이 그대로 보여 주면 원본 렌더와 같은 색이 된다
        const display = !!meta.baked.display;
        const scale = display ? 1 : (meta.baked.scale ?? 4);
        o.material = mats.map((m) => {
          // 가는 발광 선(퀘스트 빛줄기·고리)은 정점이 적어 구운 색이 어두워지므로 발광색을 그대로 쓴다
          const water = WATER_MATERIALS[m.name];
          if (water) {
            const w = createWaterMaterial(pano, water);
            w.name = m.name;
            this.waterMats.push(w);
            o.renderOrder = 3;
            m.dispose();
            return w;
          }
          const glow = GLOW_MATERIALS[m.name];
          if (glow) {
            const b = new THREE.MeshBasicMaterial({ color: glow, toneMapped: false });
            b.name = m.name;
            b.userData.glow = new THREE.Color(glow);
            m.dispose();
            return b;
          }
          const b = new THREE.MeshBasicMaterial({
            vertexColors: true,
            toneMapped: !display,
            color: new THREE.Color(scale, scale, scale),
            transparent: m.transparent || m.opacity < 1,
            opacity: m.opacity,
            side: m.transparent || m.opacity < 1 ? THREE.DoubleSide : m.side,
            depthWrite: !(m.transparent || m.opacity < 1),
          });
          b.name = m.name;
          if (look.grade) gradeMaterial(b, look.grade);
          if (look.cloudSea) applyCloudSea(b, pano, look.cloudSea);
          if (look.rock?.mats.includes(m.name)) applyRock(b, look.rock);
          m.dispose();
          return b;
        });
        if (o.material.length === 1) o.material = o.material[0];
      }
      for (const m of meta.baked ? [] : mats) {
        // 원본은 AgX 'Punchy' 룩(채도·대비 강조)으로 렌더됐다. three의 AgX에는 룩이 없어 재질 채도로 맞춘다
        if (m.color && !m.userData.graded) {
          const hsl = {};
          m.color.getHSL(hsl);
          m.color.setHSL(hsl.h, Math.min(1, hsl.s * look.saturation), hsl.l);
          m.userData.graded = true;
        }
        if (m.transparent || m.opacity < 1) {
          m.depthWrite = false;
          m.side = THREE.DoubleSide;
        }
        if (m.emissiveIntensity !== undefined && m.emissive && m.emissive.getHex() !== 0) {
          // 블렌더 발광 세기는 톤매핑 뒤 너무 하얘지므로 부드럽게 줄인다
          m.emissiveIntensity = Math.min(m.emissiveIntensity, 3.5);
        }
      }
      // 큰 불투명 메시만 카메라 충돌에 쓴다
      const opaque = mats.every((m) => !m.transparent);
      o.geometry.computeBoundingSphere();
      // 퀘스트로 움직이는 조각(Quest_*)은 카메라 충돌에서 뺀다
      if (opaque && !o.name.startsWith('Quest_') && !look.noCollide?.test(o.parent?.name ?? '') && !look.noCollide?.test(o.name) && o.geometry.boundingSphere.radius * Math.max(...o.getWorldScale(new THREE.Vector3()).toArray()) > 1.2) {
        o.geometry.computeBoundsTree();
        this.colliders.push(o);
      }
    });
    this.scene.add(this.root);

    // 조명
    this.lights = meta.lights.map((l) => ({
      type: l.type,
      pos: new THREE.Vector3(...l.p),
      dir: new THREE.Vector3(...l.dir),
      color: new THREE.Color(...l.color),
      energy: l.energy,
    }));
    const suns = this.lights.filter((l) => l.type === 'SUN').sort((a, b) => b.energy - a.energy);
    if (suns[0]) {
      this.sun.color.copy(suns[0].color);
      this.sun.intensity = suns[0].energy * look.sun;
      this.sunDir = suns[0].dir.clone().normalize();
    } else {
      this.sun.intensity = 0;
      this.sunDir = new THREE.Vector3(0, -1, 0);
    }
    this.pointLights = this.lights.filter((l) => l.type !== 'SUN');
    // 물의 반짝임은 해(달)를 향하는 방향을 쓴다
    for (const w of this.waterMats) {
      const u = w.userData.waterUniforms;
      u.uSun.value.copy(this.sunDir).negate().normalize();
      u.uSunColor.value.copy(this.sun.intensity > 0 ? this.sun.color : new THREE.Color(1, 0.94, 0.86));
    }
    this.poolTimer = 0;
    this.renderer.toneMappingExposure = look.exposure;
    return this;
  }

  unload() {
    if (this.root) {
      this.scene.remove(this.root);
      this.root.traverse((o) => {
        if (o.isMesh) {
          o.geometry.disposeBoundsTree?.();
          o.geometry.dispose();
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
        }
      });
    }
    this.dynamic.clear();
    this.envRT?.dispose();
    this.panoTex?.dispose();
    this.waterMats = [];
    this.root = null;
  }

  /** 플레이어 가까운 조명만 조명 풀에 배정(셰이더 재컴파일 없이) */
  update(dt, focus) {
    for (const w of this.waterMats ?? []) w.userData.waterUniforms.uTime.value += dt;
    this.sky.position.copy(focus.camera);
    this.sun.position.copy(focus.target).addScaledVector(this.sunDir, -30);
    this.sun.target.position.copy(focus.target);
    this.fill.position.copy(focus.camera).add(new THREE.Vector3(0, 3, 0));
    this.fill.target.position.copy(focus.target);
    this.poolTimer -= dt;
    if (this.poolTimer > 0 || !this.pointLights) return;
    this.poolTimer = 0.25;
    const t = focus.target;
    const ranked = this.pointLights
      .map((l) => ({ l, score: l.energy / (1 + l.pos.distanceToSquared(t)) }))
      .sort((a, b) => b.score - a.score);
    this.pool.forEach((pl, i) => {
      const r = ranked[i];
      if (!r) {
        pl.intensity = 0;
        return;
      }
      pl.position.copy(r.l.pos);
      pl.color.copy(r.l.color);
      // 면광원은 반구로만 퍼지므로 절반 세기
      pl.intensity = r.l.energy * W_TO_CD * (r.l.type === 'AREA' ? 0.5 : 1) * this.look.lights;
    });
  }

  navPoint(name) {
    return this.nav[name]?.p.clone() ?? null;
  }
}
