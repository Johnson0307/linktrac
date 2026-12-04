const express = require('express');
const mongoose = require('mongoose');
const { createHash } = require('node:crypto');
const { authenticate } = require('../middlewares/authMiddleware');
const { authorize } = require('../middlewares/authorizationMiddleware');
const { permite } = require('../services/acessosCliente');
const Cliente = require('../models/Cliente');
const Veiculo = require('../models/Veiculo');
const Motorista = require('../models/Motorista');
const { Registro } = require('./modelos');
const { lerXml } = require('./nfeXml');
const { id, validar } = require('./validacao');
const schema = new mongoose.Schema({
  clienteId: { type: mongoose.Schema.Types.ObjectId, required: true }, chave: { type: String, required: true },
  estado: { type: String, enum: ['disponivel', 'roteirizada', 'cancelada'], required: true },
  dados: mongoose.Schema.Types.Mixed, hash: String, xml: { type: String, select: false },
  cancelamentoXml: { type: String, select: false }, paradaId: mongoose.Schema.Types.ObjectId,
  origem: String, recebidoPor: String, conferidoPor: String, conferidoEm: Date, canceladaEm: Date,
}, { timestamps: true });
schema.index({ clienteId: 1, chave: 1 }, { unique: true });
schema.index({ clienteId: 1, _id: -1 });
const Nota = mongoose.model('NotaEntradaPrime', schema);
function publica(nota) { const dado = nota?.toObject ? nota.toObject() : { ...nota }; delete dado.xml; delete dado.cancelamentoXml; delete dado.hash; return dado; }
const falhar = (status, mensagem) => { throw Object.assign(new Error(mensagem), { status }); };
const tratar = fn => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(e.code === 11000 ? 409 : e.status || 503).json({ sucesso: false, mensagem: e.code === 11000 ? 'Uma destas notas já entrou em roteirização. Atualize a lista.' : e.status ? e.message : 'Não foi possível concluir a operação de NF-e.' }); } };
const lerJson = express.json({ limit: '650kb' });
const limites = new Map();
function limitar(chave) {
  const agora = Date.now(), atual = limites.get(chave);
  if (atual && agora - atual.inicio < 60000) { if (atual.total++ >= 60) falhar(429, 'Aguarde um minuto para enviar mais notas.'); }
  else limites.set(chave, { inicio: agora, total: 1 });
  if (limites.size > 10000) limites.delete(limites.keys().next().value);
}
async function receber(clienteId, body, por) {
  limitar(String(clienteId));
  if (!body || typeof body.xml !== 'string' || typeof body.origem !== 'string' || !body.origem.trim() || body.origem.length > 100) falhar(400, 'Informe xml e origem (nome do sistema emissor).');
  const dados = lerXml(body.xml);
  const empresa = await Cliente.findById(clienteId).select('cnpj').lean();
  const cnpj = empresa?.cnpj?.replace(/\D/g, '');
  if (!cnpj || cnpj.length !== 14) falhar(409, 'Cadastre o CNPJ da empresa na Prime antes de receber notas.');
  if (!dados.documentos.includes(cnpj) && !(dados.tipo === 'cancelamento' && await Nota.exists({ clienteId, chave: dados.chave }))) falhar(403, 'A empresa precisa constar como emitente, destinatária, transportadora ou autorizada no XML.');
  delete dados.documentos;
  await Promise.all([Nota.init(), Registro.init()]);
  const hash = createHash('sha256').update(body.xml).digest('hex');
  const filtro = { clienteId, chave: dados.chave };
  if (dados.tipo === 'cancelamento') {
    await mongoose.connection.transaction(async session => {
      await Nota.updateOne(filtro, { $set: { estado: 'cancelada', canceladaEm: new Date(), cancelamentoXml: body.xml }, $setOnInsert: { origem: body.origem.trim(), recebidoPor: por } }, { upsert: true, session });
      await Registro.updateMany({ clienteId, tipo: 'cargas', 'dados.chaveNfe': dados.chave, 'dados.status': { $in: ['pendente', 'em_rota'] } }, { $set: { 'dados.status': 'cancelada', 'dados.cancelamentoNfe': true } }, { session });
    });
    return { dados: await Nota.findOne(filtro).lean(), repetida: false };
  }
  const atual = await Nota.findOne(filtro).lean();
  if (atual) {
    if (atual.estado === 'cancelada') return { dados: atual, repetida: true };
    if (atual.hash !== hash) falhar(409, 'Já existe outro XML para esta chave. O documento anterior foi preservado.');
    return { dados: atual, repetida: true };
  }
  try {
    return { dados: publica(await Nota.create({ ...filtro, dados, hash, xml: body.xml, estado: 'disponivel', origem: body.origem.trim(), recebidoPor: por })), repetida: false };
  } catch (e) {
    if (e.code !== 11000) throw e;
    const existente = await Nota.findOne(filtro).lean();
    if (existente?.hash === hash || existente?.estado === 'cancelada') return { dados: existente, repetida: true };
    throw e;
  }
}
const router = express.Router();
router.use(authenticate, authorize('admin', 'gestor'));
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  if (!permite(req.user.acessos, 'entregas', !['GET', 'HEAD'].includes(req.method))) return res.status(403).json({ sucesso: false, mensagem: 'Sem permissão para esta operação.' });
  next();
});
router.get('/', tratar(async (req, res) => {
  const { estado, busca, antes } = req.query;
  if (estado && !['disponivel', 'roteirizada', 'cancelada'].includes(estado) || antes && !id(antes) || busca !== undefined && (typeof busca !== 'string' || busca.length > 100)) falhar(400, 'Filtros inválidos.');
  const filtro = { clienteId: req.user.clienteId, ...(estado ? { estado } : {}), ...(antes ? { _id: { $lt: antes } } : {}) };
  if (busca?.trim()) { const re = new RegExp(busca.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); filtro.$or = ['chave', 'dados.numero', 'dados.emitente', 'dados.destinatario'].map(c => ({ [c]: re })); }
  const dados = await Nota.find(filtro).select('-hash').sort({ _id: -1 }).limit(51).lean();
  res.json({ sucesso: true, dados: dados.slice(0, 50), proximo: dados.length > 50 ? dados[49]._id : null });
}));
router.post('/receber', lerJson, tratar(async (req, res) => res.json({ sucesso: true, ...await receber(req.user.clienteId, req.body, String(req.user.id)) })));
router.get('/:id/xml', tratar(async (req, res) => {
  if (!id(req.params.id)) falhar(404, 'Nota não encontrada.');
  const nota = await Nota.findOne({ _id: req.params.id, clienteId: req.user.clienteId }).select('+xml +cancelamentoXml').lean();
  if (!nota) falhar(404, 'Nota não encontrada.');
  res.set('Content-Disposition', `attachment; filename="${nota.chave}.xml"`).set('X-Content-Type-Options', 'nosniff').type('application/xml').send(nota.xml || nota.cancelamentoXml);
}));
router.post('/roteirizar', tratar(async (req, res) => {
  const { notas, veiculoId, motoristaId } = req.body || {};
  if (!Array.isArray(notas) || !notas.length || notas.length > 50 || notas.some(n => !n || !id(n.id)) || new Set(notas.map(n => n.id)).size !== notas.length || !id(veiculoId) || motoristaId && !id(motoristaId)) falhar(400, 'Selecione de 1 a 50 notas e um veículo.');
  const clienteId = req.user.clienteId;
  if (!await Veiculo.exists({ _id: veiculoId, clienteId })) falhar(404, 'Veículo não encontrado.');
  if (motoristaId && !await Motorista.exists({ _id: motoristaId, clienteId, status: 'ativo' })) falhar(404, 'Motorista ativo não encontrado.');
  await Promise.all([Nota.init(), Registro.init()]);
  const criadas = await mongoose.connection.transaction(async session => {
    const registros = [];
    for (const item of notas) {
      const nota = await Nota.findOne({ _id: item.id, clienteId, estado: 'disponivel' }).session(session).lean();
      if (!nota?.dados) falhar(409, 'Uma nota foi cancelada, já roteirizada ou não pertence à empresa.');
      const { dados, erros } = validar('cargas', { codigo: nota.chave, chaveNfe: nota.chave, veiculoId, motoristaId,
        destinatario: nota.dados.destinatario, endereco: item.endereco, latitude: item.latitude, longitude: item.longitude, status: 'pendente' });
      if (erros.length) falhar(400, erros.join(' '));
      const [parada] = await Registro.create([{ clienteId, tipo: 'cargas', dados, criadoPor: req.user.email }], { session });
      const alteracao = await Nota.updateOne({ _id: nota._id, clienteId, estado: 'disponivel' }, { $set: { estado: 'roteirizada', paradaId: parada._id, conferidoPor: String(req.user.id), conferidoEm: new Date() } }, { session });
      if (alteracao.modifiedCount !== 1) falhar(409, 'Nota alterada por outro operador.');
      registros.push(parada);
    }
    return registros;
  });
  res.status(201).json({ sucesso: true, dados: criadas });
}));
module.exports = { router, Nota, receber, lerJson, tratar };
