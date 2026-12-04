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
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'prime-conteiner-teste-'));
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
    const { router, Registro, Auditoria } = require('../src/operacao/conteineres');
    const Veiculo = require('../src/models/Veiculo'), Motorista = require('../src/models/Motorista');
    await Promise.all(Object.values(mongoose.models).map(m => m.init()));
    const oid = () => String(new mongoose.Types.ObjectId()), empresaA = oid(), empresaB = oid();
    const motorista = await Motorista.create({ clienteId: empresaA, nome: 'Motorista teste', email: 'motorista@example.invalid', cpf: '11144477735', cnh: '12345678901', categoriaCnh: 'D', validadeCnh: '2030-01-01' });
    const veiculo = await Veiculo.create({ clienteId: empresaA, placa: 'TST0A01', marca: 'Teste', modelo: 'Teste', ano: 2026, nomeCliente: 'Teste' });
    const users = { a: { id: oid(), clienteId: empresaA, role: 'gestor', nome: 'GESTOR TESTE', acessos: { entregas: 'configurar' } }, b: { id: oid(), clienteId: empresaB, role: 'gestor', nome: 'OUTRO', acessos: { entregas: 'configurar' } }, consulta: { id: oid(), clienteId: empresaA, role: 'gestor', acessos: { entregas: 'consulta' } }, motorista: { id: oid(), clienteId: empresaA, role: 'motorista', email: motorista.email, nome: 'MOTORISTA', acessos: { entregas: 'configurar' } } };
    const app = express(); app.use(express.json({ limit: '1500kb' })); app.use((req, res, next) => { req.user = users[req.get('x-test-user')]; next(); }); app.use('/api/conteineres', router);
    servidor = app.listen(0, '127.0.0.1'); await new Promise(r => servidor.once('listening', r));
    const pedir = async (url, body, user = 'a', method = body === undefined ? 'GET' : 'POST') => {
      const res = await fetch(`http://127.0.0.1:${servidor.address().port}/api/conteineres${url}`, { method, headers: { 'Content-Type': 'application/json', 'x-test-user': user }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const texto = await res.text(); let dados; try { dados = JSON.parse(texto); } catch { dados = { raw: texto }; }
      return { status: res.status, ...dados };
    };
    ok((await pedir('/', undefined, 'inexistente')).status === 401, 'Visitante sem acesso');
    ok((await pedir('/cadastros/cliente', { nome: 'Negado' }, 'consulta')).status === 403, 'Consulta não altera');
    const cliente = await pedir('/cadastros/cliente', { nome: 'Cliente sintético', documento: '11144477735' }); ok(cliente.status === 200, JSON.stringify(cliente));
    const c = await pedir('/cadastros/conteiner', { numero: 'CT-01', capacidadeM3: 5 }); ok(c.status === 200, JSON.stringify(c));
    ok((await pedir('/cadastros/conteiner', { numero: 'CT-01', capacidadeM3: 5 })).status === 409, 'Número único');
    ok((await pedir('/cadastros/conteiner', { numero: 'CT-01', capacidadeM3: 5 }, 'b')).status === 200, 'Mesma numeração em outra empresa permitida');
    const ctrBody = { numero: 'CTR-01', conteinerId: c.dados._id, clienteObraId: cliente.dados._id, endereco: 'Endereço de teste', latitude: -15.8, longitude: -47.9, valorCentavos: 40000, prazoDias: 30, vencimento: '2026-12-04' };
    ok((await pedir('/ctrs', ctrBody, 'b')).status === 404, 'Outra empresa não usa patrimônio');
    const ctr = await pedir('/ctrs', ctrBody); ok(ctr.status === 200, JSON.stringify(ctr));
    ok((await pedir('/ctrs', { ...ctrBody, numero: 'CTR-02' })).status === 409, 'Contêiner reservado não é alugado duas vezes');
    const retiradaAntes = await pedir('/ctrs/' + ctr.dados._id + '/acao', { acao: 'retirar' });
    ok([400, 409].includes(retiradaAntes.status), 'Retirada antes de entrega recusada ' + JSON.stringify(retiradaAntes));
    ok((await pedir('/ctrs/' + ctr.dados._id + '/acao', { acao: 'entregar' }, 'b')).status === 404, 'Ações isoladas por empresa');
    let estado = (await pedir('/')).dados; const titulo = estado.registros.find(r => r.tipo === 'titulo');
    ok(titulo.dados.valorCentavos === 40000, 'Título gerado uma única vez');
    ok((await pedir('/pagamentos/' + titulo._id, { referencia: 'P1', data: '2026-12-04', valorCentavos: 50000 })).status === 400, 'Não permite pagar acima do saldo');
    ok((await pedir('/pagamentos/' + titulo._id, { referencia: 'P1', data: '2026-12-04', valorCentavos: 10000 })).status === 200, 'Pagamento parcial aceito');
    ok((await pedir('/pagamentos/' + titulo._id, { referencia: 'P1', data: '2026-12-04', valorCentavos: 10000 })).status === 409, 'Pagamento repetido recusado');
    const csv = 'referencia;titulo;data;valor\nP2;CTR-01;2026-12-04;100,00\nP3;INEXISTENTE;2026-12-04;100,00';
    ok((await pedir('/importar/confirmar', { csv })).status === 400, 'CSV com título inexistente recusado');
    ok((await Registro.findById(titulo._id)).dados.pagoCentavos === 10000, 'Importação inválida não aplica baixa parcial');
    const csvValido = 'referencia;titulo;data;valor\nP2;CTR-01;2026-12-04;300,00';
    ok((await pedir('/importar/confirmar', { csv: csvValido })).status === 200, 'CSV válido importa');
    ok((await pedir('/importar/confirmar', { csv: csvValido })).status === 409, 'CSV repetido recusado');
    const envioBody = { veiculoId: String(veiculo._id), motoristaId: String(motorista._id), paradas: [{ ctrId: ctr.dados._id, acao: 'entregar' }] };
    const envios = await Promise.all([pedir('/envios', envioBody), pedir('/envios', envioBody)]); ok(envios.filter(r => r.status === 200).length === 1, 'Despachos concorrentes não duplicam');
    const envio = envios.find(r => r.status === 200);
    ok((await pedir('/ctrs/' + ctr.dados._id + '/acao', { acao: 'entregar' })).status === 409, 'Central não quebra rota em execução');
    ok((await pedir('/envios/' + envio.dados._id + '/concluir', { indice: 0 }, 'b')).status === 404, 'Envio privado');
    ok((await pedir('/envios/' + envio.dados._id + '/concluir', { indice: 1 }, 'motorista')).status === 409, 'Sequência obrigatória');
    ok((await pedir('/envios/' + envio.dados._id + '/concluir', { indice: 0 }, 'motorista')).status === 200, 'Motorista conclui entrega');
    const visaoMotorista = await pedir('/', undefined, 'motorista'); ok(!JSON.stringify(visaoMotorista).includes('valorCentavos'), 'Motorista não recebe financeiro');
    ok((await pedir('/ctrs/' + ctr.dados._id + '/acao', { acao: 'solicitar_retirada' })).status === 200, 'Solicita retirada');
    ok((await pedir('/ctrs/' + ctr.dados._id + '/acao', { acao: 'retirar' })).status === 200, 'Confirma retirada');
    ok((await pedir('/conteineres/' + c.dados._id + '/base', {})).status === 200, 'Descarga e retorno à base');
    const ctr2 = await pedir('/ctrs', { ...ctrBody, numero: 'CTR-02' }); ok(ctr2.status === 200, 'Mesmo patrimônio pode ter nova locação');
    ok((await pedir('/ctrs/' + ctr.dados._id + '/acao', { acao: 'retirar' })).status === 409, 'CTR antigo não altera nova locação');
    const config = { razaoSocial: 'EMPRESA TESTE', cnpj: '00000000000000', textoContrato: 'Cláusula de teste', latitude: -15.8, longitude: -47.9 };
    ok((await pedir('/config', config, 'a', 'PUT')).status === 200, 'Configuração salva');
    delete process.env.TMS_OSRM_URL;
    const planejamento = await pedir('/planejar-frota', { ctrIds: [ctr2.dados._id], veiculoIds: [String(veiculo._id)], origem: { latitude: -15.8, longitude: -47.9 }, partida: new Date().toISOString() });
    ok(planejamento.status === 200 && planejamento.dados.rotas.length === 1 && planejamento.dados.rotas[0].plano.porRuas === false, 'Plano sem provedor declara linha reta');
    ok((await pedir('/planejar-frota', { ctrIds: [ctr2.dados._id], veiculoIds: [String(veiculo._id)], origem: { latitude: -15.8, longitude: -47.9 }, partida: new Date().toISOString() }, 'b')).status === 400, 'Plano de outra empresa recusado');
    ok((await pedir('/ctrs/' + ctr2.dados._id + '/local', { endereco: 'Local atualizado', latitude: -15.82, longitude: -47.91 }, 'a', 'PUT')).status === 200, 'Correção de local preserva CTR');
    const Localizacao = require('../src/models/Localizacao');
    await Localizacao.create([7, 5, 3, 1].map(min => ({ veiculoId: veiculo._id, latitude: -16, longitude: -48, velocidade: 0, fonte: 'dispositivo', status: 'Parado', dataHora: new Date(Date.now() - min * 60000) })));
    ok(!(await pedir('/')).dados.alertas.some(a => a.tipo === 'parada_sem_ctr'), 'Regra de parada começa desligada');
    await pedir('/config', { ...config, alertaParada: true }, 'a', 'PUT');
    const alerta = (await pedir('/')).dados.alertas.find(a => a.tipo === 'parada_sem_ctr');
    ok(Boolean(alerta), 'GPS recente contínuo fora dos CTRs gera indicação');
    ok((await pedir('/alertas/resolver', { chave: alerta.chave, observacao: 'Conferido no teste' })).status === 200, 'Registra providência de parada');
    ok(!(await pedir('/')).dados.alertas.some(a => a.chave === alerta.chave), 'Providência oculta somente o alerta reconhecido');
    ok((await pedir('/alertas/resolver', { chave: alerta.chave, observacao: 'Outro' }, 'b')).status === 400, 'Não reconhece alerta de outra empresa');
    ok((await pedir('/documentos/contrato', { ctrId: ctr2.dados._id, data: '2026-12-04' })).status === 200, 'Minuta preserva dados no momento da geração');
    ok((await pedir('/documentos/nota', { ctrId: ctr2.dados._id, data: '2026-12-04', numero: 'NF-01' })).status === 200, 'Nota externa registrada');
    const pdf = Buffer.from('%PDF-1.4 teste sintético').toString('base64');
    ok((await pedir('/anexos/' + ctr2.dados._id, { nome: 'teste.pdf', mime: 'application/pdf', base64: pdf })).status === 200, 'Anexo privado armazenado');
    ok((await pedir('/anexos/' + ctr.dados._id, { nome: 'entrega.pdf', mime: 'application/pdf', base64: pdf }, 'motorista')).status === 200, 'Motorista anexa comprovante após concluir sua rota');
    ok((await pedir('/', undefined, 'motorista')).dados.anexos.length === 1, 'Motorista vê apenas anexos das próprias tarefas');
    const anexos = (await pedir('/')).dados.anexos;
    ok((await pedir('/anexos/' + anexos[0]._id, undefined, 'b')).status === 404, 'Anexo não vaza entre empresas');
    ok((await pedir('/anexos/' + ctr2.dados._id, { nome: 'falso.png', mime: 'image/png', base64: pdf })).status === 400, 'Tipo de arquivo falso recusado');
    const chamado = await pedir('/chamados', { assunto: 'Teste', descricao: 'Teste' }); ok(chamado.status === 200, 'Chamado criado');
    ok((await pedir('/chamados/' + chamado.dados._id + '/responder', { estado: 'encerrado', texto: 'Resolvido' })).status === 200, 'Chamado respondido');
    ok((await pedir('/historico/' + ctr.dados._id, undefined, 'b')).dados.length === 0, 'Auditoria privada');
    ok(await Auditoria.countDocuments({ clienteId: empresaA }) > 15, 'Auditoria registra ciclo completo');
    ok((await pedir('/ctrs/' + ctr2.dados._id + '/acao', { acao: 'cancelar' })).status === 200, 'Cancelamento preserva histórico e cancela título sem pagamento');

    const novos = [];
    for (let i = 0; i < 3; i++) {
      const patrimonio = await pedir('/cadastros/conteiner', { numero: 'ROTA-' + i, capacidadeM3: 5 });
      const ctr = await pedir('/ctrs', { ...ctrBody, numero: 'ROTA-CTR-' + i, conteinerId: patrimonio.dados._id, latitude: -15.80 - i / 100, longitude: -47.91, valorCentavos: 0 });
      novos.push({ patrimonio: patrimonio.dados, ctr: ctr.dados });
      if (i > 0) {
        await pedir('/ctrs/' + ctr.dados._id + '/acao', { acao: 'entregar' });
        await pedir('/ctrs/' + ctr.dados._id + '/acao', { acao: 'solicitar_retirada' });
      }
    }
    const planoCarga = await pedir('/planejar-frota', { ctrIds: novos.map(n => n.ctr._id), veiculoIds: [String(veiculo._id)], origem: { latitude: -15.8, longitude: -47.9 }, capacidade: 1, partida: '2026-12-04T12:00:00Z' });
    ok(planoCarga.status === 200, JSON.stringify(planoCarga));
    const plano = planoCarga.dados.rotas[0].plano;
    ok(plano.etapas.every(p => p.cheios + p.vazios <= 1), 'Capacidade respeitada');
    ok(plano.etapas.filter(p => p.acao === 'base').length >= 3, 'Visitas intermediárias à base');
    const envioCarga = await pedir('/envios', { veiculoId: String(veiculo._id), motoristaId: String(motorista._id), capacidade: 1, origem: plano.origem, paradas: plano.etapas.filter(p => p.acao !== 'base').map(p => ({ ctrId: p.id, acao: p.acao })) });
    ok(envioCarga.status === 200, JSON.stringify(envioCarga));
    ok(envioCarga.dados.dados.paradas.map(p => p.id).join() === plano.etapas.map(p => p.id).join(), 'Despacho preserva plano e bases');
    ok((await Registro.findById(novos[0].patrimonio._id)).dados.estado === 'a_entregar', 'Reserva não é carga física antes da confirmação');
    ok((await pedir('/envios/' + envioCarga.dados._id + '/concluir', { indice: 1 }, 'motorista')).status === 409, 'Não pula a carga inicial');
    for (let i = 0; i < envioCarga.dados.dados.paradas.length; i++) {
      const etapa = envioCarga.dados.dados.paradas[i];
      const confirmado = await pedir('/envios/' + envioCarga.dados._id + '/concluir', { indice: i }, 'motorista');
      ok(confirmado.status === 200, 'Confirma etapa ' + i + ' ' + JSON.stringify(confirmado));
      if (etapa.acao === 'retirar') {
        const p = novos.find(n => n.ctr._id === etapa.ctrId);
        ok((await pedir('/conteineres/' + p.patrimonio._id + '/base', {})).status === 409, 'Descarga manual não fura sequência da rota');
      }
    }
    ok((await Registro.findById(envioCarga.dados._id)).dados.estado === 'concluido', 'Rota termina na base');
    ok((await Registro.findById(novos[0].patrimonio._id)).dados.estado === 'na_rua', 'Entregue permanece na rua');
    ok((await Registro.findById(novos[1].patrimonio._id)).dados.estado === 'na_base' && (await Registro.findById(novos[2].patrimonio._id)).dados.estado === 'na_base', 'Coletados descarregados e liberados no estoque');
    console.log('CONTEINERES_OK ' + n + ' verificações em banco temporário local.');
  } finally {
    if (servidor) await new Promise(r => servidor.close(r));
    await inicial?.close(); await mongoose.disconnect(); mongo.kill(); await esperar(700);
    const alvo = path.resolve(pasta), raiz = path.resolve(os.tmpdir()) + path.sep;
    assert.ok(alvo.startsWith(raiz) && path.basename(alvo).startsWith('prime-conteiner-teste-'));
    fs.rmSync(alvo, { recursive: true, force: true });
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
