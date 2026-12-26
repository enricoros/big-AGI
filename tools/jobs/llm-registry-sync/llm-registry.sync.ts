#!/usr/bin/env tsx
/**
 * LLM Registry Sync
 *
 * Monitors LLM vendors for model changes and sends notifications.
 * See README.md for full documentation.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type { AixAPI_Access } from '~/modules/aix/server/api/aix.wiretypes';
import type { ModelDescriptionSchema } from '~/modules/llms/server/llm.server.types';
import { listModelsRunDispatch } from '~/modules/llms/server/listModels.dispatch';

// ============================================================================
// Types & Constants
// ============================================================================

const DB_PATH = path.join(__dirname, 'llm-registry.db');

// Default services config - llm-services.json in the same directory as the script (and the DB); used when no --config/--dialect is given
const DEFAULT_CONFIG_PATH = path.join(__dirname || process.cwd(), 'llm-services.json');

const COLORS = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
} as const;

interface CliOptions {
  config?: string;
  dialect?: string;
  key?: string;
  host?: string;
  format: 'table' | 'json';
  verbose: boolean;
  posthogKey?: string;
  discordWebhook?: string;
  notifyFilters?: string;
  validate?: boolean;
  exportDbPath?: string;  // --export-db <path>: read-only DB dump (no API calls, no sync)
}

interface StoredModel {
  id: string;
  vendor: string;
  service: string;
  label: string;
  first_seen: string;
  last_seen: string;
  deleted_at: string | null;
  created: number | null;
  updated: number | null;
  pub_date: string | null;
  context_window: number | null;
  max_completion_tokens: number | null;
  interfaces: string | null;
  description: string | null;
  benchmark_elo: number | null;
  benchmark_mmlu: number | null;
  price_input: number | null;
  price_output: number | null;
  original_json: string;
}

interface ModelChanges {
  new: ModelDescriptionSchema[];
  updated: ModelDescriptionSchema[];
  deleted: ModelDescriptionSchema[];
  unchanged: ModelDescriptionSchema[];
}

interface SyncResult {
  success: boolean;
  count?: number;
  changes?: ModelChanges;
  error?: string;
}

// ============================================================================
// Database Layer
// ============================================================================

function extractSimplePrice(price: any): number | null {
  if (!price) return null;
  if (typeof price === 'number') return price;
  if (price === 'free') return 0;
  if (Array.isArray(price) && price.length > 0) return extractSimplePrice(price[0].price);
  return null;
}

/** Idempotent schema migration: adds a column if it doesn't already exist. Safe to call on every run. */
function ensureColumn(db: DatabaseSync, table: string, column: string, columnDef: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column))
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${columnDef}`);
}

function initDatabase(): DatabaseSync {
  const db = new DatabaseSync(DB_PATH);

  db.exec(`
      CREATE TABLE IF NOT EXISTS models
      (
          id                    TEXT NOT NULL,
          vendor                TEXT NOT NULL,
          service               TEXT NOT NULL,
          label                 TEXT NOT NULL,
          first_seen            TEXT NOT NULL,
          last_seen             TEXT NOT NULL,
          deleted_at            TEXT,
          created               INTEGER,
          updated               INTEGER,
          pub_date              TEXT,
          context_window        INTEGER,
          max_completion_tokens INTEGER,
          interfaces            TEXT,
          description           TEXT,
          benchmark_elo         REAL,
          benchmark_mmlu        REAL,
          price_input           REAL,
          price_output          REAL,
          original_json         TEXT NOT NULL,
          PRIMARY KEY (id, vendor, service)
      )
  `);

  db.exec(`
      CREATE TABLE IF NOT EXISTS sync_history
      (
          id             INTEGER PRIMARY KEY AUTOINCREMENT,
          timestamp      TEXT    NOT NULL,
          services       TEXT    NOT NULL,
          models_found   INTEGER NOT NULL,
          models_new     INTEGER NOT NULL,
          models_updated INTEGER NOT NULL,
          models_deleted INTEGER NOT NULL
      )
  `);

  // Migrations for existing DBs (safe no-ops on fresh DBs that already have the column from CREATE TABLE).
  ensureColumn(db, 'models', 'pub_date', 'TEXT');

  return db;
}

function getExistingModels(
  db: DatabaseSync,
  vendor: string,
  service: string,
): Map<string, StoredModel> {
  const models = new Map<string, StoredModel>();
  const stmt = db.prepare('SELECT * FROM models WHERE vendor = ? AND service = ?');
  const rows = stmt.all(vendor, service) as unknown as StoredModel[];
  for (const row of rows) {
    models.set(row.id, row);
  }
  return models;
}

function saveChanges(
  db: DatabaseSync,
  vendor: string,
  service: string,
  changes: ModelChanges,
  timestamp: string,
): void {
  if (changes.new.length > 0) {
    const stmt = db.prepare(`
        INSERT INTO models (id, vendor, service, label, first_seen, last_seen, created, updated, pub_date,
                            context_window, max_completion_tokens, interfaces, description,
                            benchmark_elo, benchmark_mmlu, price_input, price_output, original_json, deleted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
        ON CONFLICT (id, vendor, service) DO UPDATE SET
            label                 = excluded.label,
            last_seen             = excluded.last_seen,
            created               = excluded.created,
            updated               = excluded.updated,
            pub_date              = excluded.pub_date,
            context_window        = excluded.context_window,
            max_completion_tokens = excluded.max_completion_tokens,
            interfaces            = excluded.interfaces,
            description           = excluded.description,
            benchmark_elo         = excluded.benchmark_elo,
            benchmark_mmlu        = excluded.benchmark_mmlu,
            price_input           = excluded.price_input,
            price_output          = excluded.price_output,
            original_json         = excluded.original_json,
            deleted_at            = NULL
    `);

    for (const model of changes.new) {
      stmt.run(
        model.id,
        vendor,
        service,
        model.label,
        timestamp,
        timestamp,
        model.created ?? null,
        model.updated ?? null,
        model.pubDate ?? null,
        model.contextWindow ?? null,
        model.maxCompletionTokens ?? null,
        model.interfaces ? JSON.stringify(model.interfaces) : null,
        model.description ?? null,
        model.benchmark?.cbaElo ?? null,
        null,
        extractSimplePrice(model.chatPrice?.input),
        extractSimplePrice(model.chatPrice?.output),
        JSON.stringify(model),
      );
    }
  }

  if (changes.updated.length > 0) {
    const stmt = db.prepare(`
        UPDATE models
        SET label                 = ?,
            last_seen             = ?,
            created               = ?,
            updated               = ?,
            pub_date              = ?,
            context_window        = ?,
            max_completion_tokens = ?,
            interfaces            = ?,
            description           = ?,
            benchmark_elo         = ?,
            benchmark_mmlu        = ?,
            price_input           = ?,
            price_output          = ?,
            original_json         = ?,
            deleted_at            = NULL
        WHERE id = ?
          AND vendor = ?
          AND service = ?
    `);

    for (const model of changes.updated) {
      stmt.run(
        model.label,
        timestamp,
        model.created ?? null,
        model.updated ?? null,
        model.pubDate ?? null,
        model.contextWindow ?? null,
        model.maxCompletionTokens ?? null,
        model.interfaces ? JSON.stringify(model.interfaces) : null,
        model.description ?? null,
        model.benchmark?.cbaElo ?? null,
        null,
        extractSimplePrice(model.chatPrice?.input),
        extractSimplePrice(model.chatPrice?.output),
        JSON.stringify(model),
        model.id,
        vendor,
        service,
      );
    }
  }

  if (changes.unchanged.length > 0) {
    const stmt = db.prepare(`
        INSERT INTO models (id, vendor, service, label, first_seen, last_seen, created, updated, pub_date,
                            context_window, max_completion_tokens, interfaces, description,
                            benchmark_elo, benchmark_mmlu, price_input, price_output, original_json, deleted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
        ON CONFLICT (id, vendor, service) DO UPDATE SET
            last_seen = excluded.last_seen,
            pub_date  = excluded.pub_date
    `);

    for (const model of changes.unchanged) {
      stmt.run(
        model.id,
        vendor,
        service,
        model.label,
        timestamp,
        timestamp,
        model.created ?? null,
        model.updated ?? null,
        model.pubDate ?? null,
        model.contextWindow ?? null,
        model.maxCompletionTokens ?? null,
        model.interfaces ? JSON.stringify(model.interfaces) : null,
        model.description ?? null,
        model.benchmark?.cbaElo ?? null,
        null,
        extractSimplePrice(model.chatPrice?.input),
        extractSimplePrice(model.chatPrice?.output),
        JSON.stringify(model),
      );
    }
  }

  // Mark deleted models
  if (changes.deleted.length > 0) {
    const stmt = db.prepare(
      'UPDATE models SET deleted_at = ? WHERE id = ? AND vendor = ? AND service = ? AND deleted_at IS NULL',
    );

    for (const model of changes.deleted) {
      stmt.run(timestamp, model.id, vendor, service);
    }
  }
}

function saveSyncHistory(
  db: DatabaseSync,
  timestamp: string,
  services: string[],
  stats: { found: number; new: number; updated: number; deleted: number },
): void {
  const stmt = db.prepare(`
      INSERT INTO sync_history (timestamp, services, models_found, models_new, models_updated, models_deleted)
      VALUES (?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    timestamp,
    services.join(','),
    stats.found,
    stats.new,
    stats.updated,
    stats.deleted,
  );
}

// ============================================================================
// Snapshot Export
// ============================================================================

interface CatalogModel {
  id: string;
  vendor: string;
  service: string;
  label: string;
  pubDate: string | null;
  firstSeen: string;
  lastSeen: string;
  deletedAt: string | null;
  created: number | null;
  updated: number | null;
  contextWindow: number | null;
  maxCompletionTokens: number | null;
  interfaces: string[] | null;
  description: string | null;
  benchmarkElo: number | null;
  priceInput: number | null;
  priceOutput: number | null;
}

interface CatalogSnapshot {
  schemaVersion: number;
  exportedAt: string;
  totalCount: number;
  activeCount: number;
  deletedCount: number;
  byVendor: Record<string, number>;
  models: CatalogModel[];
}

/** Dump the entire registry (active + soft-deleted) to a JSON file. Read-only on the DB. */
function exportSnapshot(db: DatabaseSync, outPath: string): void {
  const rows = db.prepare(`
    SELECT id, vendor, service, label, pub_date, first_seen, last_seen, deleted_at,
           created, updated, context_window, max_completion_tokens, interfaces, description,
           benchmark_elo, price_input, price_output
    FROM models
    ORDER BY vendor, service, id
  `).all() as unknown as Array<StoredModel & { interfaces: string | null }>;

  const byVendor: Record<string, number> = {};
  let activeCount = 0;
  let deletedCount = 0;

  const models: CatalogModel[] = rows.map((r) => {
    byVendor[r.vendor] = (byVendor[r.vendor] || 0) + 1;
    if (r.deleted_at) deletedCount++;
    else activeCount++;

    let parsedInterfaces: string[] | null = null;
    if (r.interfaces) {
      try {
        const parsed = JSON.parse(r.interfaces);
        if (Array.isArray(parsed)) parsedInterfaces = parsed;
      } catch {
        // leave null on parse failure
      }
    }

    return {
      id: r.id,
      vendor: r.vendor,
      service: r.service,
      label: r.label,
      pubDate: r.pub_date,
      firstSeen: r.first_seen,
      lastSeen: r.last_seen,
      deletedAt: r.deleted_at,
      created: r.created,
      updated: r.updated,
      contextWindow: r.context_window,
      maxCompletionTokens: r.max_completion_tokens,
      interfaces: parsedInterfaces,
      description: r.description,
      benchmarkElo: r.benchmark_elo,
      priceInput: r.price_input,
      priceOutput: r.price_output,
    };
  });

  const snapshot: CatalogSnapshot = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    totalCount: rows.length,
    activeCount,
    deletedCount,
    byVendor,
    models,
  };

  // Write atomically: write to temp, then rename. Avoids partial reads if a consumer is watching.
  const dir = path.dirname(path.resolve(outPath));
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${outPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2));
  fs.renameSync(tmpPath, outPath);

  console.log(
    `${COLORS.green}✓ Exported${COLORS.reset} ${rows.length} models ` +
    `(${activeCount} active, ${deletedCount} deleted) ` +
    `${COLORS.dim}-> ${path.resolve(outPath)}${COLORS.reset}`,
  );
}

