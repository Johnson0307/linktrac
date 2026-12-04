# Recebimento de NF-e para roteirização

O módulo `/notas-entrada` recebe XML do sistema emissor e exige conferência humana antes de criar paradas no TMS. Não emite NF-e, não consulta a Receita/Sefaz e não altera dados do emissor.

## Preparar cada empresa

1. Cadastrar seu CNPJ na Prime e liberar Entregas com configuração.
2. A administração Linktrac gera uma chave exclusiva para o emissor em Clientes → Integrações, permissão `notas:receber`. Chaves antigas não ganham essa permissão automaticamente. A chave pertence a uma empresa, pode ser revogada e só seu hash fica no banco.
3. O emissor, ou um conector desenvolvido para ele, envia o XML após autorização e também os cancelamentos. Não há adaptadores de fornecedores específicos instalados por esta entrega. Se o emissor não envia eventos, será necessário implementar consulta periódica na API dele.
4. O cliente abre a nota na Prime, confere endereço/destinatário e seleciona até 50 documentos. Escolhe veículo e motorista opcional e cria paradas pendentes. A próxima tela é a roteirização existente, com essas paradas selecionadas. Sem coordenadas, é necessário localizar a entrega antes de calcular o trajeto.

## Contrato de entrada

`POST https://linktracbrasiliaprime.com.br/api/parceiros/v1/notas/receber`

Cabeçalhos: `Authorization: Bearer CHAVE_DA_EMPRESA` e `Content-Type: application/json`.

Corpo JSON: `{"origem":"Nome do emissor","xml":"XML completo processado"}`.

Um XML por chamada, até 500 KB, até 60 chamadas/minuto por empresa. Enviar NF-e modelo 55 de produção em `nfeProc`, com `protNFe/infProt` autorizado (100/150). Cancelamentos em `procEventoNFe`, evento 110111 com retorno 135/155. Não aceita DTD/entidades, NFC-e, NFS-e ou resumo de NF-e.

O CNPJ da conta precisa constar como emitente, destinatário, transportador ou autorizado no XML. No evento de cancelamento, é usado o CNPJ emitente da chave. Para notas emitidas pelo próprio cliente, configure a origem no ERP; a distribuição DF-e da Sefaz não substitui essa fonte para recuperar suas próprias notas.

Resposta 200: `sucesso`, `dados` e `repetida`. Reenvio do XML idêntico é idempotente por empresa/chave. XML diferente para chave existente retorna 409 e preserva o anterior. Uma nota cancelada nunca é reativada pelo reenvio da autorização. Cancelamento pode chegar antes da nota, criando um impedimento persistente. Respeitar 429 e repetir com espera; não repetir erros de validação sem corrigi-los.

Documentação OpenAPI: `/api/parceiros/v1/documentacao`.

## Integridade e limites

Os campos estruturais, chave/dígito, modelo, protocolo informado e ambiente são conferidos. Não há validação criptográfica da assinatura ou consulta independente à Sefaz: o módulo depende do emissor autenticado e autorizado. Não envia manifestação de destinatário. Credenciais/certificado fiscal não são solicitados neste módulo.

Cada empresa tem armazenamento separado, consulta paginada de 50 e download autenticado do XML. O sistema registra origem, identidade de recepção, data e responsável pela conferência. Criação em lote é transacional e notas não entram duas vezes no TMS. Cancelamento recebido cancela somente paradas abertas da mesma chave/empresa; entregas concluídas permanecem no histórico. Mudanças de situação no emissor só são conhecidas quando enviadas à Prime.

Não há sincronização fiscal nacional, emissão, averbação, CT-e/MDF-e ou assinatura de contratos por esta função. XML manual também está disponível. Documentos reais devem ser fornecidos somente por usuários e emissores autorizados pela empresa.
