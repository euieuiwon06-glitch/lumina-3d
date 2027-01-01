import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// 캐릭터·초상 파일 내용으로 만든 버전. 내용이 바뀌면 주소(?v=)가 바뀌어 브라우저가 옛 파일을 쓰지 않는다
const hash = createHash('sha256');
for (const dir of ['characters', 'portraits']) {
  for (const f of readdirSync(`public/assets/${dir}`).sort()) hash.update(f).update(readFileSync(`public/assets/${dir}/${f}`));
}

export default defineConfig({
  base: './',
  define: { __CHAR_V__: JSON.stringify(hash.digest('hex').slice(0, 10)) },
  server: { port: 5190 },
  build: { chunkSizeWarningLimit: 900 },
});