// ============================================================================
// Change Detection
// ============================================================================

function detectChanges(
  db: DatabaseSync,
  existing: Map<string, StoredModel>,
  current: ModelDescriptionSchema[],
): ModelChanges {
  const changes: ModelChanges = {
    new: [],
    updated: [],
    deleted: [],
    unchanged: [],
  };

  const currentIds = new Set<string>();

  for (const model of current) {
    if (!model.id) continue;
    if (model.idVariant) continue; // Skip synthetic UI variants

    currentIds.add(model.id);
    const existingModel = existing.get(model.id);

    if (!existingModel) {
      const globalCheckStmt = db.prepare('SELECT 1 FROM models WHERE id = ? LIMIT 1');
      const existsGlobally = globalCheckStmt.get(model.id);

      if (!existsGlobally) {
        changes.new.push(model);
      } else {
        changes.unchanged.push(model);
      }
    } else if (existingModel.deleted_at) {
      changes.updated.push(model);
    } else {
      const modelInterfaces = model.interfaces ? JSON.stringify(model.interfaces) : null;
      const hasChanged =
        existingModel.label !== model.label ||
        existingModel.context_window !== (model.contextWindow ?? null) ||
        existingModel.max_completion_tokens !== (model.maxCompletionTokens ?? null) ||
        existingModel.interfaces !== modelInterfaces;
      // NOTE: pub_date intentionally EXCLUDED from change detection. On first run after upgrade,
      // all rows go from NULL -> editorial value, which would fire ~hundreds of spurious "updated"
      // notifications. The unchanged-touch path below silently backfills pub_date instead.

      if (hasChanged) {
        changes.updated.push(model);
      } else {
        changes.unchanged.push(model);
      }
    }
  }

  for (const [id, storedModel] of Array.from(existing.entries())) {
    if (!currentIds.has(id) && !storedModel.deleted_at) {
      try {
        const model = JSON.parse(storedModel.original_json);
        changes.deleted.push(model);
      } catch (error) {
        console.error(`${COLORS.yellow}Warning: Corrupted JSON for ${id}${COLORS.reset}`);
      }
    }
  }

  return changes;
}

