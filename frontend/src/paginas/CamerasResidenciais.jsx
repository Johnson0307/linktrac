import { useEffect, useRef, useState } from 'react';
import api from '../api/api';
import { useAuth } from '../contexts/AuthContext';
import { permite } from '../ajuda/acessos';
import AcoesDaPagina from '../componentes/layout/AcoesDaPagina';
import './CamerasResidenciais.css';

const base = '/cameras-residenciais';
const vazio = { nome: '', local: '', endereco: '', fabricante: '', modelo: '', ambiente: 'externo', canal: 1, retencaoDias: 7, ativo: true, urlAoVivo: '', removerTransmissao: false };
const tipos = { movimento: 'Movimento', pessoa: 'Pessoa', veiculo: 'Veículo', intrusao: 'Intrusão', adulteracao: 'Adulteração', offline: 'Sem comunicação', manual: 'Registro manual', outro: 'Outro' };
const hora = d => d ? new Date(d).toLocaleString('pt-BR') : 'Nenhum contato recebido';
const tamanho = b => `${(b / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
const mensagem = e => e.response?.data?.mensagem || 'Não foi possível concluir. Tente novamente.';

export function PlayerCamera({ camera, fechar }) {
  const video = useRef(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);
  useEffect(() => {
    const controle = new AbortController(); let hls, elemento = video.current;
    (async () => {
      try {
        const { data } = await api.get(`${base}/${camera._id}/ao-vivo`, { signal: controle.signal });
        if (controle.signal.aborted) return;
        if (elemento.canPlayType('application/vnd.apple.mpegurl')) elemento.src = data.dados.url;
        else {
          const { default: Hls } = await import('hls.js');
          if (controle.signal.aborted) return;
          if (!Hls.isSupported()) throw new Error('navegador');
          hls = new Hls({ maxBufferLength: 15 });
          hls.on(Hls.Events.ERROR, (_e, d) => { if (d.fatal) { setErro('Transmissão indisponível. Confira a câmera e o acesso do provedor.'); hls.destroy(); } });
          hls.loadSource(data.dados.url); hls.attachMedia(elemento);
        }
      } catch (e) { if (!controle.signal.aborted) setErro(mensagem(e)); }
      finally { if (!controle.signal.aborted) setCarregando(false); }
    })();
    return () => { controle.abort(); hls?.destroy(); elemento.removeAttribute('src'); elemento.load(); };
  }, [camera._id]);
  return <section className="camera-player" aria-label="Transmissão ao vivo"><header><strong>{camera.nome} · {camera.local}</strong><button onClick={fechar}>Fechar transmissão</button></header>{carregando && <p role="status">Abrindo transmissão…</p>}{erro && <p role="alert">{erro}</p>}<video ref={video} controls muted playsInline onError={() => setErro('Vídeo indisponível ou incompatível com este navegador.')} /><p>Visualização ao vivo. Gravações são recebidas somente por evento.</p></section>;
}

export default function CamerasResidenciais() {
  const { user } = useAuth();
  if (!['admin', 'gestor', 'operador'].includes(user?.role) || !permite(user, 'camerasResidenciais')) return <p>Acesso não liberado às câmeras residenciais.</p>;
  return <Painel key={String(user.clienteId)} user={user} />;
}
function Painel({ user }) {
  const editar = ['admin', 'gestor'].includes(user.role) && permite(user, 'camerasResidenciais', true);
  const [aba, setAba] = useState('cameras'), [lista, setLista] = useState({ cameras: [], usoBytes: 0, cotaBytes: 0 });
  const [form, setForm] = useState(null), [erro, setErro] = useState(''), [sucesso, setSucesso] = useState(''), [ocupado, setOcupado] = useState(false), [revisao, atualizar] = useState(0);
  const [credencial, setCredencial] = useState(null), [mostrar, setMostrar] = useState(false), [aoVivo, setAoVivo] = useState(null);
  const [eventos, setEventos] = useState([]), [filtro, setFiltro] = useState({ cameraId: '', tipo: '' }), [proximo, setProximo] = useState(null), [auditoria, setAuditoria] = useState([]);
  const [clipe, setClipe] = useState(null), [registro, setRegistro] = useState(null), [conferencia, setConferencia] = useState(null);
  const [carregando, setCarregando] = useState(true);
  useEffect(() => {
    const c = new AbortController(); setCarregando(true);
    api.get(base, { signal: c.signal }).then(({ data }) => setLista(data.dados)).catch(e => { if (!c.signal.aborted) setErro(mensagem(e)); }).finally(() => { if (!c.signal.aborted) setCarregando(false); });
    return () => c.abort();
  }, [revisao]);
  useEffect(() => {
    if (aba === 'cameras') return;
    const c = new AbortController();
    const url = aba === 'eventos' ? '/eventos/listar' : '/auditoria/listar';
    api.get(base + url, { params: aba === 'eventos' ? filtro : {}, signal: c.signal }).then(({ data }) => {
      if (aba === 'eventos') { setEventos(data.dados); setProximo(data.proximo); } else setAuditoria(data.dados);
    }).catch(e => { if (!c.signal.aborted) setErro(mensagem(e)); });
    return () => c.abort();
  }, [aba, filtro, revisao]);
  useEffect(() => () => { if (clipe) URL.revokeObjectURL(clipe.url); }, [clipe]);
  async function executar(fn, aviso, recarregar = true) {
    if (ocupado) return; setOcupado(true); setErro(''); setSucesso('');
    try { await fn(); if (aviso) setSucesso(aviso); if (recarregar) atualizar(v => v + 1); }
    catch (e) { setErro(mensagem(e)); } finally { setOcupado(false); }
  }
  function editarCamera(c) { setForm({ ...vazio, ...c, urlAoVivo: '' }); setCredencial(null); setAoVivo(null); setErro(''); }
  const campo = k => e => setForm(f => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'number' ? Number(e.target.value) : e.target.value }));
  function credenciais(dados) { setCredencial(dados); setMostrar(false); }
  async function salvar(e) {
    e.preventDefault();
    await executar(async () => {
      if (form._id) await api.put(`${base}/${form._id}`, form);
      else { const { data } = await api.post(base, form); credenciais(data.dados); }
      setForm(null);
    }, 'Câmera salva. O recebimento depende da conexão do equipamento.');
  }
  const nome = id => lista.cameras.find(c => c._id === id)?.nome || 'Câmera';
  return <div className="residencial-painel">
    <AcoesDaPagina><button disabled={ocupado} onClick={() => atualizar(v => v + 1)}>Atualizar</button>{editar && <button onClick={() => { setAba('cameras'); editarCamera(vazio); }}>Adicionar câmera</button>}</AcoesDaPagina>
    <nav className="camera-abas" aria-label="Áreas das câmeras"><button aria-pressed={aba === 'cameras'} onClick={() => setAba('cameras')}>Câmeras e locais</button><button aria-pressed={aba === 'eventos'} onClick={() => setAba('eventos')}>Eventos e gravações</button>{editar && <button aria-pressed={aba === 'auditoria'} onClick={() => setAba('auditoria')}>Histórico de acesso</button>}<span>{tamanho(lista.usoBytes)} de {tamanho(lista.cotaBytes)}</span></nav>
    {erro && <p role="alert">{erro}</p>}{sucesso && <p role="status">{sucesso}</p>}
    {credencial && <section className="camera-caixa"><h2>Conectar o equipamento</h2><p>Credencial individual para o integrador da câmera ou gravador. O token aparece somente agora; renová-lo invalida o anterior.</p><label>ID da câmera<input readOnly value={credencial.id} /></label><label>Token da câmera<input type={mostrar ? 'text' : 'password'} readOnly value={credencial.token} autoComplete="off" /></label><button onClick={() => setMostrar(v => !v)}>{mostrar ? 'Ocultar token' : 'Mostrar token'}</button><button onClick={() => { setCredencial(null); setMostrar(false); }}>Fechar credencial</button></section>}
    {form && editar && <form className="camera-caixa camera-form" onSubmit={salvar}><h2>{form._id ? 'Editar câmera' : 'Nova câmera residencial ou empresarial'}</h2>
      <label>Nome da câmera<input required maxLength={100} value={form.nome} onChange={campo('nome')} /></label><label>Local ou imóvel<input required maxLength={150} placeholder="Casa, escritório, depósito…" value={form.local} onChange={campo('local')} /></label>
      <label className="camera-larga">Endereço<input maxLength={400} value={form.endereco} onChange={campo('endereco')} /></label><label>Marca<input maxLength={100} value={form.fabricante} onChange={campo('fabricante')} /></label><label>Modelo<input maxLength={100} value={form.modelo} onChange={campo('modelo')} /></label>
      <label>Ambiente<select value={form.ambiente} onChange={campo('ambiente')}><option value="externo">Externo</option><option value="interno">Interno</option></select></label><label>Canal do gravador<input type="number" min="1" max="64" required value={form.canal} onChange={campo('canal')} /></label><label>Guardar clipes por quantos dias?<input type="number" min="1" max="30" required value={form.retencaoDias} onChange={campo('retencaoDias')} /></label><label><input type="checkbox" checked={form.ativo} onChange={campo('ativo')} /> Câmera ativa</label>
      <details className="camera-larga"><summary>Transmissão ao vivo (opcional)</summary><p>Informe a transmissão HTTPS/HLS fornecida pelo integrador. Câmeras RTSP/ONVIF precisam de conversão por um gravador ou serviço compatível. Não coloque usuário e senha no endereço.</p>{!lista.protecaoConfigurada && <p>Proteção da transmissão ainda não configurada no servidor. Você pode salvar o cadastro sem transmissão.</p>}<label>Endereço da transmissão<input type="url" autoComplete="off" value={form.urlAoVivo} onChange={campo('urlAoVivo')} placeholder={form.aoVivoConfigurado ? 'Deixe vazio para manter a transmissão atual' : 'https://…'} disabled={!lista.protecaoConfigurada} /></label>{form.aoVivoConfigurado && <label><input type="checkbox" checked={form.removerTransmissao} onChange={campo('removerTransmissao')} /> Remover transmissão atual</label>}</details>
      <div className="camera-larga camera-acoes"><button disabled={ocupado} type="submit">Salvar câmera</button><button type="button" onClick={() => setForm(null)}>Cancelar</button></div>
    </form>}
    {aoVivo && <PlayerCamera camera={aoVivo} fechar={() => setAoVivo(null)} />}
    {clipe && <section className="camera-player"><header><strong>Gravação de evento</strong><button onClick={() => setClipe(null)}>Fechar gravação</button></header><video controls playsInline src={clipe.url} onError={() => setErro('O formato de vídeo não é reproduzível neste navegador.')} /><p>Retenção até {hora(clipe.expiraEm)}.</p></section>}
    {aba === 'cameras' && <>{carregando && <p role="status">Carregando câmeras…</p>}{!carregando && !lista.cameras.length && <section className="camera-caixa"><h2>Seus imóveis, em um só lugar</h2><p>Cadastre câmeras por local para acompanhar transmissões compatíveis e receber clipes de eventos. Não é necessário cadastrar um veículo.</p></section>}<div className="camera-grade">{lista.cameras.map(c => <article className="camera-cartao" key={c._id}><div className="camera-poster" aria-hidden="true">◉</div><h2>{c.nome}</h2><p>{c.local} · {c.ambiente === 'interno' ? 'Interno' : 'Externo'}</p><p>{[c.fabricante, c.modelo].filter(Boolean).join(' ') || 'Modelo não informado'} · Canal {c.canal}</p><small>{c.ativo ? 'Ativa no cadastro' : 'Desativada'} · {hora(c.ultimaRecepcao)}</small><small>Clipes por até {c.retencaoDias} dias</small><div className="camera-acoes"><button disabled={!c.ativo || !c.aoVivoConfigurado} onClick={() => { setClipe(null); setAoVivo(c); }}>Ver ao vivo</button><button onClick={() => { setFiltro({ cameraId: c._id, tipo: '' }); setAba('eventos'); }}>Eventos</button>{editar && <><button onClick={() => editarCamera(c)}>Editar</button><button disabled={ocupado} onClick={() => setRegistro({ cameraId: c._id, tipo: 'manual' })}>Registrar evento</button><button disabled={ocupado} onClick={() => executar(async () => { const { data } = await api.post(`${base}/${c._id}/token`); credenciais(data.dados); }, 'Token anterior invalidado.')}>Renovar token</button></>}</div></article>)}</div>{lista.limitado && <p>A lista exibe as 500 câmeras mais recentes.</p>}</>}
    {registro && editar && <form className="camera-caixa" onSubmit={e => { e.preventDefault(); executar(async () => { await api.post(`${base}/${registro.cameraId}/eventos`, { mensagemId: crypto.randomUUID(), tipo: registro.tipo, dataHora: new Date().toISOString() }); setRegistro(null); setAba('eventos'); }, 'Evento registrado.'); }}><h2>Registrar evento · {nome(registro.cameraId)}</h2><label>Tipo<select value={registro.tipo} onChange={e => setRegistro(r => ({ ...r, tipo: e.target.value }))}>{Object.entries(tipos).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label><p>Este registro manual usa a data e a hora atuais. O equipamento pode enviar eventos automaticamente após integração.</p><button disabled={ocupado}>Registrar agora</button><button type="button" onClick={() => setRegistro(null)}>Cancelar</button></form>}
    {aba === 'eventos' && <section className="camera-caixa"><div className="camera-acoes"><label>Câmera<select value={filtro.cameraId} onChange={e => setFiltro(f => ({ ...f, cameraId: e.target.value }))}><option value="">Todas</option>{lista.cameras.map(c => <option key={c._id} value={c._id}>{c.local} · {c.nome}</option>)}</select></label><label>Tipo de evento<select value={filtro.tipo} onChange={e => setFiltro(f => ({ ...f, tipo: e.target.value }))}><option value="">Todos</option>{Object.entries(tipos).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label></div>
      {!eventos.length && <p>Nenhum evento encontrado.</p>}<div className="camera-eventos">{eventos.map(e => <article key={e._id}><div><strong>{tipos[e.tipo]} · {nome(e.cameraId)}</strong><p>{hora(e.dataHora)}</p><small>{e.recebidoPor?.startsWith('gateway:') ? 'Recebido do integrador' : 'Registrado pela equipe'} · {e.cienteEm ? `Conferido em ${hora(e.cienteEm)}` : 'Aguardando conferência'}</small>{e.observacao && <p>{e.observacao}</p>}</div><div className="camera-acoes">{e.clipe ? <><button disabled={ocupado} onClick={() => executar(async () => { const r = await api.get(`${base}/eventos/${e._id}/clipe`, { responseType: 'blob' }); setAoVivo(null); setClipe({ url: URL.createObjectURL(r.data), expiraEm: e.clipe.expiraEm }); }, null, false)}>Assistir gravação</button><small>{tamanho(e.clipe.bytes)} · até {hora(e.clipe.expiraEm)}</small></> : <span>{e.clipeRecebido ? 'Gravação expirada' : 'Sem gravação recebida'}</span>}{editar && !e.clipeRecebido && <label className="camera-upload">Anexar clipe<input disabled={ocupado} type="file" accept="video/mp4,video/webm" onChange={ev => { const arquivo = ev.target.files?.[0]; ev.target.value = ''; if (!arquivo) return; if (arquivo.size > 10485760 || !['video/mp4', 'video/webm'].includes(arquivo.type)) { setErro('Use MP4 ou WebM de até 10 MB.'); return; } executar(async () => api.post(`${base}/eventos/${e._id}/clipe`, arquivo, { headers: { 'Content-Type': arquivo.type } }), 'Gravação recebida.'); }} /></label>}{editar && !e.cienteEm && <button onClick={() => setConferencia({ id: e._id, observacao: '' })}>Conferir</button>}</div></article>)}</div>
      {proximo && <button disabled={ocupado} onClick={() => executar(async () => { const { data } = await api.get(`${base}/eventos/listar`, { params: { ...filtro, ...proximo } }); setEventos(v => [...v, ...data.dados]); setProximo(data.proximo); }, null, false)}>Carregar eventos anteriores</button>}
    </section>}
    {conferencia && editar && <form className="camera-caixa" onSubmit={ev => { ev.preventDefault(); executar(async () => { await api.post(`${base}/eventos/${conferencia.id}/ciente`, { observacao: conferencia.observacao }); setConferencia(null); }, 'Conferência registrada.'); }}><label>Observação da conferência<textarea required maxLength={500} value={conferencia.observacao} onChange={e => setConferencia(c => ({ ...c, observacao: e.target.value }))} /></label><button disabled={ocupado}>Confirmar conferência</button><button type="button" onClick={() => setConferencia(null)}>Cancelar</button></form>}
    {aba === 'auditoria' && editar && <section className="camera-caixa"><h2>Últimas 100 ações</h2><p>Consultas de vídeos, mudanças de cadastro, renovação de token e conferências são registradas por até 180 dias.</p>{auditoria.map(a => <p key={a._id}>{hora(a.createdAt)} · {nome(a.cameraId)} · {({ cadastro: 'Cadastro', alteracao: 'Alteração', token_renovado: 'Token renovado', visualizacao_ao_vivo: 'Acesso ao vivo', visualizacao_clipe: 'Acesso a gravação', clipe_recebido: 'Gravação recebida', ciencia: 'Conferência' })[a.acao] || a.acao} · {a.por?.startsWith('gateway:') ? 'Integrador' : `Usuário ${a.por}`}</p>)}{!auditoria.length && <p>Nenhuma ação registrada.</p>}</section>}
    <details className="camera-caixa"><summary>Como conectar e guardar os eventos</summary><p>A câmera ou gravador precisa enviar os eventos e clipes à integração da Linktrac. Cadastrar marca e modelo não estabelece a conexão automaticamente. A detecção acontece no equipamento ou serviço integrado.</p><p>Clipes MP4/WebM de até 10 MB, sujeitos à compatibilidade do navegador e à cota por empresa. Retenção configurável de 1 a 30 dias, sem gravação contínua. Eventos ficam visíveis por 30 dias. Aumentar o prazo não recupera gravações já apagadas.</p><p>Ao vivo: transmissão HLS por HTTPS com acesso autorizado e liberação de reprodução no navegador pelo provedor. Equipamentos que dependem somente do aplicativo do fabricante podem exigir integração específica.</p></details>
  </div>;
}
