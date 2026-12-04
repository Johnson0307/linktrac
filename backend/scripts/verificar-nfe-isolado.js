/* Banco temporário local, contas sintéticas e nenhum acesso a provedores externos. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const mongoose = require('mongoose');
const express = require('express');
const esperar = ms => new Promise(r => setTimeout(r, ms));
async function main() {
  const reserva = net.createServer().listen(0, '127.0.0.1'); await new Promise(r => reserva.once('listening', r));
  const porta = reserva.address().port; await new Promise(r => reserva.close(r));
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'prime-nfe-teste-'));
  const mongo = spawn('C:/Program Files/MongoDB/Server/8.2/bin/mongod.exe', ['--dbpath', pasta, '--port', String(porta), '--bind_ip', '127.0.0.1', '--replSet', 'conteiner_teste', '--logpath', path.join(pasta, 'mongo.log')], { windowsHide: true, stdio: 'ignore' });
  let inicial, servidor, n = 0;
  const ok = (cond, msg) => { assert.ok(cond, msg); n++; };
  try {
    const uri = `mongodb://127.0.0.1:${porta}/teste_conteiner`;
    for (let i = 0; i < 60; i++) { try { inicial = await mongoose.createConnection(uri + '?directConnection=true', { serverSelectionTimeoutMS: 200 }).asPromise(); break; } catch { await esperar(100); } }
    assert.ok(inicial);
    await inicial.db.admin().command({ replSetInitiate: { _id: 'conteiner_teste', members: [{ _id: 0, host: `127.0.0.1:${porta}` }] } });
    for (let i = 0; i < 100; i++) { if ((await inicial.db.admin().command({ hello: 1 })).isWritablePrimary) break; await esperar(100); }
    await inicial.close(); inicial = null; await mongoose.connect(uri + '?replicaSet=conteiner_teste&directConnection=true');

    const { router, Nota } = require('../src/operacao/notasEntrada');
    const { Registro } = require('../src/operacao/modelos');
    const { ChaveIntegracao } = require('../src/models/ChaveIntegracao');
    const Cliente = require('../src/models/Cliente'), Veiculo = require('../src/models/Veiculo');
    const { xml, cancelar, chave, cnpj } = require('../tests/fixtures/nfe');
    const crypto = require('node:crypto');
    const a = await Cliente.create({ nome: 'Empresa sintética', slug: 'nfe-a', cnpj });
    const b = await Cliente.create({ nome: 'Outra sintética', slug: 'nfe-b', cnpj: '98765432000198' });
    const c = await Cliente.create({ nome: 'Sem CNPJ', slug: 'nfe-c' });
    const v = await Veiculo.create({ clienteId: a._id, placa: 'NFE0A01', marca: 'Teste', modelo: 'Teste', ano: 2026, nomeCliente: 'Teste' });
    const vb = await Veiculo.create({ clienteId: b._id, placa: 'NFE0B01', marca: 'Teste', modelo: 'Teste', ano: 2026, nomeCliente: 'Teste' });
    const oid = () => String(new mongoose.Types.ObjectId());
    const users = { a: { id: oid(), clienteId: a._id, role: 'gestor', email: 'a@example.invalid', acessos: { entregas: 'configurar' } }, b: { id: oid(), clienteId: b._id, role: 'gestor' }, c: { id: oid(), clienteId: c._id, role: 'gestor' }, consulta: { id: oid(), clienteId: a._id, role: 'gestor', acessos: { entregas: 'consulta' } }, motorista: { id: oid(), clienteId: a._id, role: 'motorista' } };
    const secret = crypto.randomBytes(32).toString('hex');
    const k = await ChaveIntegracao.create({ clienteId: a._id, nome: 'Emissor teste', hash: crypto.createHash('sha256').update(secret).digest('hex'), permissoes: ['notas:receber'] });
    const token = `ltp_${k.id}_${secret}`;
    await Promise.all(Object.values(mongoose.models).map(m => m.init()));
    const app = express();
    app.use('/api/parceiros/v1', require('../src/routes/parceiroRoutes'));
    app.use(express.json({ limit: '650kb' }));
    app.use((req, res, next) => { req.user = users[req.get('x-test-user')]; next(); });
    app.use('/api/notas-entrada', router);
    servidor = app.listen(0, '127.0.0.1'); await new Promise(r => servidor.once('listening', r));
    async function pedir(rota, body, user = 'a', auth) {
      const resposta = await fetch(`http://127.0.0.1:${servidor.address().port}${rota}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'x-test-user': user, ...(auth ? { Authorization: 'Bearer ' + auth } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const raw = await resposta.text(); let data; try { data = JSON.parse(raw); } catch { data = { raw }; } return { status: resposta.status, ...data };
    }
    const web = (rota, body, user) => pedir('/api/notas-entrada' + rota, body, user);
    const enviar = (numero, user) => web('/receber', { origem: 'ERP teste', xml: xml(numero) }, user);
    ok((await web('/', undefined, 'visitante')).status === 401, 'Visitante negado');
    ok((await web('/', undefined, 'motorista')).status === 403, 'Motorista não vê documentos fiscais');
    ok((await enviar(1, 'consulta')).status === 403, 'Consulta não importa');
    ok((await enviar(1, 'c')).status === 409, 'Exige CNPJ');
    const nota = await enviar(1); ok(nota.status === 200, JSON.stringify(nota));
    ok((await enviar(1)).repetida === true, 'Reenvio idempotente');
    ok(await Nota.countDocuments({ clienteId: a._id }) === 1, 'Sem duplicação');
    ok((await web('/receber', { origem: 'ERP', xml: xml(1).replace('123.45', '999.99') })).status === 409, 'XML diferente não sobrescreve');
    ok((await web('/', undefined, 'b')).dados.length === 0, 'Lista privada');
    ok((await web('/' + nota.dados._id + '/xml', undefined, 'b')).status === 404, 'XML privado');
    ok((await web('/' + nota.dados._id + '/xml')).raw.includes('nfeProc'), 'Download do próprio XML');
    ok((await web('/?busca=Emitente')).dados.length === 1, 'Filtro textual');
    ok((await web('/?busca=%5B')).status === 200, 'Regex escapada');
    const rota = { notas: [{ id: nota.dados._id, endereco: 'Rua confirmada', latitude: -15.8, longitude: -47.9 }], veiculoId: String(v._id) };
    ok((await web('/roteirizar', rota, 'consulta')).status === 403, 'Consulta não cria rota');
    ok((await web('/roteirizar', { ...rota, veiculoId: String(vb._id) })).status === 404, 'Veículo privado');
    const tentativas = await Promise.all([web('/roteirizar', rota), web('/roteirizar', rota)]);
    ok(tentativas.filter(t => t.status === 201).length === 1, 'Confirmação concorrente cria uma única parada');
    ok(await Registro.countDocuments({ clienteId: a._id, tipo: 'cargas' }) === 1, 'Parada única');
    const parada = await Registro.findOne({ clienteId: a._id });
    ok(parada.dados.endereco === 'Rua confirmada' && parada.dados.chaveNfe === chave(1), 'Endereço conferido e chave na parada');
    const nota2 = await enviar(2), nota3 = await enviar(3);
    const ruim = await web('/roteirizar', { notas: [{ id: nota2.dados._id, endereco: 'Rua' }, { id: oid(), endereco: 'Rua' }], veiculoId: String(v._id) });
    ok(ruim.status === 409, 'Lote inválido negado');
    ok((await Nota.findById(nota2.dados._id)).estado === 'disponivel', 'Rollback da primeira nota do lote');
    ok(await Registro.countDocuments({ clienteId: a._id }) === 1, 'Lote não cria parada parcial');
    ok((await web('/receber', { origem: 'ERP', xml: cancelar(1) })).status === 200, 'Cancelamento recebido');
    ok((await Registro.findById(parada._id)).dados.status === 'cancelada', 'Parada aberta cancelada');
    ok((await enviar(1)).dados.estado === 'cancelada', 'Reenvio não reativa');
    await web('/receber', { origem: 'ERP', xml: cancelar(4) });
    ok((await enviar(4)).dados.estado === 'cancelada', 'Cancelamento antecipado preservado');
    const lote = await web('/roteirizar', { notas: [{ id: nota2.dados._id, endereco: 'Rua 2' }, { id: nota3.dados._id, endereco: 'Rua 3' }], veiculoId: String(v._id) });
    ok(lote.status === 201 && lote.dados.length === 2, 'Lote válido vinculado ao TMS');
    await Registro.updateOne({ _id: lote.dados[0]._id }, { $set: { 'dados.status': 'entregue' } });
    await web('/receber', { origem: 'ERP', xml: cancelar(2) });
    ok((await Registro.findById(lote.dados[0]._id)).dados.status === 'entregue', 'Entrega concluída preservada');
    const apiUrl = '/api/parceiros/v1/notas/receber';
    ok((await pedir(apiUrl, { origem: 'ERP', xml: xml(5) }, 'a')).status === 401, 'API exige chave');
    const apiOk = await pedir(apiUrl, { origem: 'ERP', xml: xml(5) }, 'a', token);
    ok(apiOk.status === 200, 'API recebe nota ' + JSON.stringify(apiOk));
    ok((await pedir(apiUrl, { origem: 'ERP', xml: xml(5) }, 'a', token)).repetida === true, 'API aceita repetição');
    await ChaveIntegracao.updateOne({ _id: k._id }, { $set: { permissoes: ['veiculos:ler'] } });
    ok((await pedir(apiUrl, { origem: 'ERP', xml: xml(6) }, 'a', token)).status === 403, 'Escopo específico exigido');
    await ChaveIntegracao.updateOne({ _id: k._id }, { $set: { permissoes: ['notas:receber'], revogadaEm: new Date() } });
    ok((await pedir(apiUrl, { origem: 'ERP', xml: xml(6) }, 'a', token)).status === 401, 'Revogação imediata');
    console.log('NFE_OK ' + n + ' verificações em banco temporário local.');
  } finally {
    if (servidor) await new Promise(r => servidor.close(r));
    await inicial?.close(); await mongoose.disconnect(); mongo.kill(); await esperar(700);
    const alvo = path.resolve(pasta), raiz = path.resolve(os.tmpdir()) + path.sep;
    assert.ok(alvo.startsWith(raiz) && path.basename(alvo).startsWith('prime-nfe-teste-'));
    fs.rmSync(alvo, { recursive: true, force: true });
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