// ============================================================================
// Notification Layer
// ============================================================================

async function notifyPostHog(
  apiKey: string,
  eventName: string,
  properties: Record<string, any>,
): Promise<void> {
  try {
    const response = await fetch('https://app.posthog.com/capture/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        event: eventName,
        distinct_id: 'llm-registry-sync',
        properties: {
          ...properties,
          timestamp: new Date().toISOString(),
        },
      }),
    });

    if (!response.ok) {
      throw new Error(response.statusText);
    }
  } catch (error: any) {
    console.error(`${COLORS.yellow}PostHog error: ${error.message}${COLORS.reset}`);
  }
}

// ============================================================================
// Output Formatting
// ============================================================================

function printChanges(
  serviceName: string,
  models: ModelDescriptionSchema[],
  changes: ModelChanges,
  verbose: boolean,
): void {
  console.log(`\n${COLORS.bright}${COLORS.cyan}=== ${serviceName.toUpperCase()} ===${COLORS.reset}`);
  console.log(
    `${COLORS.dim}Total: ${models.length} | ` +
    `${COLORS.green}New: ${changes.new.length}${COLORS.reset} | ` +
    `${COLORS.yellow}Updated: ${changes.updated.length}${COLORS.reset} | ` +
    `${COLORS.red}Deleted: ${changes.deleted.length}${COLORS.reset} | ` +
    `${COLORS.dim}Unchanged: ${changes.unchanged.length}${COLORS.reset}\n`,
  );

  if (changes.new.length > 0) {
    console.log(`${COLORS.green}${COLORS.bright}NEW MODELS (${changes.new.length}):${COLORS.reset}`);
    for (const model of changes.new) {
      console.log(`  ${COLORS.green}+${COLORS.reset} ${COLORS.bright}${model.id}${COLORS.reset}`);
      console.log(`    ${COLORS.dim}Label:${COLORS.reset} ${model.label}`);
      if (verbose && model.contextWindow) {
        console.log(`    ${COLORS.dim}Context:${COLORS.reset} ${model.contextWindow} tokens`);
      }
    }
    console.log();
  }

  if (changes.updated.length > 0) {
    console.log(`${COLORS.yellow}${COLORS.bright}UPDATED MODELS (${changes.updated.length}):${COLORS.reset}`);
    for (const model of changes.updated) {
      console.log(`  ${COLORS.yellow}~${COLORS.reset} ${COLORS.bright}${model.id}${COLORS.reset}`);
      console.log(`    ${COLORS.dim}Label:${COLORS.reset} ${model.label}`);
    }
    console.log();
  }

  if (changes.deleted.length > 0) {
    console.log(`${COLORS.red}${COLORS.bright}DELETED MODELS (${changes.deleted.length}):${COLORS.reset}`);
    for (const model of changes.deleted) {
      console.log(`  ${COLORS.red}-${COLORS.reset} ${COLORS.dim}${model.id}${COLORS.reset}`);
    }
    console.log();
  }
}

