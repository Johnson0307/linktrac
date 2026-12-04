import { createRequire } from 'node:module';
import { describe, it, expect } from 'vitest';
const require = createRequire(import.meta.url);
const { preparar, prazo, pagamento, lerCsv } = require('../src/operacao/conteinerRegras');
describe('locações de contêineres', () => {
  it('classifica o prazo por dias civis em Brasília', () => {
    const ctr = { entregueEm: '2026-11-01T23:00:00-03:00', prazoDias: 30 };
    expect(prazo(ctr, new Date('2026-11-25T00:01:00-03:00'))).toEqual({ dias: 25, situacao: 'atencao' });
    expect(prazo(ctr, new Date('2026-11-29T12:00:00-03:00')).situacao).toBe('urgente');
    expect(prazo(ctr, new Date('2026-12-01T00:01:00-03:00')).situacao).toBe('vencido');
  });
  it('rejeita datas e coordenadas inválidas sem aceitar campos de estado do cliente', () => {
    expect(() => preparar('ctr', { numero: '1', conteinerId: '1', clienteObraId: '1', endereco: 'Rua', vencimento: '2026-02-30' })).toThrow();
    expect(() => preparar('conteiner', { numero: '1', capacidadeM3: -2 })).toThrow();
    expect(preparar('conteiner', { numero: '1', capacidadeM3: 5, estado: 'na_rua' })).not.toHaveProperty('estado');
  });
  it('previne pagamentos acima do saldo e preserva centavos', () => {
    expect(pagamento({ valorCentavos: 1001, pagoCentavos: 1000 }, 1)).toBe(1001);
    expect(() => pagamento({ valorCentavos: 1001, pagoCentavos: 1000 }, 2)).toThrow();
  });
  it('valida o arquivo inteiro e referências duplicadas antes da confirmação', () => {
    expect(lerCsv('referencia;titulo;data;valor\nP1;CTR1;2026-12-04;10,01')[0].valorCentavos).toBe(1001);
    expect(() => lerCsv('referencia;titulo;data;valor\nP1;CTR1;2026-12-04;10\nP1;CTR2;2026-12-04;10')).toThrow();
  });
});
