import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
const require = createRequire(import.meta.url);
const { resumirLeituras, campos, celulaCSV, resumirOperacao } = require('../src/operacao/relatorios');

it('distingue combustível e RPM zero, sensore ausente e última leitura válida', () => {
  const registros = [
    { dataHora: '2026-12-10T12:00:00Z', telemetria: { combustivelPct: 50, rpm: 0, temperaturaMotor: 90 }, ignicao: false },
    { dataHora: '2026-12-10T12:01:00Z', telemetria: { combustivelPct: 0, rpm: 1000 }, ignicao: true },
    { dataHora: '2026-12-10T12:02:00Z', telemetria: {} },
  ];
  const r = resumirLeituras(registros, ['telemetria.combustivelPct','telemetria.rpm','telemetria.temperaturaMotor','ignicao','telemetria.temperaturaCarga']);
  expect(r[0]).toMatchObject({ quantidade:2, ausentes:1, ultimo:0, minimo:0,maximo:50,media:25 });
  expect(r[1]).toMatchObject({ quantidade:2,minimo:0,maximo:1000,media:500 });
  expect(r[2]).toMatchObject({ quantidade:1,ultimo:90,ultimaDataHora:registros[0].dataHora });
  expect(r[3]).toMatchObject({ quantidade:2,ultimo:true });
  expect(r[4]).toMatchObject({ quantidade:0,ausentes:3,ultimo:null });
  expect(r[4]).not.toHaveProperty('media');
});
it('não converte booleanos em números e permite exportar todos os campos de telemetria',()=>{
  const r=resumirLeituras([{dataHora:'2026-12-10T12:00:00Z',ignicao:false}],['ignicao']);
  expect(r[0]).toMatchObject({ quantidade:1,ultimo:false });
  expect(r[0]).not.toHaveProperty('media');
  expect(campos.map(c=>c.key)).toEqual(expect.arrayContaining(['telemetria.sensores','telemetria.eventosDirecao','telemetria.dpfFuligemPct','telemetria.identificadorMotorista']));
});
it('preserva números negativos no CSV e neutraliza fórmulas textuais',()=>{
  expect(celulaCSV(-5)).toBe('"-5"');
  expect(celulaCSV('=1+1')).toBe('"\'=1+1"');
  expect(celulaCSV(null)).toBe('""');
});

it('estima ignição, movimento e ociosidade sem extrapolar lacunas nem simulações',()=>{
 const p=(min,velocidade,ignicao,extras={})=>({dataHora:new Date(Date.UTC(2026,11,10,12,min)),latitude:-15.8,longitude:-47.9,velocidade,ignicao,tipoRegistro:'posição',...extras});
 const r=resumirOperacao([p(0,0,true),p(1,20,true),p(2,0,false),p(10,0,false),p(11,0,false),p(12,100,true,{fonte:'simulado'})]);
 expect(r).toMatchObject({registrosReais:5,registrosSimulados:1,ligadoSegundos:120,desligadoSegundos:60,ociosoSegundos:60,ignicaoDesconhecidaSegundos:480,velocidadeMaxima:20});
});
