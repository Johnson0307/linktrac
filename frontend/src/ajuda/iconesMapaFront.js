export const veiculosMapa = {
  carro: ['🚗', 'Carro'], caminhonete: ['🛻', 'Caminhonete'], caminhao: ['🚚', 'Caminhão'],
  carreta: ['🚛', 'Carreta'], van: ['🚐', 'Van'], onibus: ['🚌', 'Ônibus'],
  moto: ['🏍️', 'Moto'], bicicleta: ['🚲', 'Bicicleta'], trator: ['🚜', 'Trator'],
  escavadeira: ['🚧', 'Escavadeira'], empilhadeira: ['📦', 'Empilhadeira'], guindaste: ['🏗️', 'Guindaste'],
  'pa-carregadeira': ['🚜', 'Pá carregadeira'],
  'hatch': ['🚘', 'Hatchback'],
  'suv': ['🚘', 'SUV'],
  'esportivo': ['🚘', 'Carro esportivo'],
  'taxi': ['🚘', 'Táxi'],
  'viatura': ['🚘', 'Viatura policial'],
  'betoneira': ['🚘', 'Caminhão betoneira'],
  'basculante': ['🚘', 'Caminhão basculante'],
  'tanque': ['🚘', 'Caminhão tanque'],
  'prancha': ['🚘', 'Caminhão plataforma'],
  'porta-conteiner': ['🚘', 'Caminhão porta-contêiner'],
  'colheitadeira': ['🚘', 'Colheitadeira'],
  'pulverizador': ['🚘', 'Pulverizador agrícola'],
  'retroescavadeira': ['🚘', 'Retroescavadeira'],
  'motoniveladora': ['🚘', 'Motoniveladora'],
  'bulldozer': ['🚘', 'Trator de esteira'],
  'compactador': ['🚘', 'Rolo compactador'],
  'plataforma-elevatoria': ['🚘', 'Plataforma elevatória'],
  'manipulador': ['🚘', 'Manipulador telescópico'],
  'helicoptero': ['🚘', 'Helicóptero'],
  'drone': ['🚘', 'Drone'],
  equipamento: ['⚙️', 'Máquina ou equipamento'], embarcacao: ['🚤', 'Embarcação'],
  ambulancia: ['🚑', 'Ambulância'], bombeiros: ['🚒', 'Caminhão de bombeiros'],
};

const iconesRealistas = new Set(Object.keys(veiculosMapa));

export const lugaresMapa = {
  casa: ['🏠', 'Casa'], empresa: ['🏢', 'Empresa'], igreja: ['⛪', 'Igreja'],
  escola: ['🏫', 'Escola'], hospital: ['🏥', 'Hospital'], posto: ['⛽', 'Posto de combustível'],
  garagem: ['🅿️', 'Garagem'], deposito: ['🏭', 'Depósito'], obra: ['🏗️', 'Obra'],
  referencia: ['📍', 'Ponto de referência'],
};

export function dadosIconeMapa(icone, padrao = 'caminhao') {
  if (icone?.tipo === 'personalizado' && /^data:image\/(png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(icone.imagem)) {
    return { imagem: icone.imagem, nome: 'Imagem personalizada' };
  }
  const tipo = icone?.tipo;
  const [simbolo, nome] = (Object.hasOwn(veiculosMapa, tipo) && veiculosMapa[tipo])
    || (Object.hasOwn(lugaresMapa, tipo) && lugaresMapa[tipo]) || veiculosMapa[padrao] || lugaresMapa[padrao];
  const escolhido = Object.hasOwn(veiculosMapa, tipo) ? tipo : Object.hasOwn(lugaresMapa, tipo) ? tipo : padrao;
  if (iconesRealistas.has(escolhido)) {
    return { simbolo, nome, imagem: `/icones-veiculos/${escolhido}.webp` };
  }
  return { simbolo, nome };
}

export function criarIconeMapa(icone, padrao) {
  const { imagem, simbolo } = dadosIconeMapa(icone, padrao);
  const elemento = document.createElement(imagem ? 'img' : 'span');
  elemento.className = 'icone-mapa';
  elemento.setAttribute('aria-hidden', 'true');
  if (imagem) {
    elemento.src = imagem;
    elemento.alt = '';
  } else elemento.textContent = simbolo;
  return elemento;
}
