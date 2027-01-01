/** 캐릭터·초상 버전(vite.config.js) */
export const CHAR_V = typeof __CHAR_V__ === 'undefined' ? '' : `?v=${__CHAR_V__}`;

export function assetUrl(path) {
  return `${import.meta.env?.BASE_URL ?? './'}assets/${path}`;
}
