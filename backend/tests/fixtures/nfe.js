const cnpj = '12345678000195';
function chave(numero = 1) {
  const base = '532612' + cnpj + '55' + '001' + String(numero).padStart(9, '0') + '1' + '12345678';
  const resto = [...base].reverse().reduce((s, d, i) => s + Number(d) * (2 + i % 8), 0) % 11;
  return base + (resto < 2 ? 0 : 11 - resto);
}
function xml(numero = 1) {
  const key = chave(numero);
  return `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${key}"><ide><mod>55</mod><tpAmb>1</tpAmb><serie>1</serie><nNF>${numero}</nNF><dhEmi>2026-12-04T10:00:00-03:00</dhEmi></ide><emit><CNPJ>${cnpj}</CNPJ><xNome>Emitente sintético</xNome></emit><dest><CNPJ>98765432000198</CNPJ><xNome>Destinatário sintético</xNome><enderDest><xLgr>Rua Teste</xLgr><nro>1</nro><xMun>Brasília</xMun><UF>DF</UF><CEP>70000000</CEP></enderDest></dest><total><ICMSTot><vNF>123.45</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt><tpAmb>1</tpAmb><chNFe>${key}</chNFe><nProt>153260000000001</nProt><cStat>100</cStat></infProt></protNFe></nfeProc>`;
}
function cancelar(numero = 1) {
  const info = `<tpAmb>1</tpAmb><chNFe>${chave(numero)}</chNFe><tpEvento>110111</tpEvento>`;
  return `<procEventoNFe xmlns="http://www.portalfiscal.inf.br/nfe"><evento><infEvento>${info}</infEvento></evento><retEvento><infEvento>${info}<nProt>153260000000002</nProt><cStat>135</cStat></infEvento></retEvento></procEventoNFe>`;
}
module.exports = { cnpj, chave, xml, cancelar };
