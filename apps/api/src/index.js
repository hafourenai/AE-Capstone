import http from 'node:http';
import express from 'express';
import { Server } from 'socket.io';
import { env } from './config.js';
import { openDatabase } from './database.js';
import { WAHAClient } from './services/waha.js';
import { OrderComplaintBridge } from './services/orderComplaintBridge.js';
import { CatalogService } from './services/catalog.js';
import { MenuMatcher } from './menuMatcher.js';
import { LLMClient } from './llm.js';
import { MultiAccountGroqProvider, HybridLLMOrchestrator } from './services/llmPool.js';
import { BotHandler } from './bot.js';
import { TemplateStore } from './templates.js';
import { StateStore } from './state.js';
import { MessageLogger } from './logger.js';
import { registerTrackingNamespace } from './services/tracking.js';
import { setupHTTPMiddleware } from './middleware/http.js';
import { auth, socketAuth, panelOriginGuard, panelSocketOriginGuard } from './middleware/auth.js';
import { createSystemRouter } from './routes/system.js';
import { createPublicRouter } from './routes/public.js';
import { createCatalogRouter } from './routes/catalog.js';
import { createBranchRouter } from './routes/branches.js';
import { createSettingsRouter } from './routes/settings.js';
import { createLearningRouter } from './routes/learning.js';
import { createRecordsRouter } from './routes/records.js';
import { createDashboardRouter } from './routes/dashboard.js';
import { createWhatsAppRouter } from './routes/whatsapp.js';
import { createFsIntegrationRouter } from './routes/fsIntegration.js';
import { createIntegrationsRouter, createMessagePipeline } from './routes/integrations.js';

const db = openDatabase(env.dbPath);
const waha = new WAHAClient(env.wahaBaseUrl, env.wahaApiKey, env.wahaSession);
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: env.origins, methods: ['GET', 'POST', 'PATCH', 'PUT'] } });
const waPanelNs = io.of('/wa-panel');
waPanelNs.use(panelSocketOriginGuard(env.origins));
const trackNs = registerTrackingNamespace(io, db);
const templates = new TemplateStore(db);
const bridge = new OrderComplaintBridge(db, waha, io, { publicWebUrl: env.publicWebUrl, templates });
const catalog = new CatalogService({ url: env.catalogUrl, ttlMs: env.catalogTtlMs, db, maxDrop: Number(process.env.MENU_SYNC_MAX_DROP || 0.5) });
const menuMatcher = new MenuMatcher({ getMenus: () => catalog.getMenus() });
const stateStore = new StateStore(db);
const localLlm = new LLMClient({
  baseUrl: env.aiBaseUrl,
  model: env.aiModel,
  apiKey: env.aiApiKey,
  timeoutMs: env.aiTimeoutMs,
});

const groqProvider = new MultiAccountGroqProvider({
  apiKeys: env.groqApiKeys,
  model: env.groqModel,
  baseUrl: env.groqBaseUrl,
  timeoutMs: env.groqTimeoutMs,
  cooldownMs: env.groqCooldownMs,
});

const llm = new HybridLLMOrchestrator({
  localClient: localLlm,
  groqProvider,
  preferGroq: env.groqEnabled,
});

const messageLogger = new MessageLogger(db);
const bot = new BotHandler({
  db,
  catalog,
  matcher: menuMatcher,
  llm,
  bridge,
  templates,
  state: stateStore,
  logger: console,
});

catalog.init().catch(err => console.error('[CATALOG] init error:', err.message));

const messageRateBuckets = new Map();
const lastWebhookAt = { value: null };
const llmHealthCheckedAt = { value: null };

async function refreshLLMHealth() {
  await llm.health();
  llmHealthCheckedAt.value = new Date().toISOString();
}
refreshLLMHealth();
setInterval(refreshLLMHealth, env.llmHealthCheckMs).unref();

function resumeExpiredConversations() {
  const expired = db.prepare("SELECT id FROM whatsapp_conversations WHERE state != 'AI_ACTIVE' AND paused_until IS NOT NULL AND paused_until <= CURRENT_TIMESTAMP").all();
  if (!expired.length) return;
  db.prepare("UPDATE whatsapp_conversations SET state='AI_ACTIVE', paused_until=NULL, bot_state='IDLE', draft_order_json=NULL, fail_count=0, handoff=0, updated_at=CURRENT_TIMESTAMP WHERE state != 'AI_ACTIVE' AND paused_until IS NOT NULL AND paused_until <= CURRENT_TIMESTAMP").run();
  expired.forEach(({ id }) => {
    io.to('admins').emit('whatsapp:conversation-updated', { conversationId: id, state: 'AI_ACTIVE' });
    waPanelNs.emit('whatsapp:conversation-updated', { conversationId: id, state: 'AI_ACTIVE' });
  });
}
setInterval(resumeExpiredConversations, 15_000).unref();

if (env.whatsappRetentionDays > 0) {
  db.prepare("DELETE FROM whatsapp_messages WHERE created_at < datetime('now', ?)")
    .run(`-${env.whatsappRetentionDays} days`);
  db.prepare("DELETE FROM whatsapp_pending_actions WHERE status != 'PENDING' AND created_at < datetime('now', ?)")
    .run(`-${env.whatsappRetentionDays} days`);
  db.prepare("DELETE FROM wa_processed_messages WHERE received_at < datetime('now', '-7 days')").run();
  db.prepare("DELETE FROM wa_message_logs WHERE created_at < datetime('now', ?)")
    .run(`-${env.whatsappRetentionDays} days`);
  db.prepare("DELETE FROM failed_messages WHERE resolved = 1 AND created_at < datetime('now', ?)")
    .run(`-${env.whatsappRetentionDays} days`);
}

const messagePipeline = createMessagePipeline({ db, waha, io, waPanelNs, bot, stateStore, templates, messageLogger, env, messageRateBuckets });

setupHTTPMiddleware(app, env.origins);

const api = express.Router();
// QRIS is sent as a data URL; allow a larger body only for this authenticated endpoint.
api.put('/admin/settings/payment', express.json({ limit: '2mb', verify: (req, _res, buffer) => { req.rawBody = buffer; } }));
app.use('/api/v1', api);

const authMiddleware = auth(env.jwtSecret);
const panelGuard = panelOriginGuard(env.origins, env.jwtSecret);

api.use(createSystemRouter({ env }));
api.use(createPublicRouter({ db, catalog }));
// Protect only admin URLs, including admin routes in mixed public/admin routers.
api.use('/admin', authMiddleware);
api.use(createCatalogRouter({ catalog, menuMatcher }));
api.use(createBranchRouter({ db }));
api.use(createSettingsRouter({ db }));
api.use(createLearningRouter({ db, messageLogger, env }));
api.use(createRecordsRouter({ db, waha, io, trackNs, templates, publicWebUrl: env.publicWebUrl }));
api.use(createDashboardRouter({ db }));
api.use(createWhatsAppRouter({ db, waha, io, waPanelNs, env, panelGuard, templates, trackNs, publicWebUrl: env.publicWebUrl }));
api.use(createFsIntegrationRouter({ db, waha, io, waPanelNs, env }));

api.use((req, res, next) => { res.locals.db = db; next(); });
api.use(createIntegrationsRouter({ waha, env, messagePipeline, llm, llmHealthCheckedAt, lastWebhookAt, refreshLLMHealth }));

io.use(socketAuth(env.jwtSecret));
io.on('connection', socket => socket.join('admins'));

server.listen(env.port, () => console.log(`Sambal Joelid API listening on :${env.port}`));
