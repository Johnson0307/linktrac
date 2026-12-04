// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Conteineres, { situacaoLocacao, csvSeguro } from './Conteineres';
import api from '../api/api';
import { useAuth } from '../contexts/AuthContext';
vi.mock('../api/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../componentes/layout/AcoesDaPagina', () => ({ default: ({ children }) => children }));
const dados = { registros: [], veiculos: [], motoristas: [], posicoes: [], anexos: [], alertas: [] };
afterEach(() => { cleanup(); vi.resetAllMocks(); });
it('classifica prazo e protege células da planilha contra fórmulas', () => {
  expect(situacaoLocacao({ entregueEm: '2026-11-01T12:00:00Z', prazoDias: 30 }, new Date('2026-12-01T12:00:00Z')).situacao).toBe('vencido');
  expect(csvSeguro([['=HYPERLINK(1)', '+2', 'texto']])).toContain("'=HYPERLINK");
});
it('motorista vê somente execução e não formulário financeiro', async () => {
  useAuth.mockReturnValue({ user: { role: 'motorista', acessos: { entregas: 'configurar' } } });
  api.get.mockResolvedValue({ data: { dados } });
  render(<MemoryRouter><Conteineres /></MemoryRouter>);
  await screen.findByText('Minhas tarefas de contêineres');
  expect(screen.queryByRole('button', { name: 'Financeiro' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Novo CTR' })).toBeNull();
});
it('consulta não permite cadastrar ou confirmar movimentos', async () => {
  useAuth.mockReturnValue({ user: { role: 'gestor', acessos: { entregas: 'consulta' } } });
  api.get.mockResolvedValue({ data: { dados } });
  render(<MemoryRouter><Conteineres /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Clientes', exact: true }));
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Novo cliente' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Novo CTR' })).toBeNull();
});
