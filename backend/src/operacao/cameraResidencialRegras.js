const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const falhar = (mensagem, status = 400) => { throw Object.assign(new Error(mensagem), { status }); };
const tipos = ['movimento', 'pessoa', 'veiculo', 'intrusao', 'adulteracao', 'offline', 'manual', 'outro'];
const maxClipe = 10 * 1024 * 1024;
function texto(v, max, obrigatorio = false) {
  if (v == null && !obrigatorio) return '';
  if (typeof v !== 'string' || v.length > max || obrigatorio && !v.trim()) falhar('Confira os campos obrigatórios e seus tamanhos.');
  return v.trim();
}
function validarCamera(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) falhar('Dados inválidos.');
  if (!Number.isInteger(b.retencaoDias) || b.retencaoDias < 1 || b.retencaoDias > 30 || !Number.isInteger(b.canal) || b.canal < 1 || b.canal > 64 || typeof b.ativo !== 'boolean' || !['interno', 'externo'].includes(b.ambiente)) falhar('Informe canal de 1 a 64, ambiente e retenção de 1 a 30 dias.');
  return { nome: texto(b.nome, 100, true), local: texto(b.local, 150, true), endereco: texto(b.endereco, 400), fabricante: texto(b.fabricante, 100), modelo: texto(b.modelo, 100), ambiente: b.ambiente, canal: b.canal, retencaoDias: b.retencaoDias, ativo: b.ativo };
}
function urlAoVivo(v) {
  if (typeof v !== 'string' || v.length > 2048) falhar('Informe uma URL HTTPS de transmissão HLS, sem usuário e senha embutidos.');
  let url; try { url = new URL(v); } catch { falhar('URL de transmissão inválida.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) falhar('Use HTTPS sem usuário/senha ou fragmento. RTSP/ONVIF precisam de um gateway de vídeo.');
  return url.href;
}
function chave() { const v = process.env.CAMERAS_CHAVE_CRIPTOGRAFIA; if (!/^[a-f\d]{64}$/i.test(v || '')) falhar('A proteção de transmissão precisa ser configurada no servidor.', 503); return Buffer.from(v, 'hex'); }
function protecaoDisponivel() { try { chave(); return true; } catch { return false; } }
function proteger(v, cameraId) { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', chave(), iv); c.setAAD(Buffer.from('camera-residencial:' + cameraId)); return Buffer.concat([iv, c.update(v, 'utf8'), c.final(), c.getAuthTag()]).toString('base64'); }
function revelar(v, cameraId) { const b = Buffer.from(v, 'base64'), c = createDecipheriv('aes-256-gcm', chave(), b.subarray(0, 12)); c.setAAD(Buffer.from('camera-residencial:' + cameraId)); c.setAuthTag(b.subarray(-16)); return Buffer.concat([c.update(b.subarray(12, -16)), c.final()]).toString('utf8'); }
function validarClipe(buffer, mime) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16 || buffer.length > maxClipe) falhar('Envie um clipe MP4 ou WebM de até 10 MB.');
  const mp4 = mime === 'video/mp4' && buffer.toString('ascii', 4, 8) === 'ftyp';
  const webm = mime === 'video/webm' && buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (!mp4 && !webm) falhar('Formato incompatível. Use arquivo MP4 ou WebM, sem renomear outro tipo de arquivo.');
  return mime;
}
module.exports = { falhar, tipos, maxClipe, texto, validarCamera, urlAoVivo, proteger, revelar, protecaoDisponivel, validarClipe };
