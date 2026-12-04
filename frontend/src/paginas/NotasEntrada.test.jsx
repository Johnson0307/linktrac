// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import NotasEntrada from './NotasEntrada';
import api from '../api/api';
import { useAuth } from '../contexts/AuthContext';
vi.mock('../api/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../componentes/layout/AcoesDaPagina', () => ({ default: ({ children }) => children }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });
const nota = { _id: '123456789012345678901234', chave: '1'.repeat(44), estado: 'disponivel', dados: { numero: '10', destinatario: 'Cliente Teste', endereco: 'Rua Teste', valorCentavos: 12345 } };
function configurar(nivel = 'configurar') {
  useAuth.mockReturnValue({ user: { role: 'gestor', acessos: { entregas: nivel } } });
  api.get.mockImplementation(url => Promise.resolve({ data: url === '/tms/opcoes' ? { veiculos: [], motoristas: [] } : { dados: [nota], proximo: null } }));
  render(<MemoryRouter><NotasEntrada /></MemoryRouter>);
}
it('exige abrir e conferir a nota antes de selecionar; voltar não cria entrega', async () => {
  configurar(); fireEvent.click(await screen.findByRole('button', { name: 'Conferir nota 10' }));
  expect(screen.queryByRole('heading', { name: /Notas selecionadas/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Voltar à lista' })); expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Conferir nota 10' }));
  fireEvent.click(screen.getByRole('button', { name: 'Conferir e selecionar para rota' }));
  expect(screen.getByRole('heading', { name: 'Notas selecionadas (1)' })).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
});
it('consulta não oferece importação ou confirmação', async () => {
  configurar('consulta'); fireEvent.click(await screen.findByRole('button', { name: 'Conferir nota 10' }));
  expect(screen.queryByRole('button', { name: 'Importar XML' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Conferir e selecionar para rota' })).toBeNull();
});