function printSummary(
  results: Record<string, SyncResult>,
  stats: { found: number; new: number; updated: number; deleted: number },
): void {
  console.log(`\n${COLORS.bright}${COLORS.cyan}=== SYNC SUMMARY ===${COLORS.reset}`);

  const successCount = Object.values(results).filter((r) => r.success).length;
  const totalCount = Object.keys(results).length;

  console.log(`${COLORS.green}${successCount}/${totalCount}${COLORS.reset} services synced successfully`);
  console.log(`${COLORS.dim}Total models:${COLORS.reset} ${stats.found}`);
  console.log(
    `${COLORS.green}New:${COLORS.reset} ${stats.new} | ` +
    `${COLORS.yellow}Updated:${COLORS.reset} ${stats.updated} | ` +
    `${COLORS.red}Deleted:${COLORS.reset} ${stats.deleted}`,
  );
  console.log(`${COLORS.dim}Database:${COLORS.reset} ${DB_PATH}`);
}

// ============================================================================
// Configuration
// ============================================================================

function parseArgs(): CliOptions {
  const args = process.argv.slice(2);
  const options: CliOptions = {
    format: 'table',
    verbose: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === '--help') {
      printHelp();
      process.exit(0);
    }

    const nextArg = args[i + 1];

    switch (arg) {
      case '--config':
      case '-c':
        options.config = nextArg;
        i++;
        break;
      case '--dialect':
      case '-d':
        options.dialect = nextArg;
        i++;
        break;
      case '--key':
      case '-k':
        options.key = nextArg;
        i++;
        break;
      case '--host':
      case '-h':
        options.host = nextArg;
        i++;
        break;
      case '--format':
      case '-f':
        options.format = nextArg as 'table' | 'json';
        i++;
        break;
      case '--posthog-key':
        options.posthogKey = nextArg;
        i++;
        break;
      case '--discord-webhook':
        options.discordWebhook = nextArg;
        i++;
        break;
      case '--notify-filters':
        options.notifyFilters = nextArg;
        i++;
        break;
      case '--verbose':
      case '-v':
        options.verbose = true;
        break;
      case '--validate':
        options.validate = true;
        break;
      case '--export-db':
        options.exportDbPath = nextArg;
        i++;
        break;
    }
  }

  return options;
}

