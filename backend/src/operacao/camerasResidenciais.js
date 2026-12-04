const express = require('express');
const mongoose = require('mongoose');
const { randomBytes, createHash, timingSafeEqual } = require('node:crypto');
const { authenticate } = require('../middlewares/authMiddleware');
const { authorize } = require('../middlewares/authorizationMiddleware');
const { permite } = require('../services/acessosCliente');
const { escopoEmpresa } = require('../services/carteiraRevenda');
const Cliente = require('../models/Cliente');
const { id, horario } = require('./validacao');
const R = require('./cameraResidencialRegras');
const Oid = mongoose.Schema.Types.ObjectId;
const cameraSchema = new mongoose.Schema({ clienteId: { type: Oid, required: true }, nome: String, local: String, endereco: String, fabricante: String, modelo: String, ambiente: String, canal: Number, retencaoDias: Number, ativo: Boolean, tokenHash: { type: String, select: false }, transmissao: { type: String, select: false }, aoVivoConfigurado: { type: Boolean, default: false }, ultimaRecepcao: Date, revisao: { type: Number, default: 0 } }, { timestamps: true });
cameraSchema.index({ clienteId: 1, _id: -1 });
const Camera = mongoose.model('CameraResidencial', cameraSchema);
const eventoSchema = new mongoose.Schema({ clienteId: { type: Oid, required: true }, cameraId: { type: Oid, required: true }, mensagemId: String, tipo: { type: String, enum: R.tipos }, dataHora: Date, expiraEm: Date, recebidoPor: String, cienteEm: Date, cientePor: String, observacao: String, clipeRecebido: Boolean }, { timestamps: true });
eventoSchema.index({ clienteId: 1, cameraId: 1, mensagemId: 1 }, { unique: true });
eventoSchema.index({ clienteId: 1, dataHora: -1, _id: -1 });
eventoSchema.index({ expiraEm: 1 }, { expireAfterSeconds: 0 });
const Evento = mongoose.model('EventoCameraResidencial', eventoSchema);
const clipeSchema = new mongoose.Schema({ _id: Oid, clienteId: { type: Oid, required: true }, cameraId: Oid, bytes: Number, mime: String, hash: String, conteudo: { type: Buffer, select: false }, expiraEm: Date }, { timestamps: true });
clipeSchema.index({ clienteId: 1, expiraEm: 1 }); clipeSchema.index({ expiraEm: 1 }, { expireAfterSeconds: 0 });
const Clipe = mongoose.model('ClipeCameraResidencial', clipeSchema);
const Cota = mongoose.model('CotaCameraResidencial', new mongoose.Schema({ _id: Oid, revisao: Number }));
const auditSchema = new mongoose.Schema({ clienteId: Oid, cameraId: Oid, eventoId: Oid, acao: String, por: String, expiraEm: Date }, { timestamps: true });
auditSchema.index({ expiraEm: 1 }, { expireAfterSeconds: 0 }); auditSchema.index({ clienteId: 1, createdAt: -1 });
const Auditoria = mongoose.model('AuditoriaCameraResidencial', auditSchema);
const quotaBytes = () => { const mb = Number(process.env.CAMERAS_COTA_MB || 1024); return (Number.isInteger(mb) && mb > 0 && mb <= 10240 ? mb : 1024) * 1048576; };
const escopo = req => ({ clienteId: req.user.clienteId });
const ator = req => String(req.user.id);
const tratar = fn => async (req, res, next) => { try { await fn(req, res, next); } catch (e) { if (!res.headersSent) res.status(e.code === 11000 ? 409 : e.status || 503).json({ sucesso: false, mensagem: e.code === 11000 ? 'Evento já recebido ou alterado. Atualize a consulta.' : e.status ? e.message : 'Não foi possível concluir a operação de câmeras.' }); } };
function auditar(clienteId, cameraId, eventoId, acao, por, session) { return Auditoria.create([{ clienteId, cameraId, eventoId, acao, por, expiraEm: new Date(Date.now() + 180 * 86400000) }], session ? { session } : {}); }
async function obterCamera(clienteId, cameraId, campos) { if (!id(cameraId)) R.falhar('Câmera não encontrada.', 404); const c = await Camera.findOne({ _id: cameraId, clienteId }).select(campos || '').lean(); if (!c) R.falhar('Câmera não encontrada.', 404); return c; }
const limites = new Map();
function limitar(chave, maximo) { const t = Date.now(), atual = limites.get(chave); if (atual && t - atual.inicio < 60000) { if (atual.n++ >= maximo) R.falhar('Limite de envio atingido; tente novamente em um minuto.', 429); } else limites.set(chave, { inicio: t, n: 1 }); if (limites.size > 10000) limites.delete(limites.keys().next().value); }
async function eventoReceber(clienteId, cameraId, body, por) {
  const camera = await obterCamera(clienteId, cameraId);
  if (!camera.ativo) R.falhar('Câmera desativada.', 409);
  limitar('evento:' + cameraId, 60);
  const { mensagemId, tipo, dataHora } = body || {};
  if (typeof mensagemId !== 'string' || !/^[\w.:-]{1,100}$/.test(mensagemId) || !R.tipos.includes(tipo) || !horario(dataHora) || Date.parse(dataHora) > Date.now() + 300000 || Date.parse(dataHora) < Date.now() - 30 * 86400000) R.falhar('Informe mensagemId único, tipo válido e data/hora com fuso dos últimos 30 dias.');
  await Evento.init();
  const filtro = { clienteId, cameraId, mensagemId };
  const d = await Evento.findOneAndUpdate(filtro, { $setOnInsert: { tipo, dataHora: new Date(dataHora), expiraEm: new Date(Date.now() + 30 * 86400000), recebidoPor: por, clipeRecebido: false } }, { upsert: true, returnDocument: 'after' }).lean();
  if (d.tipo !== tipo || new Date(d.dataHora).getTime() !== Date.parse(dataHora)) R.falhar('Identificador já utilizado por outro evento.', 409);
  await Camera.updateOne({ _id: cameraId, clienteId, ativo: true }, { $max: { ultimaRecepcao: new Date() } });
  return d;
}
async function uso(clienteId, session) { const soma = await Clipe.aggregate([{ $match: { clienteId: new mongoose.Types.ObjectId(String(clienteId)), expiraEm: { $gt: new Date() } } }, { $group: { _id: null, bytes: { $sum: '$bytes' } } }]).session(session || null); return soma[0]?.bytes || 0; }
async function prepararCota(clienteId) {
  await Promise.all([Clipe.init(), Cota.init(), Auditoria.init()]);
  try { await Cota.updateOne({ _id: clienteId }, { $setOnInsert: { revisao: 0 } }, { upsert: true }); } catch (e) { if (e.code !== 11000) throw e; }
}
async function clipeReceber(clienteId, eventoId, cameraId, buffer, mime, por) {
  R.validarClipe(buffer, mime); limitar('clipe:' + cameraId, 6);
  if (!id(eventoId)) R.falhar('Evento não encontrado.', 404);
  await prepararCota(clienteId);
  const hash = createHash('sha256').update(buffer).digest('hex');
  return mongoose.connection.transaction(async session => {
    await Cota.updateOne({ _id: clienteId }, { $inc: { revisao: 1 } }, { session });
    const camera = await Camera.findOne({ _id: cameraId, clienteId, ativo: true }).session(session).lean();
    if (!camera) R.falhar('Câmera indisponível.', 409);
    const evento = await Evento.findOne({ _id: eventoId, clienteId, cameraId, expiraEm: { $gt: new Date() } }).session(session).lean();
    if (!evento) R.falhar('Evento não encontrado ou expirado.', 404);
    const existente = await Clipe.findOne({ _id: evento._id, clienteId }).session(session).lean();
    if (existente) { if (existente.hash === hash && existente.expiraEm > new Date()) return { id: existente._id, repetido: true, expiraEm: existente.expiraEm }; R.falhar('Já existe outro clipe para este evento.', 409); }
    if (evento.clipeRecebido) R.falhar('O clipe deste evento já expirou; não é possível prolongar sua retenção por reenvio.', 410);
    if (await uso(clienteId, session) + buffer.length > quotaBytes()) R.falhar('Cota de gravações da empresa atingida. Aguarde a retenção ou ajuste o armazenamento.', 409);
    const expiraEm = new Date(Math.min(Date.now() + camera.retencaoDias * 86400000, new Date(evento.expiraEm).getTime()));
    await Clipe.create([{ _id: evento._id, clienteId, cameraId, mime, bytes: buffer.length, conteudo: buffer, hash, expiraEm }], { session });
    await Evento.updateOne({ _id: evento._id, clienteId }, { $set: { clipeRecebido: true } }, { session });
    await auditar(clienteId, cameraId, evento._id, 'clipe_recebido', por, session);
    return { id: evento._id, expiraEm, repetido: false };
  });
}
const web = express.Router();
web.use(authenticate, authorize('admin', 'gestor', 'operador'));
web.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); const alterar = !['GET', 'HEAD'].includes(req.method); if (!permite(req.user.acessos, 'camerasResidenciais', alterar) || alterar && !['admin', 'gestor'].includes(req.user.role)) return res.status(403).json({ sucesso: false, mensagem: 'Acesso não liberado às câmeras residenciais.' }); next(); });
web.get('/', tratar(async (req, res) => {
  const cameras = await Camera.find(escopo(req)).sort({ _id: -1 }).limit(501).lean();
  res.json({ sucesso: true, dados: { cameras: cameras.slice(0, 500), limitado: cameras.length > 500, usoBytes: await uso(req.user.clienteId), cotaBytes: quotaBytes(), protecaoConfigurada: R.protecaoDisponivel(), tipos: R.tipos } });
}));
web.post('/', tratar(async (req, res) => {
  const dados = R.validarCamera(req.body), cameraId = new mongoose.Types.ObjectId(), token = randomBytes(32).toString('hex');
  const url = req.body.urlAoVivo ? R.urlAoVivo(req.body.urlAoVivo) : null;
  const camera = await Camera.create({ _id: cameraId, ...escopo(req), ...dados, tokenHash: createHash('sha256').update(token).digest('hex'), ...(url ? { transmissao: R.proteger(url, cameraId), aoVivoConfigurado: true } : {}) });
  await auditar(req.user.clienteId, cameraId, null, 'cadastro', ator(req));
  res.status(201).json({ sucesso: true, dados: { id: camera.id, token } });
}));
web.put('/:id', tratar(async (req, res) => {
  const camera = await obterCamera(req.user.clienteId, req.params.id);
  if (!Number.isInteger(req.body.revisao) || req.body.revisao !== camera.revisao) R.falhar('A câmera mudou. Atualize antes de salvar.', 409);
  const dados = R.validarCamera(req.body), set = { ...dados }, unset = {};
  if (req.body.removerTransmissao === true) { unset.transmissao = 1; set.aoVivoConfigurado = false; }
  else if (req.body.urlAoVivo) { set.transmissao = R.proteger(R.urlAoVivo(req.body.urlAoVivo), camera._id); set.aoVivoConfigurado = true; }
  await prepararCota(req.user.clienteId);
  await mongoose.connection.transaction(async session => {
    await Cota.updateOne({ _id: req.user.clienteId }, { $inc: { revisao: 1 } }, { session });
    const atualizado = await Camera.updateOne({ ...escopo(req), _id: camera._id, revisao: camera.revisao }, { $set: set, $inc: { revisao: 1 }, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { session });
    if (atualizado.modifiedCount !== 1) R.falhar('Cadastro alterado por outra pessoa.', 409);
    if (dados.retencaoDias < camera.retencaoDias) await Clipe.updateMany({ ...escopo(req), cameraId: camera._id }, [{ $set: { expiraEm: { $min: ['$expiraEm', { $add: ['$createdAt', dados.retencaoDias * 86400000] }] } } }], { session, updatePipeline: true });
    await auditar(req.user.clienteId, camera._id, null, 'alteracao', ator(req), session);
  });
  res.json({ sucesso: true });
}));
web.post('/:id/token', tratar(async (req, res) => {
  const camera = await obterCamera(req.user.clienteId, req.params.id), token = randomBytes(32).toString('hex');
  await Camera.updateOne({ ...escopo(req), _id: camera._id }, { $set: { tokenHash: createHash('sha256').update(token).digest('hex') }, $inc: { revisao: 1 } });
  await auditar(req.user.clienteId, camera._id, null, 'token_renovado', ator(req));
  res.json({ sucesso: true, dados: { id: camera._id, token } });
}));
web.get('/:id/ao-vivo', tratar(async (req, res) => {
  const camera = await obterCamera(req.user.clienteId, req.params.id, '+transmissao');
  if (!camera.ativo || !camera.transmissao) R.falhar('Configure uma transmissão HTTPS/HLS compatível para esta câmera.', 409);
  const url = R.revelar(camera.transmissao, camera._id);
  await auditar(req.user.clienteId, camera._id, null, 'visualizacao_ao_vivo', ator(req));
  res.json({ sucesso: true, dados: { url: R.urlAoVivo(url) } });
}));
web.get('/eventos/listar', tratar(async (req, res) => {
  const { cameraId, tipo, antes, eventoId } = req.query;
  if (cameraId && !id(cameraId) || tipo && !R.tipos.includes(tipo) || Boolean(antes) !== Boolean(eventoId) || antes && (!horario(antes) || !id(eventoId))) R.falhar('Filtros inválidos.');
  const filtro = { ...escopo(req), expiraEm: { $gt: new Date() }, ...(cameraId ? { cameraId } : {}), ...(tipo ? { tipo } : {}), ...(antes ? { $or: [{ dataHora: { $lt: new Date(antes) } }, { dataHora: new Date(antes), _id: { $lt: eventoId } }] } : {}) };
  const docs = await Evento.find(filtro).sort({ dataHora: -1, _id: -1 }).limit(51).lean();
  const clipes = await Clipe.find({ ...escopo(req), _id: { $in: docs.map(e => e._id) }, expiraEm: { $gt: new Date() } }).select('expiraEm bytes').lean();
  const dados = docs.slice(0, 50).map(e => ({ ...e, clipe: clipes.find(c => String(c._id) === String(e._id)) || null }));
  res.json({ sucesso: true, dados, proximo: docs.length > 50 ? { antes: docs[49].dataHora, eventoId: docs[49]._id } : null });
}));
web.post('/:id/eventos', express.json({ limit: '8kb' }), tratar(async (req, res) => res.status(201).json({ sucesso: true, dados: await eventoReceber(req.user.clienteId, req.params.id, req.body, ator(req)) })));
web.post('/eventos/:id/ciente', tratar(async (req, res) => {
  if (!id(req.params.id)) R.falhar('Evento não encontrado.', 404);
  const evento = await Evento.findOneAndUpdate({ ...escopo(req), _id: req.params.id, expiraEm: { $gt: new Date() }, cienteEm: { $exists: false } }, { $set: { cienteEm: new Date(), cientePor: ator(req), observacao: R.texto(req.body.observacao, 500, true) } }, { returnDocument: 'after' }).lean();
  if (!evento) R.falhar('Evento indisponível ou já conferido.', 409);
  await auditar(req.user.clienteId, evento.cameraId, evento._id, 'ciencia', ator(req));
  res.json({ sucesso: true });
}));
const lerClipe = express.raw({ type: ['video/mp4', 'video/webm'], limit: R.maxClipe });
web.post('/eventos/:id/clipe', lerClipe, tratar(async (req, res) => {
  if (!id(req.params.id)) R.falhar('Evento não encontrado.', 404);
  const e = await Evento.findOne({ ...escopo(req), _id: req.params.id }).select('cameraId').lean(); if (!e) R.falhar('Evento não encontrado.', 404);
  res.json({ sucesso: true, dados: await clipeReceber(req.user.clienteId, req.params.id, e.cameraId, req.body, req.get('Content-Type')?.split(';')[0], ator(req)) });
}));
web.get('/eventos/:id/clipe', tratar(async (req, res) => {
  if (!id(req.params.id)) R.falhar('Clipe não encontrado.', 404);
  const clipe = await Clipe.findOne({ ...escopo(req), _id: req.params.id, expiraEm: { $gt: new Date() } }).select('+conteudo').lean();
  if (!clipe) R.falhar('Clipe indisponível ou retenção encerrada.', 404);
  await auditar(req.user.clienteId, clipe.cameraId, clipe._id, 'visualizacao_clipe', ator(req));
  const conteudo = Buffer.isBuffer(clipe.conteudo) ? clipe.conteudo : Buffer.from(clipe.conteudo.value(true));
  res.set('Content-Type', clipe.mime).set('Content-Length', String(clipe.bytes)).set('X-Content-Type-Options', 'nosniff').set('Content-Disposition', `inline; filename="evento-${clipe._id}.${clipe.mime === 'video/mp4' ? 'mp4' : 'webm'}"`).send(conteudo);
}));
web.get('/auditoria/listar', tratar(async (req, res) => {
  if (!['admin', 'gestor'].includes(req.user.role)) R.falhar('Histórico restrito à gestão.', 403);
  const dados = await Auditoria.find({ ...escopo(req), expiraEm: { $gt: new Date() } }).sort({ _id: -1 }).limit(100).lean(); res.json({ sucesso: true, dados });
}));
const aparelho = express.Router();
aparelho.use(tratar(async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const cameraId = req.get('x-camera-id'), token = req.get('x-camera-token');
  if (!id(cameraId) || !/^[a-f\d]{64}$/.test(token || '')) R.falhar('Credencial de câmera inválida.', 401);
  const c = await Camera.findOne({ _id: cameraId, ativo: true }).select('+tokenHash').lean();
  const hash = createHash('sha256').update(token).digest();
  if (!c?.tokenHash || !timingSafeEqual(hash, Buffer.from(c.tokenHash, 'hex'))) R.falhar('Credencial de câmera inválida.', 401);
  const empresa = await Cliente.findById(c.clienteId).select('ativo acessos revendedoraId').lean(), escopo = await escopoEmpresa(empresa);
  if (!escopo || !permite(escopo.acessos, 'camerasResidenciais')) R.falhar('Integração de câmera indisponível.', 403);
  req.camera = c;
  next();
}));
aparelho.post('/eventos', express.json({ limit: '8kb' }), tratar(async (req, res) => res.status(201).json({ sucesso: true, dados: await eventoReceber(req.camera.clienteId, String(req.camera._id), req.body, 'gateway:' + req.camera._id) })));
aparelho.post('/eventos/:id/clipe', lerClipe, tratar(async (req, res) => res.json({ sucesso: true, dados: await clipeReceber(req.camera.clienteId, req.params.id, req.camera._id, req.body, req.get('Content-Type')?.split(';')[0], 'gateway:' + req.camera._id) })));
aparelho.post('/heartbeat', express.json({ limit: '1kb' }), tratar(async (req, res) => { limitar('heartbeat:' + req.camera._id, 12); await Camera.updateOne({ _id: req.camera._id, ativo: true }, { $max: { ultimaRecepcao: new Date() } }); res.json({ sucesso: true }); }));
aparelho.use((_req, res) => res.status(404).json({ sucesso: false, mensagem: 'Operação de câmera não encontrada.' }));
module.exports = { web, aparelho, Camera, Evento, Clipe, Auditoria, Cota, eventoReceber, clipeReceber, quotaBytes };
