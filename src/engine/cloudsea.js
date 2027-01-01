// 구름바다에 잠기는 절벽: 낮은 곳일수록 같은 방향의 파노라마(부피 구름 렌더) 색으로 바꿔,
// 땅 모델의 잘린 밑동 대신 구름 속으로 스며든 것처럼 보이게 한다. 투명 처리가 아니라 정렬 문제가 없다.

const f = (v) => Number(v).toFixed(4);

/**
 * @param {THREE.Material} material  구운 재질(MeshBasicMaterial)
 * @param {THREE.Texture} pano       장면 파노라마(가운데 = three -Z)
 * @param {{top:number, bottom:number}} spec  스며들기 시작하는 높이 · 완전히 잠기는 높이(m)
 */
export function applyCloudSea(material, pano, { top, bottom }) {
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey?.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer);
    shader.uniforms.uCloudPano = { value: pano };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCloudWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvCloudWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCloudWorld;\nuniform sampler2D uCloudPano;')
      .replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
        {
          vec3 p = vCloudWorld;
          float wob = sin(p.x * 0.9 + sin(p.z * 0.6) * 1.3) * 0.45 + sin(p.z * 1.3 - p.x * 0.5) * 0.3;
          float k = smoothstep(${f(top)}, ${f(bottom)}, p.y + wob);
          if (k > 0.0) {
            vec3 d = normalize(p - cameraPosition);
            vec2 uv = vec2(0.5 + atan(d.x, -d.z) * 0.15915494, 0.5 + asin(clamp(d.y, -1.0, 1.0)) * 0.31830989);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, linearToOutputTexel(textureLod(uCloudPano, uv, 1.0)).rgb, k);
          }
        }`,
      );
  };
  material.customProgramCacheKey = () => `${prevKey?.() ?? ''}|cloudsea-${top}-${bottom}`;
}
