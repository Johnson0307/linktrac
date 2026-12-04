const { DOMParser } = require('@xmldom/xmldom');
const NS = 'http://www.portalfiscal.inf.br/nfe';
const erro = mensagem => { throw Object.assign(new Error(mensagem), { status: 400 }); };
const filhos = (no, nome) => Array.from(no?.childNodes || []).filter(n => n.nodeType === 1 && n.localName === nome && n.namespaceURI === NS);
const filho = (no, nome) => { const lista = filhos(no, nome); if (lista.length > 1) erro('XML com campos duplicados.'); return lista[0]; };
const texto = (no, nome) => (filho(no, nome)?.textContent || '').trim();
const documento = no => texto(no, 'CNPJ') || texto(no, 'CPF');
function chaveValida(chave) {
  if (!/^\d{44}$/.test(chave || '') || chave.slice(20, 22) !== '55') return false;
  const resto = [...chave.slice(0, 43)].reverse().reduce((s, d, i) => s + Number(d) * (2 + i % 8), 0) % 11;
  return Number(chave[43]) === (resto < 2 ? 0 : 11 - resto);
}
function lerXml(xml) {
  if (typeof xml !== 'string' || !xml.trim() || Buffer.byteLength(xml, 'utf8') > 500 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml)) erro('Envie um XML de NF-e de até 500 KB, sem DTD ou entidades externas.');
  let doc;
  try { doc = new DOMParser({ onError: () => { throw new Error('XML inválido'); } }).parseFromString(xml, 'application/xml'); }
  catch { erro('XML inválido.'); }
  const raiz = doc.documentElement;
  if (raiz.namespaceURI !== NS) erro('Use o XML oficial da NF-e modelo 55.');
  let fila = [[raiz, 0]], total = 0;
  while (fila.length) { const [no, nivel] = fila.pop(); if (++total > 30000 || nivel > 60) erro('XML excede os limites de estrutura.'); for (const n of Array.from(no.childNodes || [])) if (n.nodeType === 1) fila.push([n, nivel + 1]); }
  if (raiz.localName === 'procEventoNFe') {
    const envio = filho(filho(raiz, 'evento'), 'infEvento');
    const retorno = filho(filho(raiz, 'retEvento'), 'infEvento');
    const chave = texto(envio, 'chNFe');
    if (!chaveValida(chave) || texto(envio, 'tpEvento') !== '110111' || texto(retorno, 'tpEvento') !== '110111' || texto(retorno, 'chNFe') !== chave || !['135', '155'].includes(texto(retorno, 'cStat')) || !/^\d{15}$/.test(texto(retorno, 'nProt'))) erro('Envie um evento de cancelamento processado e homologado no ambiente de produção.');
    if (texto(envio, 'tpAmb') !== '1' || texto(retorno, 'tpAmb') !== '1') erro('Notas de homologação não entram na operação real.');
    return { tipo: 'cancelamento', chave, documentos: [chave.slice(6, 20)], protocolo: texto(retorno, 'nProt') };
  }
  if (raiz.localName !== 'nfeProc') erro('Envie o XML processado (nfeProc), com protocolo de autorização.');
  const info = filho(filho(raiz, 'NFe'), 'infNFe');
  const ide = filho(info, 'ide'), emit = filho(info, 'emit'), dest = filho(info, 'dest');
  const prot = filho(filho(raiz, 'protNFe'), 'infProt');
  const chave = info?.getAttribute('Id')?.replace(/^NFe/, '');
  if (!chaveValida(chave) || texto(ide, 'mod') !== '55' || texto(prot, 'chNFe') !== chave || !['100', '150'].includes(texto(prot, 'cStat')) || !/^\d{15}$/.test(texto(prot, 'nProt'))) erro('Chave, modelo ou protocolo da NF-e inválido.');
  if (texto(ide, 'tpAmb') !== '1' || texto(prot, 'tpAmb') !== '1') erro('Notas de homologação não entram na operação real.');
  if (documento(emit) !== chave.slice(6, 20) || texto(ide, 'serie').padStart(3, '0') !== chave.slice(22, 25) || texto(ide, 'nNF').padStart(9, '0') !== chave.slice(25, 34)) erro('A chave não corresponde aos dados da nota.');
  const emissao = texto(ide, 'dhEmi');
  const valor = texto(filho(filho(info, 'total'), 'ICMSTot'), 'vNF');
  if (!Number.isFinite(Date.parse(emissao)) || !/^\d{1,13}\.\d{2}$/.test(valor) || !texto(emit, 'xNome') || !texto(dest, 'xNome')) erro('Confira a data, valor, emitente e destinatário.');
  const entrega = filho(info, 'entrega');
  const end = texto(entrega, 'xLgr') ? entrega : filho(dest, 'enderDest');
  const endereco = [ [texto(end, 'xLgr'), texto(end, 'nro')].filter(Boolean).join(', '), texto(end, 'xCpl'), texto(end, 'xBairro'), texto(end, 'xMun'), texto(end, 'UF'), texto(end, 'CEP') ].filter(Boolean).join(', ');
  const valorCentavos = Number(valor.replace('.', ''));
  if (!Number.isSafeInteger(valorCentavos)) erro('Valor da nota fora do limite.');
  return { tipo: 'nota', chave, numero: texto(ide, 'nNF'), serie: texto(ide, 'serie'), emissao,
    emitente: texto(emit, 'xNome').slice(0, 300), documentoEmitente: documento(emit),
    destinatario: texto(entrega, 'xNome') || texto(dest, 'xNome'), documentoDestinatario: documento(dest),
    endereco, enderecoCompleto: ['xLgr', 'nro', 'xMun', 'UF'].every(n => Boolean(texto(end, n))),
    valorCentavos, protocolo: texto(prot, 'nProt'),
    documentos: [documento(emit), documento(dest), documento(filho(filho(info, 'transp'), 'transporta')), ...filhos(info, 'autXML').map(documento)].filter(Boolean) };
}
module.exports = { lerXml, chaveValida };
