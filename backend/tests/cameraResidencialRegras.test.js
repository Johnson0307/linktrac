import { afterEach, expect, it } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), R = require('../src/operacao/cameraResidencialRegras');
const original = process.env.CAMERAS_CHAVE_CRIPTOGRAFIA;
afterEach(() => { if (original === undefined) delete process.env.CAMERAS_CHAVE_CRIPTOGRAFIA; else process.env.CAMERAS_CHAVE_CRIPTOGRAFIA = original; });
it('criptografa a transmissão e impede a troca entre câmeras', () => {
  process.env.CAMERAS_CHAVE_CRIPTOGRAFIA = 'ab'.repeat(32);
  const url = 'https://video.example/live.m3u8?assinatura=privada', c = R.proteger(url, 'camera-a');
  expect(c).not.toContain(url); expect(R.revelar(c, 'camera-a')).toBe(url);
  expect(() => R.revelar(c, 'camera-b')).toThrow();
  process.env.CAMERAS_CHAVE_CRIPTOGRAFIA = 'cd'.repeat(32); expect(() => R.revelar(c, 'camera-a')).toThrow();
});
it('não aceita transmissão sem proteção nem URL insegura', () => {
  delete process.env.CAMERAS_CHAVE_CRIPTOGRAFIA;
  expect(R.protecaoDisponivel()).toBe(false); expect(() => R.proteger('abc', 'a')).toThrow();
  for (const url of ['rtsp://camera/live', 'http://camera/live', 'https://u:senha@camera/live', 'javascript:alert(1)', 'https://camera/live#segredo']) expect(() => R.urlAoVivo(url)).toThrow();
  expect(R.urlAoVivo('https://video.example/live.m3u8')).toBe('https://video.example/live.m3u8');
});
it('valida contêiner, tipo e tamanho sem considerar extensão como prova', () => {
  const b = Buffer.alloc(40); b.write('ftyp', 4);
  expect(R.validarClipe(b, 'video/mp4')).toBe('video/mp4');
  expect(() => R.validarClipe(b, 'video/webm')).toThrow();
  expect(() => R.validarClipe(Buffer.from('<html>invalido</html>'), 'video/mp4')).toThrow();
  expect(() => R.validarClipe(Buffer.alloc(R.maxClipe + 1), 'video/mp4')).toThrow();
});
it('limita retenção e exige identificação do local', () => {
  const c = { nome: 'Portão', local: 'Casa', ambiente: 'externo', canal: 1, retencaoDias: 7, ativo: true };
  expect(R.validarCamera(c).retencaoDias).toBe(7);
  for (const d of [{ retencaoDias: 365 }, { canal: 0 }, { local: '' }, { ativo: 'true' }]) expect(() => R.validarCamera({ ...c, ...d })).toThrow();
});
