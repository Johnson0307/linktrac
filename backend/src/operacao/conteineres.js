const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const { createHash } = require('crypto');
const { authenticate } = require('../middlewares/authMiddleware');
const { authorize } = require('../middlewares/authorizationMiddleware');
const { permite } = require('../services/acessosCliente');
const Veiculo = require('../models/Veiculo');
const Motorista = require('../models/Motorista');
const Localizacao = require('../models/Localizacao');
const { planejar, localizar, pontoValido } = require('./roteirizacao');
const { otimizarFrota, montarViagens } = require('./conteinerRoteirizacao');
const { metrosEntre } = require('./telemetria');
const R = require('./conteinerRegras');
const { id } = require('./validacao');
const tipos = ['cliente', 'conteiner', 'ctr', 'envio', 'titulo', 'nota', 'contrato', 'chamado', 'config', 'resolucao', 'importacao'];
const schema = new mongoose.Schema({
  clienteId: { type: mongoose.Schema.Types.ObjectId, required: true }, tipo: { type: String, enum: tipos, required: true },
  chave: { type: String, required: true }, dados: { type: mongoose.Schema.Types.Mixed, required: true }, revisao: { type: Number, default: 0 },
}, { timestamps: true });
schema.index({ clienteId: 1, tipo: 1, chave: 1 }, { unique: true });
schema.index({ clienteId: 1, tipo: 1, createdAt: -1 });
schema.index({ clienteId: 1, 'dados.veiculoId': 1 }, { unique: true, partialFilterExpression: { tipo: 'envio', 'dados.estado': 'em_rota' } });
schema.index({ clienteId: 1, 'dados.motoristaId': 1 }, { unique: true, partialFilterExpression: { tipo: 'envio', 'dados.estado': 'em_rota' } });
const Registro = mongoose.model('ConteinerPrimeRegistro', schema);
const auditoriaSchema = new mongoose.Schema({ clienteId: mongoose.Schema.Types.ObjectId, registroId: mongoose.Schema.Types.ObjectId, tipo: String, acao: String, por: String, antes: mongoose.Schema.Types.Mixed, depois: mongoose.Schema.Types.Mixed }, { timestamps: true });
auditoriaSchema.index({ clienteId: 1, registroId: 1, createdAt: -1 });
const Auditoria = mongoose.model('ConteinerPrimeAuditoria', auditoriaSchema);
const anexoSchema = new mongoose.Schema({ clienteId: mongoose.Schema.Types.ObjectId, registroId: mongoose.Schema.Types.ObjectId, nome: String, mime: String, conteudo: { type: Buffer, select: false }, por: String }, { timestamps: true });
anexoSchema.index({ clienteId: 1, registroId: 1 });
const Anexo = mongoose.model('ConteinerPrimeAnexo', anexoSchema);
const escopo = req => ({ clienteId: req.user.clienteId });
const filtro = (req, tipo) => ({ ...escopo(req), tipo });
const resposta = (res, dados) => res.json({ sucesso: true, dados });
const tratar = fn => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try { await fn(req, res); } catch (e) {
    res.status(e.code === 11000 || e.name === 'VersionError' ? 409 : e.status || 503).json({ sucesso: false, mensagem: e.code === 11000 ? 'Número ou referência já cadastrado. Atualize a tela.' : e.status ? e.message : 'Não foi possível concluir a operação de contêineres.' });
  }
};
async function obter(req, tipo, codigo, session) {
  if (!id(codigo)) R.falhar('Registro não encontrado.', 404);
  const doc = await Registro.findOne({ ...filtro(req, tipo), _id: codigo }).session(session || null);
  if (!doc) R.falhar('Registro não encontrado.', 404);
  return doc;
}
async function gravar(req, doc, dados, acao, session) {
  const antes = doc.isNew ? null : doc.dados;
  if (doc.isNew) { doc.dados = dados; await doc.save({ session }); }
  else {
    const atualizado = await Registro.updateOne({ _id: doc._id, ...escopo(req), revisao: doc.revisao }, { $set: { dados }, $inc: { revisao: 1 } }, { session });
    if (atualizado.modifiedCount !== 1) R.falhar('Registro alterado por outra pessoa. Atualize a tela.', 409);
    doc.dados = dados; doc.revisao += 1;
  }
  await Auditoria.create([{ ...escopo(req), registroId: doc._id, tipo: doc.tipo, acao, por: req.user.nome, antes, depois: dados }], { session });
  return doc;
}
const novo = (req, tipo, chave) => new Registro({ ...escopo(req), tipo, chave, dados: {} });
const transacao = fn => mongoose.connection.transaction(fn);
router.use(authenticate, authorize('admin', 'gestor', 'operador', 'motorista'));
router.use((req, res, next) => {
  if (!permite(req.user.acessos, 'entregas', !['GET', 'HEAD'].includes(req.method) && !['/planejar', '/planejar-frota', '/localizar', '/importar/previa'].includes(req.path))) return res.status(403).json({ sucesso: false, mensagem: 'Função de contêineres não liberada.' });
  if (req.user.role === 'motorista' && req.path !== '/' && !/^\/(envios\/[a-f\d]{24}\/concluir|anexos\/[a-f\d]{24})$/.test(req.path)) return res.status(403).json({ sucesso: false, mensagem: 'Acesso restrito às suas tarefas.' });
  if (req.user.role === 'operador' && /\/(pagamentos|importar|documentos|config|cadastros)/.test(req.path) && req.method !== 'GET') return res.status(403).json({ sucesso: false, mensagem: 'Peça ao gestor para executar esta ação.' });
  next();
});
async function motoristaAtual(req) {
  if (req.user.role !== 'motorista') return null;
  const rows = await Motorista.find({ ...escopo(req), email: req.user.email, status: 'ativo' }).select('_id').limit(2).lean();
  if (rows.length !== 1) R.falhar('Peça ao gestor para conferir seu cadastro de motorista.', 403);
  return String(rows[0]._id);
}
router.get('/', tratar(async (req, res) => {
  const motoristaId = await motoristaAtual(req);
  let registros;
  if (motoristaId) {
    const envios = await Registro.find({ ...filtro(req, 'envio'), 'dados.motoristaId': motoristaId }).sort({ createdAt: -1 }).limit(100).lean();
    const ctrIds = envios.flatMap(e => e.dados.paradas.map(p => p.ctrId).filter(Boolean));
    registros = [...envios, ...await Registro.find({ ...filtro(req, 'ctr'), _id: { $in: ctrIds } }).limit(2000).lean()];
    registros = registros.map(r => ({ ...r, dados: r.tipo === 'ctr' ? { numero: r.dados.numero, endereco: r.dados.endereco, latitude: r.dados.latitude, longitude: r.dados.longitude, conteinerId: r.dados.conteinerId } : r.dados }));
  } else registros = await Registro.find({ ...escopo(req), tipo: { $nin: ['importacao', 'resolucao'] } }).sort({ createdAt: -1 }).limit(5001).lean();
  const limitado = registros.length > 5000; registros = registros.slice(0, 5000);
  const [veiculos, motoristas, posicoes, resolucoes, anexos] = motoristaId ? await Promise.all([
    Veiculo.find({ ...escopo(req), _id: { $in: registros.filter(r => r.tipo === 'envio').map(r => r.dados.veiculoId) } }).select('placa modelo').lean(),
    Motorista.find({ ...escopo(req), _id: motoristaId }).select('nome').lean(), Promise.resolve([]), Promise.resolve([]),
    Anexo.find({ ...escopo(req), registroId: { $in: registros.filter(r => r.tipo === 'ctr').map(r => r._id) } }).select('-conteudo').limit(5000).lean(),
  ]) : await Promise.all([
    Veiculo.find(escopo(req)).select('placa marca modelo ativo').limit(1000).lean(),
    Motorista.find({ ...escopo(req), status: 'ativo' }).select('nome').limit(1000).lean(),
    Localizacao.aggregate([{ $match: { veiculoId: { $in: await Veiculo.distinct('_id', escopo(req)) }, fonte: { $ne: 'simulado' }, status: { $ne: 'Sem sinal' } } }, { $sort: { dataHora: -1 } }, { $group: { _id: '$veiculoId', latitude: { $first: '$latitude' }, longitude: { $first: '$longitude' }, dataHora: { $first: '$dataHora' }, velocidade: { $first: '$velocidade' } } }]),
    Registro.find(filtro(req, 'resolucao')).select('chave').limit(5000).lean(),
    Anexo.find(escopo(req)).select('-conteudo').limit(5000).lean(),
  ]);
  if (!motoristaId && registros.find(r => r.tipo === 'config')?.dados.alertaParada) {
    const config = registros.find(r => r.tipo === 'config').dados;
    if (pontoValido(config)) for (const p of posicoes.slice(0, 100)) {
      if (Date.now() - new Date(p.dataHora).getTime() > 300000 || p.velocidade > 3) continue;
      const pontos = await Localizacao.find({ veiculoId: p._id, fonte: 'dispositivo', dataHora: { $gte: new Date(new Date(p.dataHora).getTime() - 15 * 60000) } }).select('latitude longitude velocidade dataHora').sort({ dataHora: -1 }).limit(100).lean();
      const parados = [];
      for (const q of pontos) { if (q.velocidade > 3 || metrosEntre(p, q) > 100) break; parados.push(q); }
      const inicio = parados.at(-1)?.dataHora;
      const lacuna = parados.some((q, i) => i > 0 && new Date(parados[i - 1].dataHora) - new Date(q.dataHora) > 180000);
      const proximos = registros.filter(r => r.tipo === 'ctr' && !r.dados.retiradoEm && !r.dados.canceladoEm && pontoValido(r.dados));
      if (inicio && !lacuna && new Date(p.dataHora) - new Date(inicio) >= 5 * 60000 && metrosEntre(p, config) > 200 && !proximos.some(c => metrosEntre(p, c.dados) <= 200)) {
        const janela = Math.floor(new Date(inicio).getTime() / 3600000);
        // Limita a ciência à janela horária e identifica explicitamente a evidência GPS.
        posicoes.find(v => String(v._id) === String(p._id)).alertaParada = { chave: 'parada:' + p._id + ':' + janela, mensagem: 'Veículo parado por pelo menos 5 minutos, fora da base e sem CTR em até 200 m. Conferir operação.', tipo: 'parada_sem_ctr', veiculoId: p._id, dataHora: p.dataHora };
      }
    }
  }
  const alertas = [];
  for (const p of posicoes) if (p.alertaParada) alertas.push(p.alertaParada);
  for (const r of registros.filter(r => r.tipo === 'ctr')) {
    const situacao = R.prazo(r.dados);
    if (['atencao', 'urgente', 'vencido', 'retirada_solicitada'].includes(situacao.situacao)) alertas.push({ chave: r._id + ':' + situacao.situacao, ctrId: r._id, tipo: situacao.situacao, mensagem: r.dados.numero + ' · ' + situacao.dias + ' dias · ' + situacao.situacao });
  }
  resposta(res, { registros, veiculos, motoristas, posicoes, anexos, limitado, alertas: alertas.filter(a => !resolucoes.some(r => r.chave === a.chave)), roteador: Boolean(process.env.TMS_OSRM_URL), geocodificador: Boolean(process.env.TMS_GEOCODIFICADOR_URL) });
}));
router.post('/cadastros/:tipo', tratar(async (req, res) => {
  const tipo = req.params.tipo;
  if (!['cliente', 'conteiner'].includes(tipo)) R.falhar('Cadastro inválido.');
  const dados = R.preparar(tipo, req.body);
  await Registro.init();
  resposta(res, await transacao(s => gravar(req, novo(req, tipo, tipo === 'conteiner' ? dados.numero : new mongoose.Types.ObjectId().toString()), tipo === 'conteiner' ? { ...dados, estado: 'na_base', carga: 'vazio' } : dados, 'cadastro', s)));
}));
router.put('/cadastros/:tipo/:id', tratar(async (req, res) => {
  if (!['cliente', 'conteiner'].includes(req.params.tipo)) R.falhar('Cadastro inválido.');
  const dados = R.preparar(req.params.tipo, req.body);
  resposta(res, await transacao(async s => {
    const doc = await obter(req, req.params.tipo, req.params.id, s);
    if (req.body.revisao !== doc.revisao) R.falhar('Atualize a tela antes de editar.', 409);
    if (doc.tipo === 'conteiner' && dados.numero !== doc.dados.numero) R.falhar('O número patrimonial é preservado. Altere a observação para registrar uma identificação adicional.');
    return gravar(req, doc, { ...doc.dados, ...dados }, 'edicao', s);
  }));
}));
router.put('/config', authorize('admin', 'gestor'), tratar(async (req, res) => {
  const dados = R.preparar('config', req.body);
  resposta(res, await transacao(async s => {
    const doc = await Registro.findOne(filtro(req, 'config')).session(s) || novo(req, 'config', 'empresa');
    return gravar(req, doc, dados, 'configuracao', s);
  }));
}));
router.post('/ctrs', tratar(async (req, res) => {
  const dados = R.preparar('ctr', req.body);
  resposta(res, await transacao(async s => {
    const conteiner = await obter(req, 'conteiner', dados.conteinerId, s), cliente = await obter(req, 'cliente', dados.clienteObraId, s);
    if (conteiner.dados.estado !== 'na_base' || !cliente.dados.ativo) R.falhar('O contêiner precisa estar na base e o cliente ativo.', 409);
    const ctr = await gravar(req, novo(req, 'ctr', dados.numero), { ...dados, clienteNome: cliente.dados.nome, conteinerNumero: conteiner.dados.numero }, 'abertura', s);
    await gravar(req, conteiner, { ...conteiner.dados, estado: 'a_entregar', ctrId: String(ctr._id) }, 'reservado_ctr', s);
    if (dados.valorCentavos) await gravar(req, novo(req, 'titulo', String(ctr._id)), { ctrId: String(ctr._id), numero: dados.numero, clienteObraId: dados.clienteObraId, clienteNome: cliente.dados.nome, valorCentavos: dados.valorCentavos, pagoCentavos: 0, vencimento: dados.vencimento, pagamentos: [] }, 'titulo_ctr', s);
    return ctr;
  }));
}));
async function movimentar(req, ctr, acao, s, referencias = {}) {
  const c = await obter(req, 'conteiner', ctr.dados.conteinerId, s), d = { ...ctr.dados }, agora = new Date().toISOString();
  if (d.canceladoEm || d.retiradoEm) R.falhar('Esta locação já está encerrada.', 409);
  if (!referencias.veiculoId && ['entregar', 'retirar'].includes(acao) && await Registro.exists({ ...filtro(req, 'envio'), 'dados.estado': 'em_rota', 'dados.paradas': { $elemMatch: { ctrId: String(ctr._id), concluidaEm: { $exists: false } } } }).session(s)) R.falhar('Conclua a parada na tela Envios para preservar a sequência.', 409);
  if (acao === 'solicitar_retirada') {
    if (!d.entregueEm || d.retiradaSolicitadaEm) R.falhar('A retirada já foi solicitada ou falta confirmar a entrega.', 409);
    d.retiradaSolicitadaEm = agora; c.dados = { ...c.dados, estado: 'retirada_solicitada' };
  } else if (acao === 'entregar') {
    if (d.entregueEm) R.falhar('Entrega já confirmada.', 409);
    d.entregueEm = agora; d.entreguePor = req.user.nome; d.veiculoEntregaId = referencias.veiculoId; d.motoristaEntregaId = referencias.motoristaId;
    c.dados = { ...c.dados, estado: 'na_rua', latitude: d.latitude, longitude: d.longitude };
  } else if (acao === 'retirar') {
    if (!d.entregueEm) R.falhar('Confirme primeiro a entrega.', 409);
    d.retiradoEm = agora; d.retiradoPor = req.user.nome; d.veiculoRetiradaId = referencias.veiculoId; d.motoristaRetiradaId = referencias.motoristaId;
    c.dados = { ...c.dados, estado: 'em_transito', carga: 'cheio' };
  } else if (acao === 'cancelar') {
    if (d.entregueEm || c.dados.estado === 'em_transito') R.falhar('Uma locação entregue ou em trânsito precisa ser concluída.');
    if (await Registro.exists({ ...filtro(req, 'envio'), 'dados.estado': 'em_rota', 'dados.paradas': { $elemMatch: { ctrId: String(ctr._id), concluidaEm: { $exists: false } } } }).session(s)) R.falhar('Existe despacho ativo para esta locação.', 409);
    const titulo = await Registro.findOne({ ...filtro(req, 'titulo'), 'dados.ctrId': String(ctr._id) }).session(s);
    if (titulo?.dados.pagoCentavos) R.falhar('Há pagamento registrado. Resolva com o gestor antes do cancelamento.');
    if (titulo) await gravar(req, titulo, { ...titulo.dados, canceladoEm: agora }, 'cancelamento_ctr', s);
    d.canceladoEm = agora; c.dados = { ...c.dados, estado: 'na_base', ctrId: null };
  } else R.falhar('Movimentação inválida.');
  // Recuperar os dados anteriores para manter auditoria completa.
  const novoEstado = c.dados; c.dados = (await obter(req, 'conteiner', c._id.toString(), s)).dados;
  await gravar(req, c, novoEstado, acao, s);
  return gravar(req, ctr, d, acao, s);
}
router.post('/ctrs/:id/acao', tratar(async (req, res) => {
  if (!['admin', 'gestor', 'operador'].includes(req.user.role)) R.falhar('Ação disponível para a central.', 403);
  resposta(res, await transacao(async s => movimentar(req, await obter(req, 'ctr', req.params.id, s), req.body.acao, s)));
}));
router.put('/ctrs/:id/local', tratar(async (req, res) => resposta(res, await transacao(async s => {
  const ctr = await obter(req, 'ctr', req.params.id, s);
  if (ctr.dados.canceladoEm || ctr.dados.retiradoEm) R.falhar('Locação encerrada.');
  const dados = { ...ctr.dados, endereco: R.texto(req.body.endereco, 400, true), ...R.local(req.body) };
  return gravar(req, ctr, dados, 'correcao_local', s);
}))));
router.put('/ctrs/:id/valor', authorize('admin', 'gestor'), tratar(async (req, res) => resposta(res, await transacao(async s => {
  const ctr = await obter(req, 'ctr', req.params.id, s), valorCentavos = R.centavos(req.body.valorCentavos), vencimento = R.data(req.body.vencimento);
  if (ctr.dados.canceladoEm || !valorCentavos || await Registro.exists({ ...filtro(req, 'titulo'), 'dados.ctrId': String(ctr._id) }).session(s)) R.falhar('Valor já lançado ou CTR cancelado.', 409);
  await gravar(req, novo(req, 'titulo', String(ctr._id)), { ctrId: String(ctr._id), numero: ctr.dados.numero, clienteObraId: ctr.dados.clienteObraId, clienteNome: ctr.dados.clienteNome, valorCentavos, pagoCentavos: 0, vencimento, pagamentos: [] }, 'titulo_ctr', s);
  return gravar(req, ctr, { ...ctr.dados, valorCentavos, vencimento }, 'valor_locacao', s);
}))));
router.post('/conteineres/:id/base', tratar(async (req, res) => resposta(res, await transacao(async s => {
  const c = await obter(req, 'conteiner', req.params.id, s);
  if (c.dados.estado !== 'em_transito') R.falhar('Confirme a retirada antes do retorno à base.');
  const ctr = c.dados.ctrId && await obter(req, 'ctr', c.dados.ctrId, s);
  if (ctr && !ctr.dados.retiradoEm) R.falhar('Há uma entrega ou retirada ainda em execução.', 409);
  if (ctr && await Registro.exists({ ...filtro(req, 'envio'), 'dados.estado': 'em_rota', 'dados.paradas': { $elemMatch: { acao: 'base', descarregarCtrIds: String(ctr._id), concluidaEm: { $exists: false } } } }).session(s)) R.falhar('Confirme a descarga pela sequência da rota em Envios.', 409);
  return gravar(req, c, { ...c.dados, estado: 'na_base', carga: 'vazio', ctrId: null, latitude: null, longitude: null }, 'descarga_e_base', s);
}))));
router.post('/localizar', tratar(async (req, res) => {
  const endereco = R.texto(req.body.endereco, 400, true);
  if (!process.env.TMS_GEOCODIFICADOR_URL) R.falhar('Geocodificador não configurado.', 503);
  resposta(res, await localizar(endereco));
}));
router.post('/planejar', tratar(async (req, res) => {
  const { ctrIds, origem, partida } = req.body;
  if (!Array.isArray(ctrIds) || !ctrIds.length || ctrIds.length > 20 || new Set(ctrIds).size !== ctrIds.length || !ctrIds.every(id) || !pontoValido(origem) || !Number.isFinite(Date.parse(partida))) R.falhar('Selecione até 20 CTRs, a origem e a partida.');
  const ctrs = await Registro.find({ ...filtro(req, 'ctr'), _id: { $in: ctrIds } }).lean();
  if (ctrs.length !== ctrIds.length || ctrs.some(c => !pontoValido(c.dados) || c.dados.retiradoEm || c.dados.canceladoEm)) R.falhar('Confira a localização e situação dos CTRs.');
  const plano = await planejar({ origem, partida, retornar: true, velocidadeMedia: 30, paradas: ctrs.map(c => ({ id: String(c._id), ...R.local(c.dados), destinatario: c.dados.clienteNome, endereco: c.dados.endereco, minutosServico: 10 })) });
  resposta(res, plano);
}));
router.post('/planejar-frota', tratar(async (req, res) => {
  const { ctrIds, veiculoIds, origem, partida, capacidade = 2 } = req.body;
  if (!Array.isArray(ctrIds) || !ctrIds.length || ctrIds.length > 100 || !ctrIds.every(id) || new Set(ctrIds).size !== ctrIds.length || !Array.isArray(veiculoIds) || !veiculoIds.length || veiculoIds.length > 20 || !veiculoIds.every(id) || new Set(veiculoIds).size !== veiculoIds.length || !pontoValido(origem) || !Number.isFinite(Date.parse(partida))) R.falhar('Confira tarefas, caminhões, base e partida.');
  const ctrs = await Registro.find({ ...filtro(req, 'ctr'), _id: { $in: ctrIds } }).lean();
  if (ctrs.length !== ctrIds.length || ctrs.some(c => !pontoValido(c.dados) || c.dados.retiradoEm || c.dados.canceladoEm || c.dados.entregueEm && !c.dados.retiradaSolicitadaEm)) R.falhar('Há tarefas indisponíveis, sem retirada solicitada ou sem coordenadas.');
  const veiculos = await Veiculo.find({ ...escopo(req), _id: { $in: veiculoIds }, ativo: true }).select('placa').lean();
  if (veiculos.length !== veiculoIds.length) R.falhar('Caminhão indisponível.');
  const envios = await Registro.find({ ...filtro(req, 'envio'), 'dados.estado': 'em_rota' }).select('dados').lean();
  const ocupados = envios.filter(e => veiculoIds.includes(e.dados.veiculoId));
  const vinculados = new Set(envios.flatMap(e => e.dados.paradas.filter(p => !p.concluidaEm).map(p => p.ctrId)));
  if (ctrIds.some(id => vinculados.has(id))) R.falhar('Uma tarefa já está em rota. Atualize a lista.', 409);
  const livres = veiculos.filter(v => !ocupados.some(e => e.dados.veiculoId === String(v._id))).map(v => ({ veiculoId: String(v._id), placa: v.placa }));
  const tarefas = ctrs.map(c => ({ id: String(c._id), ...R.local(c.dados), acao: c.dados.entregueEm ? 'retirar' : 'entregar', numero: c.dados.numero, conteinerNumero: c.dados.conteinerNumero, destinatario: c.dados.clienteNome, endereco: c.dados.endereco }));
  resposta(res, { ...await otimizarFrota({ tarefas, veiculos: livres, origem, capacidade, partida }), ocupados: ocupados.length });
}));
router.post('/envios', tratar(async (req, res) => {
  const { veiculoId, motoristaId, paradas, capacidade, origem } = req.body;
  if (capacidade !== undefined && (!Number.isInteger(capacidade) || capacidade < 1 || capacidade > 10 || !pontoValido(origem))) R.falhar('Confira capacidade e base do roteiro.');
  if (!id(veiculoId) || !id(motoristaId) || !Array.isArray(paradas) || !paradas.length || paradas.length > 20 || new Set(paradas.map(p => p.ctrId)).size !== paradas.length) R.falhar('Informe caminhão, motorista e até 20 paradas distintas.');
  resposta(res, await transacao(async s => {
    if (!(await Veiculo.exists({ ...escopo(req), _id: veiculoId, ativo: true }).session(s)) || !(await Motorista.exists({ ...escopo(req), _id: motoristaId, status: 'ativo' }).session(s))) R.falhar('Caminhão ou motorista indisponível.');
    // A escrita no veículo serializa despachos concorrentes sem alterar seus dados cadastrais.
    await Veiculo.updateOne({ ...escopo(req), _id: veiculoId }, { $inc: { __v: 1 } }, { session: s });
    await Motorista.updateOne({ ...escopo(req), _id: motoristaId }, { $inc: { __v: 1 } }, { session: s });
    if (await Registro.exists({ ...filtro(req, 'envio'), 'dados.estado': 'em_rota', $or: [{ 'dados.veiculoId': veiculoId }, { 'dados.motoristaId': motoristaId }] }).session(s)) R.falhar('Caminhão ou motorista já está em rota.', 409);
    const tarefas = [];
    for (const p of paradas) {
      const ctr = await obter(req, 'ctr', p.ctrId, s);
      if (!['entregar', 'retirar'].includes(p.acao) || ctr.dados.canceladoEm || ctr.dados.retiradoEm || (p.acao === 'entregar') === Boolean(ctr.dados.entregueEm)) R.falhar('Etapa incompatível com a situação do CTR.');
      if (await Registro.exists({ ...filtro(req, 'envio'), 'dados.estado': 'em_rota', 'dados.paradas': { $elemMatch: { ctrId: p.ctrId, concluidaEm: { $exists: false } } } }).session(s)) R.falhar('Já existe despacho para um dos CTRs.', 409);
      tarefas.push({ id: String(ctr._id), acao: p.acao, ...R.local(ctr.dados), endereco: ctr.dados.endereco });
      const c = await obter(req, 'conteiner', ctr.dados.conteinerId, s);
      await gravar(req, c, { ...c.dados, estado: p.acao === 'entregar' && capacidade === undefined ? 'em_transito' : c.dados.estado }, 'despacho', s);
    }
    return gravar(req, novo(req, 'envio', new mongoose.Types.ObjectId().toString()), { veiculoId, motoristaId, estado: 'em_rota', paradas: capacidade === undefined ? paradas.map(p => ({ ctrId: p.ctrId, acao: p.acao })) : montarViagens(tarefas, origem, capacidade, true).map(p => ({ ...p, ...(p.acao !== 'base' ? { ctrId: p.id } : {}) })), ...(capacidade === undefined ? {} : { capacidade, origem }), iniciadoEm: new Date().toISOString() }, 'despacho', s);
  }));
}));
router.post('/envios/:id/concluir', tratar(async (req, res) => {
  const motoristaId = await motoristaAtual(req);
  resposta(res, await transacao(async s => {
    const envio = await obter(req, 'envio', req.params.id, s);
    if (envio.dados.estado !== 'em_rota' || (motoristaId && envio.dados.motoristaId !== motoristaId)) R.falhar('Tarefa não disponível.', 403);
    const indice = envio.dados.paradas.findIndex(p => !p.concluidaEm);
    if (req.body.indice !== indice || indice < 0) R.falhar('Atualize a rota e conclua a próxima parada.', 409);
    const p = envio.dados.paradas[indice];
    if (p.acao === 'base') {
      for (const ctrId of p.descarregarCtrIds) {
        const ctr = await obter(req, 'ctr', ctrId, s), c = await obter(req, 'conteiner', ctr.dados.conteinerId, s);
        if (!ctr.dados.retiradoEm || c.dados.ctrId !== ctrId || c.dados.estado !== 'em_transito') R.falhar('Confira os contêineres a descarregar na base.', 409);
        await gravar(req, c, { ...c.dados, estado: 'na_base', carga: 'vazio', ctrId: null, latitude: null, longitude: null }, 'descarga_rota', s);
      }
      for (const ctrId of p.carregarCtrIds) {
        const ctr = await obter(req, 'ctr', ctrId, s), c = await obter(req, 'conteiner', ctr.dados.conteinerId, s);
        if (ctr.dados.entregueEm || ctr.dados.canceladoEm || c.dados.ctrId !== ctrId || c.dados.estado !== 'a_entregar') R.falhar('Confira os contêineres vazios reservados para carregar.', 409);
        await gravar(req, c, { ...c.dados, estado: 'em_transito', carga: 'vazio' }, 'carga_rota', s);
      }
    } else await movimentar(req, await obter(req, 'ctr', p.ctrId, s), p.acao, s, envio.dados);
    const paradas = envio.dados.paradas.map((p, i) => i === indice ? { ...p, concluidaEm: new Date().toISOString(), por: req.user.nome } : p);
    return gravar(req, envio, { ...envio.dados, paradas, estado: paradas.every(p => p.concluidaEm) ? 'concluido' : 'em_rota' }, 'conclusao_parada', s);
  }));
}));
async function registrarPagamento(req, titulo, b, s) {
  const referencia = R.texto(b.referencia, 100, true), dia = R.data(b.data);
  if ((titulo.dados.pagamentos || []).some(p => p.referencia === referencia)) R.falhar('Referência de pagamento já registrada.', 409);
  return gravar(req, titulo, { ...titulo.dados, pagoCentavos: R.pagamento(titulo.dados, b.valorCentavos), pagamentos: [...(titulo.dados.pagamentos || []), { referencia, data: dia, valorCentavos: b.valorCentavos, por: req.user.nome }] }, 'pagamento_manual', s);
}
router.post('/pagamentos/:id', authorize('admin', 'gestor'), tratar(async (req, res) => resposta(res, await transacao(async s => registrarPagamento(req, await obter(req, 'titulo', req.params.id, s), req.body, s)))));
router.post('/importar/:modo', authorize('admin', 'gestor'), express.json({ limit: '300kb' }), tratar(async (req, res) => {
  const linhas = R.lerCsv(req.body.csv);
  if (req.params.modo === 'previa') return resposta(res, linhas);
  if (req.params.modo !== 'confirmar') R.falhar('Importação inválida.');
  const chave = createHash('sha256').update(req.body.csv).digest('hex');
  resposta(res, await transacao(async s => {
    if (await Registro.exists({ ...filtro(req, 'importacao'), chave }).session(s)) R.falhar('Esta planilha já foi importada.', 409);
    for (const linha of linhas) {
      const titulo = await Registro.findOne({ ...filtro(req, 'titulo'), 'dados.numero': linha.titulo }).session(s);
      if (!titulo) R.falhar('Título não encontrado: ' + linha.titulo);
      await registrarPagamento(req, titulo, linha, s);
    }
    await gravar(req, novo(req, 'importacao', chave), { quantidade: linhas.length }, 'importacao_csv', s);
    return { importados: linhas.length };
  }));
}));
router.post('/documentos/:tipo', authorize('admin', 'gestor'), tratar(async (req, res) => {
  const { tipo } = req.params;
  if (!['nota', 'contrato'].includes(tipo)) R.falhar('Documento inválido.');
  resposta(res, await transacao(async s => {
    const ctr = await obter(req, 'ctr', req.body.ctrId, s);
    const cliente = await obter(req, 'cliente', ctr.dados.clienteObraId, s);
    const config = await Registro.findOne(filtro(req, 'config')).session(s);
    if (!config?.dados.razaoSocial || !config.dados.cnpj || !cliente.dados.documento) R.falhar('Preencha razão social, CNPJ da empresa e CPF/CNPJ do cliente.');
    const documento = { ctrId: String(ctr._id), ctr: ctr.dados, cliente: cliente.dados, empresa: config.dados, numero: R.texto(req.body.numero, 100, tipo === 'nota'), data: R.data(req.body.data), texto: tipo === 'contrato' ? R.texto(req.body.texto || config.dados.textoContrato, 20000, true) : '', natureza: tipo === 'nota' ? 'registro_manual_emissao_externa' : 'minuta_sem_assinatura' };
    return gravar(req, novo(req, tipo, tipo + ':' + (tipo === 'nota' ? documento.numero : new mongoose.Types.ObjectId().toString())), documento, 'registro_documento', s);
  }));
}));
router.post('/anexos/:id', express.json({ limit: '1500kb' }), tratar(async (req, res) => {
  if (!id(req.params.id)) R.falhar('Registro inválido.');
  const doc = await Registro.findOne({ ...escopo(req), _id: req.params.id, tipo: { $in: ['ctr', 'nota', 'contrato', 'chamado'] } });
  if (!doc) R.falhar('Registro não encontrado.', 404);
  if (req.user.role === 'motorista') {
    const motoristaId = await motoristaAtual(req);
    if (doc.tipo !== 'ctr' || !(await Registro.exists({ ...filtro(req, 'envio'), 'dados.motoristaId': motoristaId, 'dados.paradas.ctrId': String(doc._id) }))) R.falhar('Comprovante não autorizado.', 403);
  }
  const nome = R.texto(req.body.nome, 150, true), mime = req.body.mime, raw = req.body.base64;
  if (typeof raw !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(raw) || raw.length > 1400000 || !['image/jpeg', 'image/png', 'application/pdf', 'application/xml', 'text/xml'].includes(mime)) R.falhar('Envie JPEG, PNG, PDF ou XML de até 1 MB.');
  const bytes = Buffer.from(raw, 'base64');
  if (!bytes.length || bytes.length > 1048576) R.falhar('Arquivo inválido ou maior que 1 MB.');
  const assinatura = bytes.subarray(0, 8).toString('hex');
  if (mime === 'image/png' && assinatura !== '89504e470d0a1a0a' || mime === 'image/jpeg' && !assinatura.startsWith('ffd8ff') || mime === 'application/pdf' && !bytes.subarray(0, 5).equals(Buffer.from('%PDF-')) || mime.includes('xml') && !bytes.toString('utf8').trimStart().startsWith('<')) R.falhar('O conteúdo não corresponde ao tipo de arquivo.');
  resposta(res, await transacao(async s => {
    // Serializa o limite por registro; anexos são privados e baixados como arquivo.
    const bloqueado = await Registro.updateOne({ _id: doc._id, ...escopo(req), revisao: doc.revisao }, { $inc: { revisao: 1 } }, { session: s });
    if (!bloqueado.modifiedCount) R.falhar('Atualize a tela antes de anexar.', 409);
    if (await Anexo.countDocuments({ ...escopo(req), registroId: doc._id }).session(s) >= 5) R.falhar('Limite de 5 anexos por registro.');
    const [a] = await Anexo.create([{ ...escopo(req), registroId: doc._id, nome, mime, conteudo: bytes, por: req.user.nome }], { session: s });
    return { _id: a._id, nome };
  }));
}));
router.get('/anexos/:id', tratar(async (req, res) => {
  if (!id(req.params.id)) R.falhar('Anexo não encontrado.', 404);
  const a = await Anexo.findOne({ ...escopo(req), _id: req.params.id }).select('+conteudo');
  if (!a) R.falhar('Anexo não encontrado.', 404);
  if (req.user.role === 'motorista') {
    const motoristaId = await motoristaAtual(req);
    if (!(await Registro.exists({ ...filtro(req, 'envio'), 'dados.motoristaId': motoristaId, 'dados.paradas.ctrId': String(a.registroId) }))) R.falhar('Anexo não autorizado.', 403);
  }
  res.set('Content-Type', a.mime).set('X-Content-Type-Options', 'nosniff').set('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(a.nome)); res.send(a.conteudo);
}));
router.post('/chamados', tratar(async (req, res) => resposta(res, await transacao(s => gravar(req, novo(req, 'chamado', new mongoose.Types.ObjectId().toString()), { assunto: R.texto(req.body.assunto, 150, true), descricao: R.texto(req.body.descricao, 5000, true), estado: 'aberto', mensagens: [] }, 'abertura_chamado', s)))));
router.post('/chamados/:id/responder', authorize('admin', 'gestor'), tratar(async (req, res) => resposta(res, await transacao(async s => {
  const doc = await obter(req, 'chamado', req.params.id, s);
  if (!['aberto', 'em_atendimento', 'encerrado'].includes(req.body.estado)) R.falhar('Situação inválida.');
  return gravar(req, doc, { ...doc.dados, estado: req.body.estado, mensagens: [...doc.dados.mensagens, { texto: R.texto(req.body.texto, 2000, true), por: req.user.nome, em: new Date().toISOString() }] }, 'resposta_chamado', s);
}))));
router.post('/alertas/resolver', tratar(async (req, res) => {
  const chave = R.texto(req.body.chave, 100, true);
  const [ctrId, tipo] = chave.split(':');
  if (ctrId === 'parada') {
    const [, veiculoId, janela] = chave.split(':');
    if (!id(veiculoId) || !/^\d+$/.test(janela || '') || !(await Veiculo.exists({ ...escopo(req), _id: veiculoId }))) R.falhar('Alerta inválido.');
  } else {
    if (!['atencao', 'urgente', 'vencido', 'retirada_solicitada'].includes(tipo)) R.falhar('Alerta inválido.');
    await obter(req, 'ctr', ctrId);
  }
  resposta(res, await transacao(async s => {
    const doc = await Registro.findOne({ ...filtro(req, 'resolucao'), chave }).session(s) || novo(req, 'resolucao', chave);
    return gravar(req, doc, { observacao: R.texto(req.body.observacao, 1000, true), por: req.user.nome }, 'ciencia_alerta', s);
  }));
}));
router.get('/historico/:id', tratar(async (req, res) => {
  if (!id(req.params.id)) R.falhar('Registro não encontrado.', 404);
  resposta(res, await Auditoria.find({ ...escopo(req), registroId: req.params.id }).sort({ createdAt: -1 }).limit(200).lean());
}));
module.exports = { router, Registro, Auditoria, Anexo, movimentar };
