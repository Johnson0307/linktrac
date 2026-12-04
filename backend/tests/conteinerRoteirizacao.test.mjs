import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
const require = createRequire(import.meta.url);
const { montarViagens, distribuir, otimizarFrota } = require('../src/operacao/conteinerRoteirizacao');
const origem = { latitude: -15.8, longitude: -47.9 };
const t = (id, acao, deslocamento = 0) => ({ id, acao, latitude: -15.81 - deslocamento, longitude: -47.91, endereco: id });
const oldOsrm = process.env.TMS_OSRM_URL;
afterEach(() => { vi.unstubAllGlobals(); if (oldOsrm === undefined) delete process.env.TMS_OSRM_URL; else process.env.TMS_OSRM_URL = oldOsrm; });
describe('roteiros de contêineres com capacidade', () => {
  it('recolhe além da capacidade com retornos intermediários para descarregar', () => {
    const etapas = montarViagens([t('r1', 'retirar'), t('r2', 'retirar'), t('r3', 'retirar')], origem, 2);
    expect(etapas.filter(e => e.acao === 'base').map(e => e.descarregarCtrIds.length)).toEqual([0, 2, 1]);
    expect(etapas.every(e => e.cheios + e.vazios <= 2)).toBe(true);
  });
  it('carrega vazios identificados antes de cada entrega e preserva a ordem no despacho', () => {
    const tarefas = [t('d1', 'entregar'), t('r1', 'retirar', 0.001), t('d2', 'entregar', 0.01), t('d3', 'entregar', 0.03), t('r2', 'retirar', 0.04)];
    const etapas = montarViagens(tarefas, origem, 2);
    const ordenadas = etapas.filter(e => e.acao !== 'base');
    const despacho = montarViagens(ordenadas, origem, 2, true);
    expect(despacho.map(e => e.id)).toEqual(etapas.map(e => e.id));
    let vazios = new Set();
    for (const e of etapas) { if (e.acao === 'base') vazios = new Set(e.carregarCtrIds); else if (e.acao === 'entregar') { expect(vazios.has(e.id)).toBe(true); vazios.delete(e.id); } expect(e.cheios + e.vazios).toBeLessThanOrEqual(2); }
  });
  it('recusa ordem incompatível sem entrar em repetição e valida capacidade', () => {
    expect(() => montarViagens([t('r', 'retirar'), t('d', 'entregar')], origem, 1, true)).toThrow();
    expect(() => montarViagens([t('r', 'retirar')], origem, 0)).toThrow();
  });
  it('distribui cada tarefa uma única vez e limita vinte por caminhão', () => {
    const tarefas = Array.from({ length: 35 }, (_, i) => t(String(i), i % 2 ? 'retirar' : 'entregar', i / 1000));
    const grupos = distribuir(tarefas, [{ veiculoId: 'v1' }, { veiculoId: 'v2' }], origem, 2);
    expect(grupos.every(g => g.tarefas.length <= 20)).toBe(true);
    expect(new Set(grupos.flatMap(g => g.tarefas.map(t => t.id))).size).toBe(35);
  });
  it('retorna tempos, viagens, linhas e declaração explícita sem roteador', async () => {
    delete process.env.TMS_OSRM_URL;
    const resultado = await otimizarFrota({ tarefas: [t('1', 'retirar'), t('2', 'retirar'), t('3', 'retirar')], veiculos: [{ veiculoId: 'v' }], origem, capacidade: 2, partida: '2026-12-04T09:30:00-03:00' });
    expect(resultado.rotas[0].plano).toMatchObject({ viagens: 2, porRuas: false, capacidade: 2 });
    expect(resultado.distanciaKm).toBeGreaterThan(0);
    expect(resultado.duracaoMinutos).toBeGreaterThan(0);
    expect(resultado.rotas[0].plano.etapas.at(-1).acao).toBe('base');
  });
  it('mantém as visitas à base na consulta viária e usa tempos retornados', async () => {
    process.env.TMS_OSRM_URL = 'https://router.example.invalid/';
    const fetch = vi.fn(async url => { const coords = new URL(url).pathname.split('/').at(-1).split(';').map(v => v.split(',').map(Number)); return { ok: true, json: async () => ({ code: 'Ok', routes: [{ geometry: { coordinates: coords }, distance: 2000, duration: 120, legs: coords.slice(1).map(() => ({ distance: 1000, duration: 60 })) }] }) }; });
    vi.stubGlobal('fetch', fetch);
    const resultado = await otimizarFrota({ tarefas: [t('r', 'retirar')], veiculos: [{ veiculoId: 'v' }], origem, partida: '2026-12-04T12:00:00Z', capacidade: 1 });
    expect(resultado.rotas[0].plano.porRuas).toBe(true);
    expect(resultado.distanciaKm).toBe(3);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
