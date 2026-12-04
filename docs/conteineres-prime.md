# Contêineres e locações — Linktrac Prime

Comparação com o painel LinkConteiner observada em 04/12/2026. Implementação própria no módulo `/conteineres`, sem copiar cadastros, senhas, posições ou movimentações do outro sistema. Dados separados por empresa; a liberação segue o módulo **Entregas, rotas e contêineres**.

## Operação

1. Cadastre os clientes de locação (nome, CPF/CNPJ, endereço, contato e situação). São clientes operacionais, sem criar contas de acesso SaaS.
2. Cadastre o patrimônio: número único dentro da empresa, capacidade em m³ e observações. O contêiner começa vazio na base.
3. Abra o CTR com cliente, endereço/local no mapa, valor, vencimento e prazo de 1 a 365 dias. O padrão é 30 dias. O contêiner é reservado e não pode ser alugado simultaneamente em outro CTR.
4. Confirme a entrega pela central ou despache a rota. Em um despacho ativo, confirme as etapas na tela Envios; não é permitido quebrar a sequência pela ação direta.
5. Solicite a retirada; confirme o recolhimento; após descarregar, registre o retorno vazio à base. A nova locação não altera a antiga.
6. Trocas de cheios/vazios com simulação de capacidade continuam disponíveis no TMS existente, em Roteirização de entregas. O patrimônio de locação e a simulação do TMS são fluxos separados; não há sincronização automática de movimentos entre eles.

O CTR deste módulo é registro operacional interno. Não há transmissão automática para SLU, SINIR ou órgãos ambientais.

## Mapa, prazos e rotas

- Mapa com locais informados nos CTRs, caminhões da própria empresa e horário da última posição. As coordenadas do CTR não são rastreamento GPS da caçamba.
- Camadas de ruas/satélite/trânsito usam a configuração atual da Prime. Zoom pela roda do mouse e expansão de tela. A concentração de caçambas é mostrada por círculos translúcidos sobrepostos.
- Indicadores de rua, base, entregas pendentes, retiradas solicitadas, atenção e vencimento. Prazos calculados por dias civis em Brasília: dia 25–28 atenção, 29–30 urgente e 31+ vencido para locações de 30 dias. Outros prazos usam os últimos cinco e dois dias respectivamente.
- Escolha até 20 paradas para uma rota ou até 100 tarefas e 20 caminhões para distribuir a frota. A sugestão é heurística, não uma promessa de ótimo global. Cada rota tem até 20 tarefas e deve ser revisada antes do despacho.
- O percurso usa o OSRM configurado. Sem provedor, a resposta informa estimativa em linha reta. Não inventa trajeto por ruas, trânsito nem restrições de caminhão.
- A otimização de frota considera de 1 a 10 unidades por caminhão, com saída vazia na base configurada. Entregas carregam os contêineres patrimoniais reservados; coletas ocupam a capacidade. O plano acrescenta visitas à base para descarregar cheios e carregar os próximos vazios. Não considera peso, volume agregado, dimensões, restrições de caminhão ou tráfego em tempo real. A distribuição e a ordem usam heurísticas de proximidade, sem garantia de ótimo global.
- A confirmação de despacho grava as mesmas tarefas e visitas à base em uma transação. O motorista confirma cada etapa na ordem. Carregar muda os vazios reservados para trânsito; descarregar libera os cheios coletados como vazios na base. A descarga direta fica bloqueada enquanto fizer parte de um envio ativo. O estoque interno acompanha esse roteiro; a simulação de trocas do TMS continua independente.
- O painel segue o estilo do LinkConteiner: navegação vertical, mapa sempre visível, listas/formulários em gaveta, marcadores com identificação e legenda, cartões por caminhão, totais de distância/tempo e viagens à base. Sem roteador, os planos aparecem tracejados com distâncias em linha reta e tempos aproximados a 30 km/h. Cada atendimento e visita à base com carga ou descarga reserva 10 minutos.
- Veículo e motorista ocupados não recebem despacho concorrente. O motorista autenticado recebe apenas as tarefas atribuídas a ele, sem valores, dados fiscais ou contratos.

## Alertas

- Alertas de prazo e solicitação de retirada são calculados na consulta. Registrar providência guarda ciência e observação, sem dar baixa na operação. Mudança de categoria pode gerar novo alerta.
- Parada sem CTR começa desabilitada. Habilite em Financeiro → Configuração após cadastrar a localização da base. Exige último GPS de até cinco minutos, velocidades até 3 km/h, pelo menos cinco minutos de observações em até 100 m, sem lacunas acima de três minutos e fora de 200 m da base e dos CTRs ativos. A regra é uma indicação para conferência, não prova de serviço irregular.
- Esta versão atualiza as telas a cada 30 segundos. Alertas não são enviados automaticamente por WhatsApp ou push pelo módulo de locações.

## Financeiro, notas e contratos

- CTR com valor gera um título interno; sem valor aparece em CTRs sem valor, para o gestor preencher depois.
- Baixa manual parcial ou integral, com data e referência. Não permite pagar acima do saldo nem repetir a referência no mesmo título.
- Importação CSV em duas etapas: conferir e confirmar. Modelo `referencia;titulo;data;valor`, datas AAAA-MM-DD, valores em reais (decimal com vírgula em CSV separado por ponto e vírgula). Até 1.000 linhas, sem campos entre aspas. Todas as linhas são aplicadas numa transação ou nenhuma é aplicada. Referências e hash do arquivo evitam duplicações.
- Esperado por vencimento e recebido por data do pagamento, períodos de 6, 12 ou 24 meses e mês seguinte previsto.
- Registro manual de NFS-e emitida externamente, número, data e anexos. Endereço HTTPS do emissor é configurado pela empresa. Não há emissão fiscal automática.
- Modelo textual de contrato e minuta com os dados de empresa, cliente, CTR, contêiner, valor e prazo preservados na geração. A impressão/salvar PDF é pelo navegador. Não há assinatura nem envio automático. A funcionalidade Word/Asaas já existente na Prime permanece em Dados da empresa.
- Títulos de locação não são enviados automaticamente ao Asaas. Esta entrega não cria cobranças bancárias nem movimenta contas.

## Comprovantes, relatórios e ajuda

- Até cinco anexos JPEG/PNG/PDF/XML de até 1 MB por registro; download privado autenticado como arquivo. Não é aceito conteúdo HTML ativo. Motorista anexa somente em CTRs das próprias tarefas.
- Relatório de locações com período, situação, busca, caminhão e motorista; entrega/retirada, responsável e dias, CSV compatível com Excel e impressão/PDF. Campos que começam com fórmulas são protegidos no CSV.
- Chamados internos com assunto, descrição, anexos, respostas e situação. O registro fica na empresa; não aciona atendimento externo automaticamente.
- Histórico independente preserva o estado anterior e novo de cada alteração, usuário, data e horário. Não há exclusão de patrimônio ou de locações pela tela.

## Validação e limites

Testes locais com MongoDB temporário em replica set: isolamento entre empresas, concorrência no despacho, reserva exclusiva, sequência, pagamentos, importação atômica, cancelamento, arquivos privados e ciclo de locação.

A consulta geral limita a visão a 5.000 registros, sinalizando visão parcial. Não usar os totais como fechamento se o limite for atingido. Anexos também têm limite de consulta de 5.000. Homologação com uma operação real, testes de restauração e paginação de grandes carteiras continuam necessários antes de operação em escala.
