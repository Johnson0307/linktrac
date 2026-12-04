import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../api/api';
import { useAuth } from '../contexts/AuthContext';
import { permite } from '../ajuda/acessos';
import AcoesDaPagina from '../componentes/layout/AcoesDaPagina';
import './CentralOperacao.css';
import './NotasEntrada.css';

const mensagem = e => e.response?.data?.mensagem || 'Não foi possível concluir a operação.';
const moeda = n => Number(n / 100 || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const quando = v => v && !Number.isNaN(Date.parse(v)) ? new Date(v).toLocaleString('pt-BR') : '—';
export default function NotasEntrada() {
  const { user } = useAuth();
  if (!['admin', 'gestor'].includes(user?.role)) return <p>As notas são conferidas pelo administrador ou gestor da empresa.</p>;
  return <CaixaNotas podeAlterar={permite(user, 'entregas', true)} />;
}
function CaixaNotas({ podeAlterar }) {
  const navegar = useNavigate();
  const [lista, setLista] = useState([]), [opcoes, setOpcoes] = useState({ veiculos: [], motoristas: [] });
  const [estado, setEstado] = useState('disponivel'), [busca, setBusca] = useState(''), [filtro, setFiltro] = useState('');
  const [cursor, setCursor] = useState(''), [proximo, setProximo] = useState(null), [revisao, setRevisao] = useState(0);
  const [erro, setErro] = useState(''), [aviso, setAviso] = useState(''), [ocupado, setOcupado] = useState(false);
  const [detalhe, setDetalhe] = useState(null), [escolhidas, setEscolhidas] = useState([]);
  const [veiculoId, setVeiculoId] = useState(''), [motoristaId, setMotoristaId] = useState('');
  const [endereco, setEndereco] = useState(''), [latitude, setLatitude] = useState(''), [longitude, setLongitude] = useState('');
  const arquivo = useRef();
  useEffect(() => { let ativo = true; api.get('/tms/opcoes').then(({ data }) => { if (ativo) setOpcoes(data); }).catch(e => { if (ativo) setErro(mensagem(e)); }); return () => { ativo = false; }; }, []);
  useEffect(() => {
    let ativo = true; setErro('');
    api.get('/notas-entrada', { params: { estado, busca: filtro || undefined, antes: cursor || undefined } }).then(({ data }) => { if (ativo) { setLista(data.dados); setProximo(data.proximo); } }).catch(e => { if (ativo) setErro(mensagem(e)); });
    return () => { ativo = false; };
  }, [estado, filtro, cursor, revisao]);
  function abrir(nota) { setDetalhe(nota); setEndereco(nota.dados?.endereco || ''); setLatitude(''); setLongitude(''); setErro(''); }
  async function importar(evento) {
    const file = evento.target.files?.[0]; if (!file) return;
    setErro(''); setAviso(''); setOcupado(true);
    try {
      if (file.size > 500 * 1024) throw new Error('tamanho');
      const { data } = await api.post('/notas-entrada/receber', { xml: await file.text(), origem: 'Importação manual de XML' });
      setAviso(data.repetida ? 'Documento já recebido. Nenhuma entrega duplicada foi criada.' : 'Documento recebido. Confira a nota antes de roteirizar.');
      setRevisao(v => v + 1);
    } catch (e) { setErro(e.message === 'tamanho' ? 'O XML deve ter até 500 KB.' : mensagem(e)); }
    finally { setOcupado(false); evento.target.value = ''; }
  }
  function selecionar() {
    if (!endereco.trim() || endereco.length > 300 || (latitude === '') !== (longitude === '') || latitude !== '' && (!Number.isFinite(Number(latitude)) || Math.abs(Number(latitude)) > 90 || !Number.isFinite(Number(longitude)) || Math.abs(Number(longitude)) > 180)) { setErro('Confira o endereço (até 300 caracteres) e as coordenadas, quando informadas.'); return; }
    if (!escolhidas.some(n => n.id === detalhe._id) && escolhidas.length >= 50) { setErro('Selecione no máximo 50 notas.'); return; }
    setEscolhidas(atuais => [...atuais.filter(n => n.id !== detalhe._id), { id: detalhe._id, numero: detalhe.dados.numero, endereco: endereco.trim(), ...(latitude !== '' ? { latitude: Number(latitude), longitude: Number(longitude) } : {}) }]);
    setDetalhe(null); setErro('');
  }
  async function roteirizar() {
    setErro(''); setOcupado(true);
    try {
      const { data } = await api.post('/notas-entrada/roteirizar', { notas: escolhidas.map(({ numero: _numero, ...n }) => n), veiculoId, motoristaId: motoristaId || undefined });
      navegar(`/tms?veiculo=${encodeURIComponent(veiculoId)}&paradas=${data.dados.map(p => p._id).join(',')}`);
    } catch (e) { setErro(mensagem(e)); setRevisao(v => v + 1); }
    finally { setOcupado(false); }
  }
  async function baixar(nota) {
    setErro('');
    try { const { data } = await api.get(`/notas-entrada/${nota._id}/xml`, { responseType: 'blob' }); const url = URL.createObjectURL(data); const a = document.createElement('a'); a.href = url; a.download = `${nota.chave}.xml`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
    catch (e) { setErro(mensagem(e)); }
  }
  return <div className="central-page nfe-page">
    <AcoesDaPagina><Link to="/tms">Roteirização</Link>{podeAlterar && <button disabled={ocupado} onClick={() => arquivo.current.click()}>Importar XML</button>}<button disabled={ocupado} onClick={() => setRevisao(v => v + 1)}>Atualizar notas</button></AcoesDaPagina>
    <input ref={arquivo} type="file" accept=".xml,application/xml,text/xml" aria-label="Arquivo XML da NF-e" hidden onChange={importar} />
    <details><summary>Como conectar o sistema de notas</summary><p>A administração gera uma chave da empresa em Clientes → Integrações, com a permissão “Enviar XML de NF-e e cancelamentos”. O emissor envia cada XML autorizado para a Prime. O CNPJ da empresa precisa estar cadastrado e constar no documento.</p><p>Endereço: <code>/api/parceiros/v1/notas/receber</code>. A <a href="/api/parceiros/v1/documentacao" target="_blank" rel="noreferrer">documentação da integração</a> descreve o envio e a autenticação. Cada emissor pode precisar de um conector próprio. Não há consulta automática à Receita/Sefaz nem conexão ativa sem configurar o emissor.</p><p>São aceitas NF-e modelo 55 de produção e eventos de cancelamento processados. A Prime confere a estrutura e o protocolo informado no XML, mas não verifica a assinatura digital nem consulta a situação fiscal na Sefaz. A atualização dos cancelamentos depende do envio pelo emissor.</p></details>
    {erro && <p role="alert">{erro}</p>}{aviso && <p role="status">{aviso}</p>}
    <form onSubmit={e => { e.preventDefault(); setFiltro(busca); setCursor(''); }}><label>Buscar nota<input value={busca} maxLength={100} onChange={e => setBusca(e.target.value)} placeholder="Número, chave, emitente ou destinatário" /></label><label>Situação<select value={estado} onChange={e => { setEstado(e.target.value); setCursor(''); }}><option value="disponivel">Disponíveis para conferência</option><option value="roteirizada">Roteirizadas</option><option value="cancelada">Canceladas</option><option value="">Todas</option></select></label><button>Buscar</button></form>
    <div className="central-card"><table><thead><tr><th>Nota / série</th><th>Emissão</th><th>Emitente</th><th>Destinatário</th><th>Valor</th><th>Situação</th><th>Ações</th></tr></thead><tbody>{lista.map(n => <tr key={n._id}><td>{n.dados?.numero || n.chave} / {n.dados?.serie || '—'}</td><td>{quando(n.dados?.emissao)}</td><td>{n.dados?.emitente || '—'}</td><td>{n.dados?.destinatario || '—'}</td><td>{moeda(n.dados?.valorCentavos)}</td><td>{n.estado}{escolhidas.some(e => e.id === n._id) && ' · selecionada'}</td><td><button onClick={() => abrir(n)}>Conferir nota {n.dados?.numero || ''}</button></td></tr>)}</tbody></table></div>
    {!lista.length && <p>Nenhuma nota nesta lista. Conecte o emissor ou importe um XML para começar.</p>}
    {proximo && <button onClick={() => setCursor(proximo)}>Próximas 50</button>}{cursor && <button onClick={() => setCursor('')}>Voltar ao início</button>}
    {detalhe && <section aria-label="Conferência da nota"><h2>Conferir NF-e {detalhe.dados?.numero}</h2><p>Chave: {detalhe.chave}</p><p>Emitente: {detalhe.dados?.emitente} · {detalhe.dados?.documentoEmitente}</p><p>Destinatário: {detalhe.dados?.destinatario} · {detalhe.dados?.documentoDestinatario}</p><p>Valor: {moeda(detalhe.dados?.valorCentavos)} · Situação: {detalhe.estado}</p><p>Origem: {detalhe.origem} · Recebida: {quando(detalhe.createdAt)}</p>{detalhe.conferidoEm && <p>Conferida: {quando(detalhe.conferidoEm)}</p>}
      {detalhe.estado === 'disponivel' && podeAlterar ? <><label>Endereço confirmado de entrega<input value={endereco} maxLength={300} onChange={e => setEndereco(e.target.value)} /></label>{!detalhe.dados?.enderecoCompleto && <p>O XML não contém todos os campos do endereço. Complete e confira o local.</p>}<label>Latitude (opcional)<input type="number" step="any" min="-90" max="90" value={latitude} onChange={e => setLatitude(e.target.value)} /></label><label>Longitude (opcional)<input type="number" step="any" min="-180" max="180" value={longitude} onChange={e => setLongitude(e.target.value)} /></label><p>Sem coordenadas, será necessário localizar a parada na tela de roteirização antes de calcular o trajeto.</p><button onClick={selecionar}>Conferir e selecionar para rota</button></> : <p>Endereço: {detalhe.dados?.endereco || '—'}{detalhe.estado === 'cancelada' && ' · Nota cancelada. Se já houve entrega, confira a ocorrência com a operação.'}</p>}
      <button onClick={() => baixar(detalhe)}>Baixar XML</button><button onClick={() => setDetalhe(null)}>Voltar à lista</button></section>}
    {podeAlterar && escolhidas.length > 0 && <section aria-label="Notas selecionadas"><h2>Notas selecionadas ({escolhidas.length})</h2>{escolhidas.map(n => <p key={n.id}>NF-e {n.numero} · {n.endereco} <button disabled={ocupado} onClick={() => setEscolhidas(atuais => atuais.filter(v => v.id !== n.id))}>Remover nota {n.numero}</button></p>)}<label>Veículo<select value={veiculoId} onChange={e => setVeiculoId(e.target.value)}><option value="">Selecione</option>{opcoes.veiculos.map(v => <option key={v._id} value={v._id}>{v.placa}</option>)}</select></label><label>Motorista<select value={motoristaId} onChange={e => setMotoristaId(e.target.value)}><option value="">Definir depois</option>{opcoes.motoristas.map(m => <option key={m._id} value={m._id}>{m.nome}</option>)}</select></label><button disabled={ocupado || !veiculoId} onClick={roteirizar}>Adicionar notas à roteirização</button><p>Serão criadas paradas pendentes. A sequência e o trajeto são conferidos na próxima tela.</p></section>}
  </div>;
}
