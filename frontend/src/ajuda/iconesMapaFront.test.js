import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dadosIconeMapa, veiculosMapa } from './iconesMapaFront.js';

describe('catálogo de ícones de veículos', () => {
  it('possui arquivo local para todos os modelos', () => {
    expect(Object.keys(veiculosMapa).length).toBe(37);
    for (const tipo of Object.keys(veiculosMapa)) {
      const dados = dadosIconeMapa({ tipo });
      expect(dados.imagem).toBe(`/icones-veiculos/${tipo}.webp`);
      expect(existsSync(fileURLToPath(new URL(`../../public${dados.imagem}`, import.meta.url)))).toBe(true);
    }
  });
  it('preserva imagens personalizadas e referências', () => {
    const imagem = 'data:image/png;base64,AAAA';
    expect(dadosIconeMapa({ tipo: 'personalizado', imagem }).imagem).toBe(imagem);
    expect(dadosIconeMapa({ tipo: 'casa' }).imagem).toBeUndefined();
    expect(dadosIconeMapa(null).imagem).toBe('/icones-veiculos/caminhao.webp');
  });
});
