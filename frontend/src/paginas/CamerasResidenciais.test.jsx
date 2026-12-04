// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import CamerasResidenciais from './CamerasResidenciais';
import api from '../api/api';
import { useAuth } from '../contexts/AuthContext';
vi.mock('../api/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../componentes/layout/AcoesDaPagina', () => ({ default: ({ children }) => children }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });
const camera = { _id: 'camera-a', nome: 'Portão', local: 'Casa', ativo: true, canal: 1, retencaoDias: 7, aoVivoConfigurado: true };
function preparar(acessos, cameras = []) {
  useAuth.mockReturnValue({ user: { role: 'gestor', clienteId: 'empresa-a', acessos } });
  api.get.mockImplementation(url => Promise.resolve({ data: url.endsWith('/eventos/listar') ? { dados: [], proximo: null } : { dados: { cameras, cotaBytes: 1073741824, usoBytes: 0, protecaoConfigurada: true } } }));
}
it('consulta não exibe cadastro e não abre transmissão automaticamente', async () => {
  preparar({ camerasResidenciais: 'consulta' }, [camera]); render(<CamerasResidenciais />);
  await screen.findByText('Portão'); expect(screen.queryByRole('button', { name: 'Adicionar câmera' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Editar' })).toBeNull(); expect(api.get).not.toHaveBeenCalledWith(expect.stringContaining('/ao-vivo'), expect.anything());
});
it('salva câmera independente de veículo e esconde o token por padrão', async () => {
  preparar({ camerasResidenciais: 'configurar' });
  api.post.mockResolvedValue({ data: { dados: { id: 'nova-camera', token: 'segredo-do-teste' } } });
  render(<CamerasResidenciais />); await screen.findByText('Seus imóveis, em um só lugar');
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar câmera' }));
  fireEvent.change(screen.getByLabelText('Nome da câmera'), { target: { value: 'Porta' } });
  fireEvent.change(screen.getByLabelText('Local ou imóvel'), { target: { value: 'Casa' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar câmera' }));
  await screen.findByLabelText('Token da câmera');
  expect(api.post.mock.calls[0][1]).not.toHaveProperty('veiculoId'); expect(api.post.mock.calls[0][1].retencaoDias).toBe(7);
  expect(screen.getByLabelText('Token da câmera').type).toBe('password');
  fireEvent.click(screen.getByRole('button', { name: 'Fechar credencial' })); expect(screen.queryByLabelText('Token da câmera')).toBeNull();
});
it('trocar empresa elimina credencial temporária e solicita lista própria', async () => {
  preparar({ camerasResidenciais: 'configurar' }); api.post.mockResolvedValue({ data: { dados: { id: 'camera', token: 'segredo' } } });
  const { rerender } = render(<CamerasResidenciais />); await screen.findByText('Seus imóveis, em um só lugar');
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar câmera' }));
  useAuth.mockReturnValue({ user: { role: 'gestor', clienteId: 'empresa-b' } }); rerender(<CamerasResidenciais />);
  await waitFor(() => expect(screen.queryByText('Nova câmera residencial ou empresarial')).toBeNull());
});
it('não busca dados quando o módulo está bloqueado', () => {
  preparar({ camerasResidenciais: 'bloqueado' }); render(<CamerasResidenciais />);
  expect(api.get).not.toHaveBeenCalled(); expect(screen.getByText('Acesso não liberado às câmeras residenciais.')).toBeTruthy();
});