function printHelp(): void {
  console.log(`
${COLORS.bright}Big-AGI LLM Registry Sync${COLORS.reset}

${COLORS.bright}Usage:${COLORS.reset}
  sh tools/jobs/jobs.sh llm-registry-sync [options]

${COLORS.bright}Options:${COLORS.reset}
  -c, --config <file>         Path to services configuration JSON (default: llm-services.json next to the script)
  -d, --dialect <name>        Single dialect mode
  -k, --key <key>             API key for single dialect mode
  -h, --host <url>            API host override
  -f, --format <type>         Output format: table (default), json
  -v, --verbose               Verbose output
  --validate                  Validate config and test API connectivity
  --posthog-key <key>         PostHog API key for analytics
  --discord-webhook <url>     Discord webhook URL
  --notify-filters <list>     Comma-separated vendor list (e.g., openai,anthropic)
  --export-db <path>          Read-only DB dump to JSON (no API calls, no sync). Run separately from sync.
  --help                      Show this help

${COLORS.bright}Examples:${COLORS.reset}
  # Validate configuration
  sh tools/jobs/jobs.sh llm-registry-sync --config ./services.json --validate

  # Basic usage
  sh tools/jobs/jobs.sh llm-registry-sync --config ./services.json

  # With notifications
  sh tools/jobs/jobs.sh llm-registry-sync --config ./services.json \\
    --posthog-key phc_... \\
    --discord-webhook https://discord.com/api/webhooks/...

  # Single vendor
  sh tools/jobs/jobs.sh llm-registry-sync --dialect openai --key sk-...
`);
}

function loadConfig(configPath: string): Record<string, AixAPI_Access> {
  const fullPath = path.resolve(configPath);

  if (!fs.existsSync(fullPath)) {
    throw new Error(`Configuration file not found: ${fullPath}`);
  }

  try {
    const content = fs.readFileSync(fullPath, 'utf-8');
    const parsed = JSON.parse(content);

    const filtered: Record<string, AixAPI_Access> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (key.startsWith('_')) continue;
      if (typeof value === 'object' && value !== null && 'dialect' in value) {
        filtered[key] = value as AixAPI_Access;
      }
    }

    return filtered;
  } catch (error: any) {
    throw new Error(`Failed to parse configuration: ${error.message}`);
  }
}

function isPlaceholderKey(key: string): boolean {
  if (!key || key.trim() === '') return true;
  if (key.includes('YOUR_') || key.includes('API_KEY_HERE')) return true;
  if (key === 'sk-...' || key === 'sk-ant-...' || key === 'gsk_...') return true;
  return false;
}

