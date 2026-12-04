# Câmeras residenciais e empresariais — versão inicial

Menu **Operação → Câmeras residenciais** (`/cameras-residenciais`). Independente de veículos e da videotelemetria. Cadastro não implica homologação ou conexão automática com um fabricante.

## Preparação no servidor

- `CAMERAS_CHAVE_CRIPTOGRAFIA`: segredo exclusivo de 32 bytes em 64 caracteres hexadecimais, gerado e guardado somente na configuração privada do servidor. Exigido para guardar/reproduzir URL ao vivo. Preserve-o no backup privado; trocá-lo exige reconfigurar transmissões existentes. Nunca salvar em Git.
- `CAMERAS_COTA_MB`: cota lógica de clipes ativos por empresa, padrão 1024 MB; aceita inteiro de 1 a 10240. A cota não reserva capacidade física. Monitorar espaço, backups e crescimento total do MongoDB antes de vender armazenamento.
- MongoDB com replica set e transações, já utilizado pelo projeto. Clipes ficam em documentos separados, até 10 MiB cada, abaixo do limite BSON. Não são carregados na listagem.
- Publicação usa a API HTTPS existente. Nenhuma nova porta pública do imóvel, câmera ou VPS é necessária para receber eventos via HTTPS.
- O proxy reverso precisa aceitar uploads de **10 MiB** para os dois caminhos `.../eventos/<id>/clipe`. Configure limite de 11 MB para a requisição; o aplicativo continua limitando o conteúdo a 10 MiB. Não aumente o limite geral sem necessidade.

## Permissões

Módulo `camerasResidenciais`: consulta ou configuração. Administrador/gestor pode configurar; operador apenas consulta. Empresas e revendedoras inativas e módulos retirados bloqueiam novos acessos. Cada câmera tem token opaco individual, só seu hash é guardado. Renovação invalida a credencial anterior. Não colocar token em URL, console, log, e-mail ou repositório.

## Contrato de entrada para o integrador

Todas as chamadas usam estes cabeçalhos, por HTTPS:

```
x-camera-id: ID retornado no cadastro
x-camera-token: token individual mostrado uma única vez
```

1. `POST /api/integracao/cameras-residenciais/eventos`, `Content-Type: application/json` (até 8 KB):

```json
{
  "mensagemId": "gravador-portao-evento-0001",
  "tipo": "movimento",
  "dataHora": "2026-12-04T14:00:00-03:00"
}
```

Use a hora **real da ocorrência** com fuso e um ID persistente por evento. Tipos: movimento, pessoa, veiculo, intrusao, adulteracao, offline, manual, outro. São aceitas ocorrências dos últimos 30 dias e até cinco minutos no futuro por tolerância de relógio. A resposta traz `dados._id`. Um reenvio com o mesmo ID, tipo e horário não duplica; conteúdo conflitante retorna 409. A classificação vem do equipamento/integrador, sem IA de detecção no servidor Linktrac.

2. `POST /api/integracao/cameras-residenciais/eventos/<dados._id>/clipe`, corpo **binário**, `Content-Type: video/mp4` ou `video/webm`. Até 10 MiB. Não enviar multipart, base64 ou URL remota. Uma gravação por evento. Repetição dos mesmos bytes é idempotente; outro arquivo não substitui o original. O evento precisa pertencer à câmera autenticada. Validação do contêiner não garante codec decodificável: use H.264/AAC em MP4 ou codecs WebM compatíveis com os navegadores atendidos.

3. `POST /api/integracao/cameras-residenciais/heartbeat`, opcional, corpo `{}`. Atualiza último contato, sem atestar que o streaming está disponível.

Limites por processo/câmera/minuto: 60 eventos, 6 envios de clipe, 12 heartbeats. Retentar com espera em 429/503; não repetir indefinidamente erros 400/401/403/409/410. Não manter buffers sem limite no integrador. Em múltiplas réplicas da API, os limites de frequência são por processo; a cota de armazenamento é transacional e compartilhada no MongoDB.

## Ao vivo

A tela solicita a URL protegida com a sessão da empresa, registra acesso e reproduz HLS via HTTPS com HLS.js ou suporte nativo do Safari. Só carrega ao clicar em Ver ao vivo; fechar encerra o player. A URL é criptografada no banco e não aparece nas listagens/auditoria. O navegador autorizado recebe a URL para reproduzi-la; o provedor precisa restringir acesso, permitir CORS e fornecer todos os segmentos por HTTPS. Não é proxy ou sistema de autorização do fabricante.

RTSP/ONVIF não são executados pelo navegador. Exigem gravador/gateway compatível que publique HLS privado e encaminhe eventos/clipes. Nenhum gateway genérico foi instalado nesta entrega. Câmeras de nuvem fechada precisam de API/serviço autorizado do fabricante. Falta validar conexão, codecs e eventos com câmera/gravador físico antes de homologar um modelo.

## Retenção e operação

- Clipes: 1–30 dias **do recebimento**, padrão 7, limitados ao vencimento do evento. A redução de prazo encurta clipes existentes; o aumento só afeta novos. Sem vídeo contínuo de 24 horas.
- Metadados dos eventos: 30 dias do recebimento. Auditoria específica: 180 dias. Lista mostra 50 eventos por página e até 100 ações recentes.
- Vencimento bloqueia acesso imediatamente na API; TTL remove fisicamente depois. Backups têm política própria: restringir acesso, expirar cópias e reaplicar prazos numa restauração.
- Cota cheia rejeita novos clipes com 409. Sem cobrança, expansão ou exclusão antecipada automática para liberar espaço. Desativar câmera bloqueia novos envios/ao vivo; gravações anteriores permanecem privadas até vencer.
- Sem WhatsApp/push neste módulo, sem reconhecimento facial, vigilância automatizada ou comandos de câmera. A equipe pode cadastrar eventos e anexar gravações manualmente.

## Verificação

`node backend/scripts/verificar-cameras-isolado.js` executado a partir da raiz do projeto em Windows com MongoDB 8.2 instalado. Usa banco temporário próprio e contas sintéticas. Verifica isolamento, autenticação, transmissão criptografada, bytes do download, idempotência, cota concorrente, retenção, conferência, revogação e desativação. Não acessa produção nem comprova funcionamento de equipamento físico.
