// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ConteinerRotas from './ConteinerRotas';
afterEach(cleanup);
const tarefa = (id, local = true) => ({ _id: id, dados: { conteinerNumero: id, clienteNome: 'Cliente', ...(local ? { latitude: -15.8, longitude: -47.9 } : {}) } });
const veiculos = [{ _id: 'v1', ativo: true, placa: 'AAA0001' }, { _id: 'v2', ativo: true, placa: 'AAA0002' }];
const props = () => ({ tarefas: [tarefa('c1'), tarefa('c2', false), tarefa('c3')], veiculos, envios: [{ dados: { estado: 'em_rota', veiculoId: 'v2', paradas: [{ ctrId: 'c3' }] } }], selecoes: [], caminhoes: [], setSelecoes: vi.fn(), setCaminhoes: vi.fn(), capacidade: '2', setCapacidade: vi.fn(), partida: '2026-12-04T09:30', setPartida: vi.fn(), baseValida: true, otimizar: vi.fn(), configurarBase: vi.fn(), limpar: vi.fn(), verMapa: vi.fn(), despachar: vi.fn(), editar: true });
it('seleciona somente tarefas com local e caminhões livres', () => {
  const p = props(); render(<ConteinerRotas {...p} />);
  fireEvent.click(screen.getByRole('button', { name: 'Marcar todas as tarefas' }));
  expect(p.setSelecoes).toHaveBeenCalledWith(['c1']);
  fireEvent.click(screen.getByRole('button', { name: 'Marcar todos os caminhões' }));
  expect(p.setCaminhoes).toHaveBeenCalledWith(['v1']);
  expect(screen.getByRole('button', { name: '⚡ Otimizar rotas' }).disabled).toBe(true);
});
it('mostra carga, descargas e revisão do envio sem despachar automaticamente', () => {
  const p = props(); const rota = { veiculoId: 'v1', placa: 'AAA0001', plano: { tarefas: ['c1'], etapas: [{ id: 'base-0', acao: 'base', carregarCtrIds: ['c1'], descarregarCtrIds: [], vazios: 1, cheios: 0, chegadaEstimada: '2026-12-04T12:00:00Z' }], viagens: 1, distanciaKm: 10, duracaoMinutos: 45 } };
  const resultado = { rotas: [rota], capacidade: 2, distanciaKm: 10, duracaoMinutos: 45, terminoEstimado: '2026-12-04T12:45:00Z' };
  render(<ConteinerRotas {...p} resultado={resultado} />);
  expect(screen.getByText(/Pegar 1 vazios/)).toBeTruthy();
  expect(p.despachar).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Enviar rota ao motorista (1 tarefas)' }));
  expect(p.despachar).toHaveBeenCalledWith(rota);
});
