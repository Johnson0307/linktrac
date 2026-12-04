const falhar = (mensagem, status = 400) => { throw Object.assign(new Error(mensagem), { status }); };
const texto = (v, max = 200, obrigatorio = false) => {
  if (v == null && !obrigatorio) return '';
  if (typeof v !== 'string' || v.length > max || (obrigatorio && !v.trim())) falhar('Confira os campos obrigatórios e seus tamanhos.');
  return v.trim();
};
const data = v => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) falhar('Informe uma data válida.');
  return v;
};
const centavos = v => {
  if (!Number.isSafeInteger(v) || v < 0 || v > 10000000000) falhar('Informe um valor válido em centavos.');
  return v;
};
function local(b) {
  const latitude = b.latitude, longitude = b.longitude;
  if ([latitude, longitude].every(v => v === undefined || v === null || v === '')) return {};
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90 || typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180) falhar('Informe latitude e longitude válidas.');
  return { latitude, longitude };
}
function prazo(ctr, agora = new Date()) {
  if (!ctr.entregueEm || ctr.retiradoEm || ctr.canceladoEm) return { situacao: ctr.canceladoEm ? 'cancelado' : ctr.retiradoEm ? 'retirado' : 'a_entregar', dias: 0 };
  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
  const inicio = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ctr.entregueEm));
  const dias = Math.max(1, Math.round((Date.parse(hoje) - Date.parse(inicio)) / 86400000) + 1);
  const limite = ctr.prazoDias || 30;
  return { dias, situacao: dias > limite ? 'vencido' : ctr.retiradaSolicitadaEm ? 'retirada_solicitada' : dias >= limite - 1 ? 'urgente' : dias >= limite - 5 ? 'atencao' : 'no_prazo' };
}
function preparar(tipo, b = {}) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) falhar('Confira os dados.');
  if (tipo === 'cliente') return { nome: texto(b.nome, 150, true), documento: texto(b.documento, 20), telefone: texto(b.telefone, 30), email: texto(b.email, 150), endereco: texto(b.endereco, 400), ativo: b.ativo !== false };
  if (tipo === 'conteiner') return { numero: texto(b.numero, 50, true).toUpperCase(), capacidadeM3: typeof b.capacidadeM3 === 'number' && b.capacidadeM3 > 0 && b.capacidadeM3 <= 100 ? b.capacidadeM3 : falhar('Informe a capacidade entre 0 e 100 m³.'), observacao: texto(b.observacao, 1000) };
  if (tipo === 'ctr') {
    const prazoDias = b.prazoDias ?? 30;
    if (!Number.isInteger(prazoDias) || prazoDias < 1 || prazoDias > 365) falhar('O prazo deve ser de 1 a 365 dias.');
    return { numero: texto(b.numero, 80, true).toUpperCase(), conteinerId: texto(b.conteinerId, 24, true), clienteObraId: texto(b.clienteObraId, 24, true), endereco: texto(b.endereco, 400, true), ...local(b), valorCentavos: centavos(b.valorCentavos ?? 0), vencimento: data(b.vencimento), prazoDias, observacao: texto(b.observacao, 1000) };
  }
  if (tipo === 'config') return { razaoSocial: texto(b.razaoSocial, 200), cnpj: texto(b.cnpj, 20), endereco: texto(b.endereco, 400), telefone: texto(b.telefone, 30), textoContrato: texto(b.textoContrato, 20000), ...local(b), emissorUrl: validarEmissor(b.emissorUrl), alertaParada: b.alertaParada === true };
  falhar('Tipo de cadastro inválido.');
}
function validarEmissor(v) {
  if (!v) return '';
  try { const u = new URL(v); if (u.protocol === 'https:' && !u.username && !u.password && v.length <= 500) return u.href; } catch { /* URL informada pelo gestor */ }
  falhar('O emissor deve ser um endereço HTTPS válido.');
}
function pagamento(titulo, valor) {
  centavos(valor);
  if (!valor || titulo.canceladoEm || valor > titulo.valorCentavos - (titulo.pagoCentavos || 0)) falhar('Pagamento inválido ou maior que o saldo.');
  return (titulo.pagoCentavos || 0) + valor;
}
function lerCsv(csv) {
  if (typeof csv !== 'string' || csv.length > 200000) falhar('Envie uma planilha CSV de até 200 KB.');
  const linhas = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  if (linhas.length < 2 || linhas.length > 1001) falhar('Envie de 1 a 1.000 pagamentos.');
  const sep = linhas[0].includes(';') ? ';' : ',';
  if (linhas[0].toLowerCase().split(sep).map(s => s.trim()).join(';') !== 'referencia;titulo;data;valor') falhar('Cabeçalho esperado: referencia;titulo;data;valor.');
  const vistos = new Set();
  return linhas.slice(1).map((linha, i) => {
    const campos = linha.split(sep).map(s => s.trim());
    if (campos.length !== 4 || campos.some(c => c.includes('"'))) falhar('Linha ' + (i + 2) + ': utilize o modelo CSV sem aspas.');
    const [referencia, titulo, dia, bruto] = campos;
    texto(referencia, 100, true); texto(titulo, 80, true); data(dia);
    if (!/^\d+([.,]\d{1,2})?$/.test(bruto)) falhar('Valor inválido na linha ' + (i + 2));
    const valorCentavos = Math.round(Number(bruto.replace(',', '.')) * 100); centavos(valorCentavos);
    if (!valorCentavos || vistos.has(referencia)) falhar('Valor zero ou referência repetida na planilha.');
    vistos.add(referencia); return { referencia, titulo, data: dia, valorCentavos };
  });
}
module.exports = { falhar, texto, data, centavos, local, prazo, preparar, pagamento, lerCsv };