async function validateConfig(config: Record<string, AixAPI_Access>): Promise<void> {
  console.log(`\n${COLORS.bright}${COLORS.cyan}=== CONFIG VALIDATION ===${COLORS.reset}\n`);

  let validCount = 0;
  let invalidCount = 0;
  let skippedCount = 0;

  for (const [serviceName, access] of Object.entries(config)) {
    process.stdout.write(`${COLORS.dim}Testing ${serviceName}...${COLORS.reset} `);

    const keyField = 'oaiKey' in access ? access.oaiKey :
                     'anthropicKey' in access ? access.anthropicKey :
                     'geminiKey' in access ? access.geminiKey : null;

    if (keyField && isPlaceholderKey(keyField)) {
      console.log(`${COLORS.yellow}SKIPPED${COLORS.reset} (placeholder key)`);
      skippedCount++;
      continue;
    }

    try {
      const { models } = await listModelsRunDispatch(access);
      if (models.length > 0) {
        console.log(`${COLORS.green}✓ OK${COLORS.reset} (${models.length} models)`);
        validCount++;
      } else {
        console.log(`${COLORS.yellow}⚠ WARNING${COLORS.reset} (0 models returned)`);
        invalidCount++;
      }
    } catch (error: any) {
      console.log(`${COLORS.red}✗ FAILED${COLORS.reset} (${error.message})`);
      invalidCount++;
    }
  }

  console.log(`\n${COLORS.bright}Summary:${COLORS.reset}`);
  console.log(`  ${COLORS.green}Valid:${COLORS.reset} ${validCount}`);
  console.log(`  ${COLORS.red}Invalid:${COLORS.reset} ${invalidCount}`);
  console.log(`  ${COLORS.yellow}Skipped:${COLORS.reset} ${skippedCount}`);
  console.log(`  ${COLORS.dim}Total:${COLORS.reset} ${Object.keys(config).length}\n`);

  if (invalidCount > 0) {
    process.exit(1);
  }
}

function createSingleConfig(
  dialect: string,
  key: string,
  host?: string,
): Record<string, AixAPI_Access> {
  const config: Record<string, AixAPI_Access> = {};
  const aixDialect = dialect as AixAPI_Access['dialect'];

  switch (aixDialect) {
    case 'alibaba':
    case 'azure':
    case 'cerebras':
    case 'cohere':
    case 'deepseek':
    case 'groq':
    case 'lmstudio':
    case 'localai':
    case 'metaai':
    case 'mistral':
    case 'modular':
    case 'moonshot':
    case 'neurorouters':
    case 'nvidianim':
    case 'openai':
    case 'openrouter':
    case 'perplexity':
    case 'sakanaai':
    case 'togetherai':
    case 'xai':
    case 'zai':
      config[dialect] = {
        dialect: dialect as any,
        oaiKey: key,
        oaiOrg: '',
        oaiHost: host || '',
      } as any;
      break;

    case 'anthropic':
      config[dialect] = {
        dialect: 'anthropic',
        anthropicKey: key,
        anthropicHost: host || null,
      } as any;
      break;

    case 'gemini':
      config[dialect] = {
        dialect: 'gemini',
        geminiKey: key,
        geminiHost: host || '',
        minSafetyLevel: 'BLOCK_NONE',
      } as any;
      break;

    case 'ollama':
      config[dialect] = {
        dialect: 'ollama',
        ollamaHost: host || 'http://127.0.0.1:11434',
      } as any;
      break;

    case 'bedrock':
      // Single-config mode: --key is the Bedrock bearer token; --host is reused as the AWS region (empty -> server default).
      config[dialect] = {
        dialect: 'bedrock',
        bedrockBearerToken: key,
        bedrockAccessKeyId: '',
        bedrockSecretAccessKey: '',
        bedrockSessionToken: null,
        bedrockRegion: host || '',
        clientSideFetch: false,
      } as any;
      break;

    default:
      const _exhaustiveCheck: never = aixDialect;
      throw new Error(`Unsupported dialect: ${aixDialect}`);
  }

  return config;
}

// ============================================================================
// Main Sync Logic
// ============================================================================

