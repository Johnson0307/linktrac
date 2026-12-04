require('dotenv').config();
const express = require('express');
const cors = require('cors');
const connectDB = require('./database/connection');
const veiculoRoutes = require('./routes/veiculoRoutes');
const rastreamentoRoutes = require('./routes/rastreamentoRoutes');
const authRoutes = require('./routes/authRoutes');
const usuarioRoutes = require('./routes/usuarioRoutes');
const clienteRoutes = require('./routes/clienteRoutes');

const app = express();
const PORT = process.env.PORT || 5000;

// Conectar com o banco de dados
connectDB();

// Middlewares
const corsOptions = {
  // Aceita múltiplas origens em desenvolvimento e também requisições do browser via preflight
  origin: (origin, callback) => {
    const allowed = [
      process.env.FRONTEND_URL || 'http://localhost:5173',
      'http://localhost:5173',
      'http://localhost:5175',
      'http://localhost:3000',
      'http://localhost:8080',
      undefined, // permite requests sem origem (ex: mobile, curl)
    ];

    // origin pode ser undefined em algumas situações (ex: same-origin/curl)
    if (!origin) return callback(null, true);
    if (allowed.includes(origin)) return callback(null, true);
    return callback(new Error(`CORS origin not allowed: ${origin}`));
  },
  credentials: true,
};
app.use(cors(corsOptions));
const lerJson = express.json();
app.use((req, res, next) => {
  if (/^\/api\/integracao\/cameras-residenciais(?:\/|$)/i.test(req.path)) return next();
  if (req.method === 'POST' && /^\/api\/cameras-residenciais\/[a-f0-9]{24}\/eventos\/?$/i.test(req.path)) return next();
  if (req.method === 'POST' && /^\/api\/(?:cameras-residenciais|integracao\/cameras-residenciais)\/eventos\/[a-f0-9]{24}\/clipe\/?$/i.test(req.path)) return next();
  if (req.method === 'POST' && /^\/api\/(?:notas-entrada\/receber|parceiros\/v1\/notas\/receber)\/?$/i.test(req.path)) return next();
  if (req.method === 'PATCH' && /^\/api\/tms\/paradas\/[^/]+\/status\/?$/i.test(req.path)) return next();
  if (req.method === 'POST' && /^\/api\/conteineres\/anexos\/[a-f0-9]{24}\/?$/i.test(req.path)) return next();
  if (req.method === 'POST' && /^\/api\/conteineres\/importar\/(previa|confirmar)\/?$/i.test(req.path)) return next();
  return lerJson(req, res, next);
});
app.use(require('./middlewares/auditoriaMiddleware').auditar);
app.use('/api/parceiros/v1', require('./routes/parceiroRoutes'));
// O app valida a credencial própria e o escopo atual da empresa em cada chamada.
app.use('/api/motorista-app', require('./routes/motoristaAppRoutes'));
app.use('/api', require('./middlewares/acessosMiddleware').controlarAcessos);

// Rotas da API
app.use('/api/auth', authRoutes);
app.use('/api/veiculos', veiculoRoutes);
app.use('/api/rastreamento', rastreamentoRoutes);
app.use('/api/usuarios', usuarioRoutes);
app.use('/api/cliente', clienteRoutes);
app.use('/api/espelhamentos', require('./routes/espelhamentoRoutes'));
app.use('/api/historicos', require('./routes/historicosRoutes'));
app.use('/api/painel', require('./routes/painelRoutes'));
app.use('/api/familia', require('./familia/rotas').web);
app.use('/api/familia-dispositivo', require('./familia/rotas').aparelho);
app.use('/api/jornada', require('./routes/jornadaRoutes'));
app.use('/api/motoristas', require('./routes/motoristaRoutes'));
app.use('/api/assistente-manutencao', require('./operacao/agenteRotas').router);
app.use('/api/tms', require('./operacao/tms'));
app.use('/api/notas-entrada', require('./operacao/notasEntrada').router);
app.use('/api/conteineres', require('./operacao/conteineres').router);
app.use('/api/cameras-residenciais', require('./operacao/camerasResidenciais').web);
app.use('/api/integracao/cameras-residenciais', require('./operacao/camerasResidenciais').aparelho);
app.use('/api/operacao', require('./operacao/rotas').router);
app.use('/api/integracao', require('./operacao/integracao'));
app.use('/api/relatorios', require('./operacao/relatorios').router);
app.get('/api/documentacao', (req, res) => res.json(require('./operacao/documentacao').openapi));
app.get('/api/recursos', require('./middlewares/authMiddleware').authenticate, (req, res) => res.json({ sucesso: true, dados: require('./operacao/documentacao').disponibilidade }));
require('./operacao/automacoes').iniciarWorker();
require('./operacao/agenteMonitor').iniciarMonitor();
require('./operacao/receptorTraccar').iniciarReceptorTraccar();
require('./services/cadastroFinanceiro').iniciarCobranca();
require('./services/pushMotorista').iniciarWorker();

// Iniciar servidor
app.listen(PORT, () => {
  console.log(`✅ </LINKTRAC> PRIME - Backend rodando na porta ${PORT}`);
});
