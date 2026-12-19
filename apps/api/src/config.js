import 'dotenv/config';

const corsOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173,https://sambal-joelid.vercel.app').split(',').map(s => s.trim()).filter(Boolean);
const defaultPublicWebUrl = corsOrigins.find(o => !o.includes('admin.')) || corsOrigins[0] || 'http://localhost:5173';

export const env = {
  port: Number(process.env.PORT || 3001),
  dbPath: process.env.CUSTOMER_MODULE_DB_PATH || './data/customer-module.sqlite',
  jwtSecret: process.env.JWT_SECRET || 'development-only-change-me',
  password: process.env.ADMIN_PASSWORD || 'change-this-before-production',
  fsIntegrationId: process.env.FS_INTEGRATION_ID || 'sambal-joelid-fs',
  fsIntegrationKey: process.env.FS_INTEGRATION_KEY || 'development-fs-integration-key',
  origins: corsOrigins,
  publicWebUrl: (process.env.PUBLIC_WEB_URL || defaultPublicWebUrl).trim().replace(/\/+$/, ''),
  wahaBaseUrl: process.env.WAHA_BASE_URL || 'http://127.0.0.1:3000',
  wahaApiKey: process.env.WAHA_API_KEY || 'development-waha-key',
  wahaWebhookSecret: process.env.WAHA_WEBHOOK_SECRET || 'development-webhook-secret',
  wahaSession: process.env.WAHA_SESSION_NAME || 'sambal-joelid',
  aiBaseUrl: process.env.AI_BASE_URL || 'http://127.0.0.1:8080/v1',
  aiModel: process.env.AI_MODEL || 'qwen2.5-1.5b-instruct',
  aiApiKey: process.env.AI_API_KEY || '',
  aiTimeoutMs: Number(process.env.AI_TIMEOUT_MS || 90000),
  groqEnabled: String(process.env.GROQ_ENABLED || 'true').toLowerCase() === 'true',
  groqApiKeys: (process.env.GROQ_API_KEYS || '').split(',').map(s => s.trim()).filter(Boolean),
  groqModel: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
  groqBaseUrl: process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1',
  groqTimeoutMs: Number(process.env.GROQ_TIMEOUT_MS || 12000),
  groqCooldownMs: Number(process.env.GROQ_COOLDOWN_SECONDS || 60) * 1000,
  whatsappDebounceMs: Number(process.env.WHATSAPP_DEBOUNCE_MS || 4000),
  llmHealthCheckMs: Number(process.env.LLM_HEALTH_CHECK_MS || 120000),
  replyDelayMinMs: Number(process.env.WHATSAPP_REPLY_DELAY_MIN_MS || 1000),
  replyDelayMaxMs: Number(process.env.WHATSAPP_REPLY_DELAY_MAX_MS || 3000),
  testSetPath: process.env.TEST_SET_PATH || './data/admin-labeled-testset.jsonl',
  whatsappRateWindowMs: Number(process.env.WHATSAPP_RATE_LIMIT_WINDOW_SECONDS || 60) * 1000,
  whatsappRateMax: Number(process.env.WHATSAPP_RATE_LIMIT_MAX_MESSAGES || 8),
  whatsappRetentionDays: Number(process.env.WHATSAPP_MESSAGE_RETENTION_DAYS || 30),
  adminPauseSeconds: Number(process.env.WHATSAPP_ADMIN_PAUSE_SECONDS || 180),
  catalogUrl: process.env.MENU_CSV_URL || '',
  catalogTtlMs: Number(process.env.MENU_SYNC_INTERVAL_MS || 300000),
  bankName: process.env.PAYMENT_BANK_NAME || '',
  bankAccount: process.env.PAYMENT_BANK_ACCOUNT || '',
  bankHolder: process.env.PAYMENT_BANK_HOLDER || '',
};

if (process.env.NODE_ENV === 'production' && (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'development-only-change-me')) {
  throw new Error('JWT_SECRET wajib diatur dengan nilai acak yang kuat pada production.');
}
if (process.env.NODE_ENV === 'production' && (!process.env.WAHA_API_KEY || !process.env.WAHA_WEBHOOK_SECRET)) {
  throw new Error('WAHA_API_KEY dan WAHA_WEBHOOK_SECRET wajib diatur pada production.');
}
if (process.env.NODE_ENV === 'production' && (!process.env.FS_INTEGRATION_KEY || process.env.FS_INTEGRATION_KEY === 'development-fs-integration-key')) {
  console.warn('[CONFIG] FS_INTEGRATION_KEY belum diatur dengan nilai acak yang kuat untuk integrasi FS.');
}