async function syncService(
  db: DatabaseSync,
  serviceName: string,
  access: AixAPI_Access,
  options: CliOptions,
  timestamp: string,
): Promise<SyncResult> {
  try {
    if (options.verbose) {
      console.log(`${COLORS.dim}Syncing ${serviceName}...${COLORS.reset}`);
    }

    // Fetch current models
    const { models } = await listModelsRunDispatch(access);
    const vendor = access.dialect;

    // Get existing models
    const existing = getExistingModels(db, vendor, serviceName);

    // Detect changes
    const changes = detectChanges(db, existing, models);

    // Save to database
    saveChanges(db, vendor, serviceName, changes, timestamp);

    // Print output
    if (options.format === 'table') {
      printChanges(serviceName, models, changes, options.verbose);
    }

    return {
      success: true,
      count: models.length,
      changes,
    };
  } catch (error: any) {
    if (options.format === 'table') {
      console.log(`\n${COLORS.bright}${COLORS.red}=== ${serviceName.toUpperCase()} ===${COLORS.reset}`);
      console.log(`${COLORS.red}Error: ${error.message}${COLORS.reset}`);
    }

    return {
      success: false,
      error: error.message,
    };
  }
}

async function runSync(
  db: DatabaseSync,
  servicesConfig: Record<string, AixAPI_Access>,
  options: CliOptions,
): Promise<void> {
  const timestamp = new Date().toISOString();
  const results: Record<string, SyncResult> = {};
  const stats = { found: 0, new: 0, updated: 0, deleted: 0 };

  // Track globally unique changes across all services
  const globalNewModels = new Map<string, { model: ModelDescriptionSchema; vendor: string; service: string }>();
  const globalUpdatedModels = new Map<string, { model: ModelDescriptionSchema; vendor: string; service: string }>();
  const globalDeletedModels = new Map<string, { model: ModelDescriptionSchema; vendor: string; service: string }>();

  // Sync all services
  for (const [serviceName, access] of Object.entries(servicesConfig)) {
    const result = await syncService(db, serviceName, access, options, timestamp);
    results[serviceName] = result;

    if (result.success && result.changes) {
      stats.found += result.count ?? 0;
      stats.new += result.changes.new.length;
      stats.updated += result.changes.updated.length;
      stats.deleted += result.changes.deleted.length;

      // Collect unique global changes (by model.id)
      for (const model of result.changes.new) {
        if (!globalNewModels.has(model.id)) {
          globalNewModels.set(model.id, { model, vendor: access.dialect, service: serviceName });
        }
      }
      for (const model of result.changes.updated) {
        if (!globalUpdatedModels.has(model.id)) {
          globalUpdatedModels.set(model.id, { model, vendor: access.dialect, service: serviceName });
        }
      }
      for (const model of result.changes.deleted) {
        if (!globalDeletedModels.has(model.id)) {
          globalDeletedModels.set(model.id, { model, vendor: access.dialect, service: serviceName });
        }
      }
    }
  }

  // Save history
  saveSyncHistory(db, timestamp, Object.keys(servicesConfig), stats);

  if (globalNewModels.size > 0 || globalUpdatedModels.size > 0 || globalDeletedModels.size > 0) {
    if (options.posthogKey) {
      if (globalNewModels.size > 0) {
        await notifyPostHog(options.posthogKey, 'llm_models_new', {
          count: globalNewModels.size,
          models: Array.from(globalNewModels.values()).map(({ model, vendor, service }) => ({
            id: model.id,
            label: model.label,
            vendor,
            service,
            created: model.created,
            updated: model.updated,
            context_window: model.contextWindow,
            max_tokens: model.maxCompletionTokens,
            interfaces: model.interfaces,
            benchmark_elo: model.benchmark?.cbaElo,
            benchmark_mmlu: undefined,
            price_input: extractSimplePrice(model.chatPrice?.input),
            price_output: extractSimplePrice(model.chatPrice?.output),
          })),
        });
      }
      if (globalUpdatedModels.size > 0) {
        await notifyPostHog(options.posthogKey, 'llm_models_updated', {
          count: globalUpdatedModels.size,
          models: Array.from(globalUpdatedModels.values()).map(({ model, vendor, service }) => ({
            id: model.id,
            label: model.label,
            vendor,
            service,
            updated: model.updated,
            context_window: model.contextWindow,
            max_tokens: model.maxCompletionTokens,
            interfaces: model.interfaces,
          })),
        });
      }
      if (globalDeletedModels.size > 0) {
        await notifyPostHog(options.posthogKey, 'llm_models_deleted', {
          count: globalDeletedModels.size,
          models: Array.from(globalDeletedModels.values()).map(({ model, vendor, service }) => ({
            id: model.id,
            label: model.label,
            vendor,
            service,
          })),
        });
      }
    }

    // Discord (aggregate all changes into one message)
    if (options.discordWebhook) {
      const embeds = [];

      if (globalNewModels.size > 0) {
        const modelList = Array.from(globalNewModels.values())
          .slice(0, 10)
          .map(({ model, vendor, service }) => `• \`${model.id}\` - ${model.label} (${vendor}/${service})`)
          .join('\n');
        const more = globalNewModels.size > 10 ? `\n...and ${globalNewModels.size - 10} more` : '';

        embeds.push({
          title: `🆕 New Models Detected`,
          description: modelList + more,
          color: 0x00ff00,
          timestamp: new Date().toISOString(),
        });
      }

      if (globalUpdatedModels.size > 0) {
        const modelList = Array.from(globalUpdatedModels.values())
          .slice(0, 10)
          .map(({ model, vendor, service }) => `• \`${model.id}\` - ${model.label} (${vendor}/${service})`)
          .join('\n');
        const more = globalUpdatedModels.size > 10 ? `\n...and ${globalUpdatedModels.size - 10} more` : '';

        embeds.push({
          title: `📝 Updated Models`,
          description: modelList + more,
          color: 0xffaa00,
          timestamp: new Date().toISOString(),
        });
      }

      if (globalDeletedModels.size > 0) {
        const modelList = Array.from(globalDeletedModels.values())
          .slice(0, 10)
          .map(({ model, vendor, service }) => `• \`${model.id}\` (${vendor}/${service})`)
          .join('\n');
        const more = globalDeletedModels.size > 10 ? `\n...and ${globalDeletedModels.size - 10} more` : '';

        embeds.push({
          title: `🗑️ Deleted Models`,
          description: modelList + more,
          color: 0xff0000,
          timestamp: new Date().toISOString(),
        });
      }

      if (embeds.length > 0) {
        try {
          const response = await fetch(options.discordWebhook, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              embeds,
              username: 'LLM Registry Sync',
            }),
          });

          if (!response.ok) {
            throw new Error(response.statusText);
          }
        } catch (error: any) {
          console.error(`${COLORS.yellow}Discord error: ${error.message}${COLORS.reset}`);
        }
      }
    }
  }

  // Print summary
  if (options.format === 'table') {
    printSummary(results, stats);
  } else if (options.format === 'json') {
    console.log(JSON.stringify(results, null, 2));
  }

  // Nothing to sync, or most services failing: a broken run (a bad build, no network, an emptied config), not a
  // vendor having a moment. It fails the job, and the launcher posts it where it posts (tools/jobs/jobs.sh). The
  // text is the same for most and for all, and carries no counts: a finding is posted once, by its text
  const totalCount = Object.keys(results).length;
  const failedCount = Object.values(results).filter((r) => !r.success).length;
  if (!totalCount || failedCount * 2 > totalCount) {
    const { reportFindings } = await import('../jobs.shared');
    reportFindings([`llm-registry-sync: ${totalCount ? 'most or all services failed to sync' : 'no services to sync'}`]);
    process.exitCode = 1;
  }
}

