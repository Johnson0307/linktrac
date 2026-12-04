const { metrosEntre } = require('./telemetria');
const { pontoValido, percorrerPontos } = require('./roteirizacao');
const falhar = mensagem => { throw Object.assign(new Error(mensagem), { status: 400 }); };
function conferir(tarefas, origem, capacidade) {
  if (!pontoValido(origem) || !Number.isInteger(capacidade) || capacidade < 1 || capacidade > 10 || !Array.isArray(tarefas) || tarefas.length > 100 || tarefas.some(t => !t.id || !pontoValido(t) || !['entregar', 'retirar'].includes(t.acao)) || new Set(tarefas.map(t => t.id)).size !== tarefas.length) falhar('Confira a base, tarefas e capacidade de 1 a 10 contêineres por caminhão.');
}
function montarViagens(tarefas, origem, capacidade, preservarOrdem = false) {
  conferir(tarefas, origem, capacidade);
  if (!tarefas.length) return [];
  let restantes = [...tarefas], atual = origem, vazios = 0, carregados = [], cheios = [], numeroBase = 0;
  const etapas = [];
  function base() {
    const entregas = restantes.filter(t => t.acao === 'entregar');
    const carregarCtrIds = (preservarOrdem ? entregas : entregas.sort((a, b) => metrosEntre(origem, a) - metrosEntre(origem, b) || a.id.localeCompare(b.id))).slice(0, capacidade).map(t => t.id);
    etapas.push({ id: `base-${numeroBase++}`, acao: 'base', ...origem, endereco: 'Base da operação',
      descarregarCtrIds: cheios, carregarCtrIds, vazios: carregarCtrIds.length, cheios: 0, minutosServico: cheios.length || carregarCtrIds.length ? 10 : 0 });
    vazios = carregarCtrIds.length; carregados = carregarCtrIds; cheios = []; atual = origem;
  }
  base();
  while (restantes.length) {
    const candidatas = preservarOrdem ? [restantes[0]] : restantes;
    const possiveis = candidatas.filter(t => t.acao === 'entregar' ? carregados.includes(t.id) : vazios + cheios.length < capacidade);
    if (!possiveis.length) { if (etapas.at(-1).acao === 'base') falhar('A ordem das tarefas é incompatível com a carga inicial. Otimize novamente.'); base(); continue; }
    const tarefa = preservarOrdem ? possiveis[0] : [...possiveis].sort((a, b) => metrosEntre(atual, a) - metrosEntre(atual, b) || a.id.localeCompare(b.id))[0];
    if (tarefa.acao === 'entregar') { vazios--; carregados = carregados.filter(id => id !== tarefa.id); } else cheios = [...cheios, tarefa.id];
    etapas.push({ ...tarefa, vazios, cheios: cheios.length, minutosServico: 10 });
    restantes = restantes.filter(t => t.id !== tarefa.id); atual = tarefa;
  }
  base();
  return etapas;
}
function distancia(etapas, origem) { return etapas.reduce((v, e, i) => v + metrosEntre(i ? etapas[i - 1] : origem, e), 0); }
function distribuir(tarefas, veiculos, origem, capacidade) {
  conferir(tarefas, origem, capacidade);
  const grupos = veiculos.map(v => ({ ...v, tarefas: [] }));
  if (!grupos.length || grupos.length * 20 < tarefas.length) falhar('Não há caminhões livres suficientes (até 20 tarefas por caminhão).');
  for (const tarefa of [...tarefas].sort((a, b) => metrosEntre(origem, b) - metrosEntre(origem, a) || a.id.localeCompare(b.id))) {
    const candidatas = grupos.filter(g => g.tarefas.length < 20).map(g => {
      const antes = distancia(montarViagens(g.tarefas, origem, capacidade), origem);
      const depois = distancia(montarViagens([...g.tarefas, tarefa], origem, capacidade), origem);
      return { g, custo: depois - antes + antes * 0.25 + g.tarefas.length * 500 };
    }).sort((a, b) => a.custo - b.custo || a.g.veiculoId.localeCompare(b.g.veiculoId));
    candidatas[0].g.tarefas.push(tarefa);
  }
  return grupos;
}
async function otimizarFrota({ tarefas, veiculos, origem, capacidade = 2, partida }) {
  if (!Number.isFinite(Date.parse(partida))) falhar('Informe a data e horário de saída.');
  const grupos = distribuir(tarefas, veiculos, origem, capacidade), rotas = [];
  for (const grupo of grupos) {
    if (!grupo.tarefas.length) { rotas.push({ ...grupo, plano: { etapas: [], tarefas: [], distanciaKm: 0, duracaoMinutos: 0, viagens: 0, terminoEstimado: partida, capacidade } }); continue; }
    const etapas = montarViagens(grupo.tarefas, origem, capacidade);
    const percurso = await percorrerPontos([origem, ...etapas]);
    let tempo = Date.parse(partida), km = 0;
    const cronometradas = etapas.map((e, i) => { tempo += percurso.pernas[i].duration * 1000; km += percurso.pernas[i].distance / 1000; const chegadaEstimada = new Date(tempo).toISOString(); tempo += e.minutosServico * 60000; return { ...e, chegadaEstimada }; });
    rotas.push({ veiculoId: grupo.veiculoId, placa: grupo.placa, plano: { origem, capacidade, partida, etapas: cronometradas,
      tarefas: cronometradas.filter(e => e.acao !== 'base').map(e => e.id), geometria: percurso.geometria, porRuas: percurso.porRuas,
      distanciaKm: km, duracaoMinutos: Math.round((tempo - Date.parse(partida)) / 60000), terminoEstimado: new Date(tempo).toISOString(), viagens: etapas.filter(e => e.acao === 'base').length - 1 } });
  }
  return { rotas, capacidade, distanciaKm: rotas.reduce((v, r) => v + r.plano.distanciaKm, 0),
    duracaoMinutos: rotas.reduce((v, r) => v + r.plano.duracaoMinutos, 0), terminoEstimado: rotas.reduce((v, r) => r.plano.terminoEstimado > v ? r.plano.terminoEstimado : v, partida),
    observacao: 'Sugestão heurística por proximidade e capacidade. Saída com o caminhão vazio na base; retornos para descarregar cheios e carregar vazios. Revise acesso, peso e restrições das vias; não considera trânsito em tempo real nem garante ótimo global.' };
}
module.exports = { montarViagens, distribuir, otimizarFrota };
