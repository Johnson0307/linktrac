// Um trajeto usa uma única origem GPS. Leituras sem identificação não são
// combinadas com dispositivos identificados. Seleção pelo registro válido em
// movimento mais recente; na ausência dele, pelo registro válido mais recente.
function selecionarFonte(posicoes) {
  const chave = p => String(p.dispositivoId ?? '');
  const fontes = new Set(posicoes.map(chave));
  if (fontes.size <= 1) return { posicoes: [...posicoes], multiplas: false };
  const validas = posicoes.filter(p => p.status !== 'Sem sinal' && Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 90 && Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180 && Number.isFinite(+new Date(p.dataHora)));
  const recentes = [...validas].sort((a,b) => +new Date(b.dataHora) - +new Date(a.dataHora));
  const preferida = recentes.find(p => Number.isFinite(p.velocidade) && p.velocidade > 5 && p.velocidade <= 300) || recentes[0] || posicoes[0];
  return { posicoes: posicoes.filter(p => chave(p) === chave(preferida)), multiplas: true };
}
module.exports = { selecionarFonte };