// ============================================================================
// Entry Point
// ============================================================================

async function main() {
  try {
    const options = parseArgs();

    // --export-db: read-only DB dump. No config, no sync, no API calls.
    if (options.exportDbPath) {
      const db = initDatabase();
      try {
        exportSnapshot(db, options.exportDbPath);
      } finally {
        db.close();
      }
      return;
    }

    let servicesConfig: Record<string, AixAPI_Access>;

    if (options.config) {
      servicesConfig = loadConfig(options.config);
    } else if (options.dialect && options.key) {
      servicesConfig = createSingleConfig(options.dialect, options.key, options.host);
    } else if (options.dialect || options.key) {
      console.error(`${COLORS.red}Error: --dialect and --key go together${COLORS.reset}`);
      process.exit(1);
    } else {
      // Default: llm-services.json next to the script (same dir as the DB)
      console.log(`${COLORS.dim}No --config/--dialect given; using default config ${DEFAULT_CONFIG_PATH}${COLORS.reset}`);
      servicesConfig = loadConfig(DEFAULT_CONFIG_PATH);
    }

    if (options.validate) {
      await validateConfig(servicesConfig);
      console.log(`${COLORS.green}✓ Configuration is valid!${COLORS.reset}`);
      process.exit(0);
    }

    const db = initDatabase();

    try {
      await runSync(db, servicesConfig, options);
    } finally {
      db.close();
    }
  } catch (error: any) {
    console.error(`${COLORS.red}Fatal error: ${error.message}${COLORS.reset}`);
    process.exit(1);
  }
}

main();
