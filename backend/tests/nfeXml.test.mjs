import { createRequire } from 'node:module';
import { describe, it, expect } from 'vitest';
const require = createRequire(import.meta.url);
const { lerXml } = require('../src/operacao/nfeXml');
const { xml, cancelar, chave } = require('./fixtures/nfe');
describe('recepção de NF-e para entregas', () => {
  it('extrai valor em centavos, destinatário e endereço de XML processado', () => {
    expect(lerXml(xml())).toMatchObject({ tipo: 'nota', chave: chave(), valorCentavos: 12345, numero: '1', enderecoCompleto: true });
  });
  it('prioriza endereço de entrega sobre endereço fiscal', () => {
    expect(lerXml(xml().replace('<total>', '<entrega><xLgr>Rua Entrega</xLgr><nro>2</nro><xMun>Outra</xMun><UF>GO</UF></entrega><total>')).endereco).toContain('Rua Entrega');
  });
  it('recusa entidades externas, XML incompleto, documento grande e malformado', () => {
    for (const s of ['<!DOCTYPE x SYSTEM "file:///segredo">' + xml(), xml().replace('</nfeProc>', ''), '<NFe/>', 'x'.repeat(512001)]) expect(() => lerXml(s)).toThrow();
  });
  it('recusa homologação, rejeição, protocolo com outra chave e chave divergente do emitente', () => {
    for (const s of [xml().replaceAll('<tpAmb>1', '<tpAmb>2'), xml().replace('<cStat>100', '<cStat>301'), xml().replace('<chNFe>' + chave(), '<chNFe>' + chave(2)), xml().replace('12345678000195</CNPJ>', '98765432000198</CNPJ>')]) expect(() => lerXml(s)).toThrow();
  });
  it('reconhece cancelamento processado e recusa pedido sem aceite', () => {
    expect(lerXml(cancelar())).toMatchObject({ tipo: 'cancelamento', chave: chave() });
    expect(() => lerXml(cancelar().replace('<cStat>135', '<cStat>128'))).toThrow();
  });
});
