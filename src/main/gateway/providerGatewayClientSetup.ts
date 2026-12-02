import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

import type {
  ProviderGatewayClientSetupStatus,
  ProviderGatewayStatus,
} from "../../shared/providerGatewayTypes";

export type ProviderGatewayClientSetupTarget =
  | "claude-desktop"
  | "claude-desktop-restore"
  | "claude-cli"
  | "claude-cli-restore"
  | "codex-desktop"
  | "codex-desktop-restore";

export type ProviderGatewayClientSetupResult = {
  ok: boolean;
  target: ProviderGatewayClientSetupTarget;
  changed: boolean;
  configPath: string;
  backupPath?: string;
  message: string;
};

export type ClaudeCliGatewaySetupResult = {
  ok: boolean;
  target: "claude-cli";
  changed: boolean;
  configPath: string;
  backupPath?: string;
  message: string;
};

type ProviderGatewayClientSetupOptions = {
  target: ProviderGatewayClientSetupTarget;
  status: ProviderGatewayStatus;
  homeDir: string;
  now?: () => number;
};

const CODEX_PROVIDER_BLOCK_START = "# BEGIN CODEPAL PROVIDER GATEWAY";
const CODEX_PROVIDER_BLOCK_END = "# END CODEPAL PROVIDER GATEWAY";
const CLAUDE_CONFIG_NAME = "CodePal Gateway";

type ClaudeConfigMetaEntry = {
  id: string;
  name: string;
};

type ClaudeConfigMeta = {
  appliedId?: string;
  codePalPreviousAppliedId?: string | null;
  entries?: ClaudeConfigMetaEntry[];
};

type ClaudeCliGatewayRestoreState = {
  previousValues: Record<string, unknown>;
  missingKeys: string[];
  savedAt: number;
};

type CodexGatewayRestoreState = {
  previousModel?: string | null;
  previousModelProvider?: string | null;
  savedAt: number;
};

function backupFile(filePath: string, now: () => number): string {
  const backupPath = `${filePath}.bak.${now()}`;
  fs.copyFileSync(filePath, backupPath);
  return backupPath;
}

function writeTextIfChanged(filePath: string, contents: string, now: () => number) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const previous = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : null;
  if (previous === contents) {
    return { changed: false };
  }
  const backupPath = previous === null ? undefined : backupFile(filePath, now);
  fs.writeFileSync(filePath, contents, "utf8");
  return { changed: true, backupPath };
}

function writeJsonIfChanged(filePath: string, payload: unknown, now: () => number) {
  return writeTextIfChanged(filePath, `${JSON.stringify(payload, null, 2)}\n`, now);
}

function claudeConfigLibraryDir(homeDir: string): string {
  return path.join(homeDir, "Library", "Application Support", "Claude-3p", "configLibrary");
}

function claudeMetaPath(homeDir: string): string {
  return path.join(claudeConfigLibraryDir(homeDir), "_meta.json");
}

function readClaudeMeta(homeDir: string): ClaudeConfigMeta {
  const metaPath = claudeMetaPath(homeDir);
  if (!fs.existsSync(metaPath)) {
    return {};
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(metaPath, "utf8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as ClaudeConfigMeta) : {};
  } catch {
    return {};
  }
}

function claudeConfigPathForId(homeDir: string, id: string): string {
  return path.join(claudeConfigLibraryDir(homeDir), `${id}.json`);
}

function claudeConfigId(configPath: string): string {
  return path.basename(configPath, ".json");
}

function claudeConfigProviderForId(homeDir: string, id: string): string | null {
  const configPath = claudeConfigPathForId(homeDir, id);
  if (!fs.existsSync(configPath)) {
    return null;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as unknown;
    if (parsed && typeof parsed === "object") {
      const provider = (parsed as Record<string, unknown>).inferenceProvider;
      return typeof provider === "string" ? provider : null;
    }
  } catch {
    return null;
  }
  return null;
}

function findClaudeConfigPath(homeDir: string, status: ProviderGatewayStatus): string {
  const configDir = claudeConfigLibraryDir(homeDir);
  const meta = readClaudeMeta(homeDir);
  const codepalEntry = meta.entries?.find((entry) => entry.name === CLAUDE_CONFIG_NAME);
  if (codepalEntry) {
    return claudeConfigPathForId(homeDir, codepalEntry.id);
  }
  if (!fs.existsSync(configDir)) {
    return path.join(configDir, `${randomUUID()}.json`);
  }
  const candidates = fs
    .readdirSync(configDir)
    .filter((entry) => entry.endsWith(".json") && entry !== "_meta.json")
    .map((entry) => path.join(configDir, entry));
  const existingCodepalConfig = candidates.find((candidate) => {
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, "utf8")) as unknown;
      return isClaudeConfigCurrent(parsed, status);
    } catch {
      return false;
    }
  });
  return existingCodepalConfig ?? path.join(configDir, `${randomUUID()}.json`);
}

function claudeCoworkEgressAllowedHosts(status: ProviderGatewayStatus): string[] {
  const hosts = new Set<string>();
  try {
    const gatewayUrl = new URL(status.claudeDesktop.baseUrl);
    if (gatewayUrl.hostname) {
      hosts.add(gatewayUrl.hostname);
    }
  } catch {
    // Keep the local defaults below when the configured URL is not parseable.
  }
  hosts.add("127.0.0.1");
  hosts.add("localhost");
  return [...hosts];
}

function claudeConfigPayload(status: ProviderGatewayStatus) {
  return {
    inferenceProvider: "gateway",
    inferenceGatewayBaseUrl: status.claudeDesktop.baseUrl,
    inferenceGatewayApiKey: status.claudeDesktop.apiKey,
    inferenceGatewayAuthScheme: status.claudeDesktop.authScheme,
    disableDeploymentModeChooser: false,
    inferenceModels: status.claudeDesktop.inferenceModels,
    coworkEgressAllowedHosts: claudeCoworkEgressAllowedHosts(status),
  };
}

function isClaudeConfigCurrent(candidate: unknown, status: ProviderGatewayStatus): boolean {
  const object = candidate && typeof candidate === "object"
    ? (candidate as Record<string, unknown>)
    : null;
  if (!object) {
    return false;
  }
  const expected = claudeConfigPayload(status);
  return (
    object.inferenceProvider === expected.inferenceProvider &&
    object.inferenceGatewayBaseUrl === expected.inferenceGatewayBaseUrl &&
    object.inferenceGatewayApiKey === expected.inferenceGatewayApiKey &&
    object.inferenceGatewayAuthScheme === expected.inferenceGatewayAuthScheme &&
    JSON.stringify(object.inferenceModels) === JSON.stringify(expected.inferenceModels) &&
    JSON.stringify(object.coworkEgressAllowedHosts) === JSON.stringify(expected.coworkEgressAllowedHosts)
  );
}

function configureClaudeDesktop(
  status: ProviderGatewayStatus,
  homeDir: string,
  now: () => number,
): ProviderGatewayClientSetupResult {
  const configPath = findClaudeConfigPath(homeDir, status);
  const payload = claudeConfigPayload(status);
  const writeResult = writeJsonIfChanged(configPath, payload, now);
  const metaChanged = upsertClaudeMetaEntry(homeDir, claudeConfigId(configPath), CLAUDE_CONFIG_NAME, now, true);
  return {
    ok: true,
    target: "claude-desktop",
    changed: writeResult.changed || metaChanged,
    configPath,
    backupPath: writeResult.backupPath,
    message: writeResult.changed || metaChanged
      ? "Claude Desktop CodePal Gateway profile updated and activated. Restart Claude Desktop if it is already open."
      : "Claude Desktop CodePal Gateway profile is active and already up to date.",
  };
}

function upsertClaudeMetaEntry(
  homeDir: string,
  id: string,
  name: string,
  now: () => number,
  activate: boolean,
): boolean {
  const metaPath = claudeMetaPath(homeDir);
  const current = readClaudeMeta(homeDir);
  const entries = current.entries ?? [];
  const nextEntries = entries.some((entry) => entry.id === id)
    ? entries.map((entry) => (entry.id === id ? { ...entry, name } : entry))
    : [...entries, { id, name }];
  const next: ClaudeConfigMeta = {
    ...current,
    appliedId: activate ? id : current.appliedId ?? id,
    entries: nextEntries,
  };
  if (activate && current.appliedId !== id) {
    next.codePalPreviousAppliedId = current.appliedId ?? null;
  }
  return writeJsonIfChanged(metaPath, next, now).changed;
}

function restoreClaudeDesktop(
  status: ProviderGatewayStatus,
  homeDir: string,
  now: () => number,
): ProviderGatewayClientSetupResult {
  const configPath = findClaudeConfigPath(homeDir, status);
  const metaPath = claudeMetaPath(homeDir);
  const current = readClaudeMeta(homeDir);
  const hasPrevious = Object.prototype.hasOwnProperty.call(current, "codePalPreviousAppliedId");
  if (!hasPrevious) {
    return {
      ok: true,
      target: "claude-desktop-restore",
      changed: false,
      configPath,
      message: "Claude Desktop has no saved previous provider selection to restore.",
    };
  }
  const next: ClaudeConfigMeta = { ...current };
  const codePalConfigId = claudeConfigId(configPath);
  const previousProvider = current.codePalPreviousAppliedId
    ? claudeConfigProviderForId(homeDir, current.codePalPreviousAppliedId)
    : null;
  if (current.codePalPreviousAppliedId && previousProvider && previousProvider !== "gateway") {
    next.appliedId = current.codePalPreviousAppliedId;
  } else {
    delete next.appliedId;
  }
  delete next.codePalPreviousAppliedId;
  next.entries = (next.entries ?? []).filter((entry) => entry.id !== codePalConfigId);
  if (next.entries.length === 0) {
    delete next.entries;
  }
  const previousText = fs.existsSync(metaPath) ? fs.readFileSync(metaPath, "utf8") : "";
  const removedConfig = fs.existsSync(configPath);
  writeJsonIfChanged(metaPath, next, now);
  if (removedConfig) {
    fs.rmSync(configPath);
  }
  return {
    ok: true,
    target: "claude-desktop-restore",
    changed: previousText !== `${JSON.stringify(next, null, 2)}\n` || removedConfig,
    configPath,
    message: "Claude Desktop restored to the previous provider selection. Restart Claude Desktop to reload it.",
  };
}

function claudeCliSettingsPath(homeDir: string): string {
  return path.join(homeDir, ".claude", "settings.json");
}

function claudeCliGatewayRestoreStatePath(homeDir: string): string {
  return path.join(homeDir, ".claude", "codepal-provider-gateway-state.json");
}

function readClaudeCliGatewayRestoreState(homeDir: string): ClaudeCliGatewayRestoreState | null {
  const statePath = claudeCliGatewayRestoreStatePath(homeDir);
  if (!fs.existsSync(statePath)) {
    return null;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as ClaudeCliGatewayRestoreState) : null;
  } catch {
    return null;
  }
}

function writeClaudeCliGatewayRestoreState(
  homeDir: string,
  state: ClaudeCliGatewayRestoreState,
  now: () => number,
): void {
  writeJsonIfChanged(claudeCliGatewayRestoreStatePath(homeDir), state, now);
}

function deleteClaudeCliGatewayRestoreState(homeDir: string): void {
  const statePath = claudeCliGatewayRestoreStatePath(homeDir);
  if (fs.existsSync(statePath)) {
    fs.rmSync(statePath);
  }
}

function preferredClaudeModel(models: string[], keyword: string): string {
  return models.find((model) => model.toLowerCase().includes(keyword)) ?? models[0] ?? "sonnet";
}

function claudeCliGatewayEnv(status: ProviderGatewayStatus): Record<string, string> {
  const sonnet = preferredClaudeModel(status.claudeDesktop.inferenceModels, "sonnet");
  const opus = preferredClaudeModel(status.claudeDesktop.inferenceModels, "opus");
  const haiku = preferredClaudeModel(status.claudeDesktop.inferenceModels, "haiku");
  return {
    CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: "1",
    ANTHROPIC_BASE_URL: status.claudeDesktop.baseUrl,
    ANTHROPIC_AUTH_TOKEN: status.claudeDesktop.apiKey,
    ANTHROPIC_MODEL: sonnet,
    ANTHROPIC_DEFAULT_SONNET_MODEL: sonnet,
    ANTHROPIC_DEFAULT_OPUS_MODEL: opus,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: haiku,
  };
}

const CLAUDE_CLI_GATEWAY_ENV_KEYS = [
  "CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
] as const;

function hasNonCodePalClaudeCliEnv(
  env: Record<string, unknown>,
  status: ProviderGatewayStatus,
): boolean {
  const expected = claudeCliGatewayEnv(status);
  const codePalModelSet = new Set(status.claudeDesktop.inferenceModels);
  const ownedValues: Record<string, string | Set<string>> = {
    CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: "1",
    ANTHROPIC_BASE_URL: expected.ANTHROPIC_BASE_URL,
    ANTHROPIC_AUTH_TOKEN: expected.ANTHROPIC_AUTH_TOKEN,
    ANTHROPIC_MODEL: codePalModelSet,
    ANTHROPIC_DEFAULT_SONNET_MODEL: codePalModelSet,
    ANTHROPIC_DEFAULT_OPUS_MODEL: codePalModelSet,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: codePalModelSet,
  };
  return Object.entries(ownedValues).some(([key, ownedValue]) => {
    const value = env[key];
    if (typeof value !== "string") {
      return value !== undefined;
    }
    return ownedValue instanceof Set ? !ownedValue.has(value) : value !== ownedValue;
  });
}

export function isClaudeCliGatewayEnvCurrent(options: {
  status: ProviderGatewayStatus;
  homeDir: string;
}): boolean {
  const configPath = claudeCliSettingsPath(options.homeDir);
  if (!fs.existsSync(configPath)) {
    return false;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as unknown;
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object") {
    return false;
  }
  const env = (parsed as Record<string, unknown>).env;
  if (!env || typeof env !== "object" || Array.isArray(env)) {
    return false;
  }
  const current = env as Record<string, unknown>;
  return Object.entries(claudeCliGatewayEnv(options.status)).every(
    ([key, value]) => current[key] === value,
  );
}

export function configureClaudeCliGatewayEnv(options: {
  status: ProviderGatewayStatus;
  homeDir: string;
  force?: boolean;
  now?: () => number;
}): ClaudeCliGatewaySetupResult {
  const now = options.now ?? Date.now;
  const configPath = claudeCliSettingsPath(options.homeDir);
  let parsed: unknown = {};
  if (fs.existsSync(configPath)) {
    try {
      parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as unknown;
    } catch {
      parsed = {};
    }
  }
  const settings = parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
  const currentEnv = settings.env && typeof settings.env === "object" && !Array.isArray(settings.env)
    ? (settings.env as Record<string, unknown>)
    : {};
  if (hasNonCodePalClaudeCliEnv(currentEnv, options.status) && !options.force) {
    return {
      ok: true,
      target: "claude-cli",
      changed: false,
      configPath,
      message: "Claude CLI has a non-CodePal provider env; leaving it unchanged.",
    };
  }
  if (!isClaudeCliGatewayEnvCurrent(options) && !readClaudeCliGatewayRestoreState(options.homeDir)) {
    const previousValues: Record<string, unknown> = {};
    const missingKeys: string[] = [];
    for (const key of CLAUDE_CLI_GATEWAY_ENV_KEYS) {
      if (Object.prototype.hasOwnProperty.call(currentEnv, key)) {
        previousValues[key] = currentEnv[key];
      } else {
        missingKeys.push(key);
      }
    }
    writeClaudeCliGatewayRestoreState(
      options.homeDir,
      {
        previousValues,
        missingKeys,
        savedAt: now(),
      },
      now,
    );
  }
  const next = {
    ...settings,
    env: {
      ...currentEnv,
      ...claudeCliGatewayEnv(options.status),
    },
  };
  const writeResult = writeJsonIfChanged(configPath, next, now);
  return {
    ok: true,
    target: "claude-cli",
    changed: writeResult.changed,
    configPath,
    backupPath: writeResult.backupPath,
    message: writeResult.changed
      ? "Claude CLI CodePal Gateway env updated. Restart Claude CLI sessions to reload it."
      : "Claude CLI CodePal Gateway env is already up to date.",
  };
}

function restoreClaudeCliGatewayEnv(
  status: ProviderGatewayStatus,
  homeDir: string,
  now: () => number,
): boolean {
  const state = readClaudeCliGatewayRestoreState(homeDir);
  if (!state) {
    return removeLegacyClaudeCliGatewayEnv(status, homeDir, now);
  }
  const configPath = claudeCliSettingsPath(homeDir);
  let parsed: unknown = {};
  if (fs.existsSync(configPath)) {
    try {
      parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as unknown;
    } catch {
      parsed = {};
    }
  }
  const settings = parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
  const currentEnv = settings.env && typeof settings.env === "object" && !Array.isArray(settings.env)
    ? { ...(settings.env as Record<string, unknown>) }
    : {};
  for (const key of CLAUDE_CLI_GATEWAY_ENV_KEYS) {
    delete currentEnv[key];
  }
  for (const [key, value] of Object.entries(state.previousValues ?? {})) {
    currentEnv[key] = value;
  }
  for (const key of state.missingKeys ?? []) {
    delete currentEnv[key];
  }
  const next = { ...settings };
  if (Object.keys(currentEnv).length > 0) {
    next.env = currentEnv;
  } else {
    delete next.env;
  }
  const writeResult = writeJsonIfChanged(configPath, next, now);
  deleteClaudeCliGatewayRestoreState(homeDir);
  return writeResult.changed;
}

function removeLegacyClaudeCliGatewayEnv(
  status: ProviderGatewayStatus,
  homeDir: string,
  now: () => number,
): boolean {
  const configPath = claudeCliSettingsPath(homeDir);
  if (!fs.existsSync(configPath)) {
    return false;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as unknown;
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object") {
    return false;
  }
  const settings = parsed as Record<string, unknown>;
  if (!settings.env || typeof settings.env !== "object" || Array.isArray(settings.env)) {
    return false;
  }
  const env = { ...(settings.env as Record<string, unknown>) };
  const codePalModelSet = new Set(status.claudeDesktop.inferenceModels);
  const codePalEnvValues: Record<string, string | Set<string>> = {
    ANTHROPIC_BASE_URL: status.claudeDesktop.baseUrl,
    ANTHROPIC_AUTH_TOKEN: status.claudeDesktop.apiKey,
    ANTHROPIC_MODEL: codePalModelSet,
    ANTHROPIC_DEFAULT_SONNET_MODEL: codePalModelSet,
    ANTHROPIC_DEFAULT_OPUS_MODEL: codePalModelSet,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: codePalModelSet,
  };
  let changed = false;
  for (const [key, ownedValue] of Object.entries(codePalEnvValues)) {
    const value = env[key];
    const owned = ownedValue instanceof Set
      ? typeof value === "string" && ownedValue.has(value)
      : value === ownedValue;
    if (owned) {
      delete env[key];
      changed = true;
    }
  }
  if (changed && env.CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY === "1") {
    delete env.CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY;
  }
  if (!changed) {
    return false;
  }
  const next = { ...settings };
  if (Object.keys(env).length > 0) {
    next.env = env;
  } else {
    delete next.env;
  }
  writeJsonIfChanged(configPath, next, now);
  return true;
}

function restoreClaudeCliGatewayEnvResult(
  status: ProviderGatewayStatus,
  homeDir: string,
  now: () => number,
): ProviderGatewayClientSetupResult {
  const configPath = claudeCliSettingsPath(homeDir);
  const changed = restoreClaudeCliGatewayEnv(status, homeDir, now);
  return {
    ok: true,
    target: "claude-cli-restore",
    changed,
    configPath,
    message: changed
      ? "Claude CLI restored to the previous provider env. Restart Claude CLI sessions to reload it."
      : "Claude CLI has no saved CodePal Gateway env to restore.",
  };
}

function codexConfigPath(homeDir: string): string {
  return path.join(homeDir, ".codex", "config.toml");
}

function codexGatewayRestoreStatePath(homeDir: string): string {
  return path.join(homeDir, ".codex", "codepal-provider-gateway-state.json");
}

function readCodexGatewayRestoreState(homeDir: string): CodexGatewayRestoreState | null {
  const statePath = codexGatewayRestoreStatePath(homeDir);
  if (!fs.existsSync(statePath)) {
    return null;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as CodexGatewayRestoreState) : null;
  } catch {
    return null;
  }
}

function writeCodexGatewayRestoreState(
  homeDir: string,
  state: CodexGatewayRestoreState,
  now: () => number,
): void {
  writeJsonIfChanged(codexGatewayRestoreStatePath(homeDir), state, now);
}

function deleteCodexGatewayRestoreState(homeDir: string): void {
  const statePath = codexGatewayRestoreStatePath(homeDir);
  if (fs.existsSync(statePath)) {
    fs.rmSync(statePath);
  }
}

function removeManagedCodexBlock(contents: string): string {
  const pattern = new RegExp(
    `\\n?${CODEX_PROVIDER_BLOCK_START}[\\s\\S]*?${CODEX_PROVIDER_BLOCK_END}\\n?`,
    "g",
  );
  return contents.replace(pattern, "\n").replace(/\n{3,}/g, "\n\n");
}

function stripLegacyCodexRootDefaults(contents: string): string {
  const lines = contents.split(/\n/);
  const firstSection = lines.findIndex((line) => /^\s*\[/.test(line));
  const rootEnd = firstSection === -1 ? lines.length : firstSection;
  const rootLines = lines.slice(0, rootEnd);
  const restLines = lines.slice(rootEnd);
  const legacyProvider = rootLines.some((line) => /^\s*model_provider\s*=\s*"codepal"\s*$/.test(line));
  if (!legacyProvider) {
    return contents;
  }
  const cleanedRoot = rootLines.filter((line) => {
    if (/^\s*model_provider\s*=\s*"codepal"\s*$/.test(line)) {
      return false;
    }
    return !/^\s*model\s*=/.test(line);
  });
  return [...cleanedRoot, ...restLines].join("\n").replace(/\n{3,}/g, "\n\n");
}

function codexRootRange(contents: string): { lines: string[]; rootEnd: number } {
  const lines = contents.split(/\n/);
  const firstSection = lines.findIndex((line) => /^\s*\[/.test(line));
  return { lines, rootEnd: firstSection === -1 ? lines.length : firstSection };
}

function codexRootValue(contents: string, key: "model" | "model_provider"): string | null {
  const { lines, rootEnd } = codexRootRange(contents);
  for (const line of lines.slice(0, rootEnd)) {
    const match = line.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"\\s*$`));
    if (match) {
      return match[1];
    }
  }
  return null;
}

function setCodexRootValue(
  contents: string,
  key: "model" | "model_provider",
  value: string | null,
): string {
  const { lines, rootEnd } = codexRootRange(contents);
  let replaced = false;
  const rootLines = lines.slice(0, rootEnd).filter((line) => {
    if (new RegExp(`^\\s*${key}\\s*=`).test(line)) {
      if (value !== null && !replaced) {
        replaced = true;
        return true;
      }
      return false;
    }
    return true;
  });
  if (value !== null) {
    const nextLine = `${key} = "${value}"`;
    if (replaced) {
      const index = rootLines.findIndex((line) => new RegExp(`^\\s*${key}\\s*=`).test(line));
      rootLines[index] = nextLine;
    } else {
      rootLines.unshift(nextLine);
    }
  }
  return [...rootLines, ...lines.slice(rootEnd)].join("\n").replace(/\n{3,}/g, "\n\n");
}

function isCodexGatewayActive(contents: string): boolean {
  const modelProvider = codexRootValue(contents, "model_provider");
  const model = codexRootValue(contents, "model");
  return modelProvider === "codepal" && Boolean(model);
}

function stripCodexGatewayRootDefaults(contents: string): string {
  if (!isCodexGatewayActive(contents)) {
    return contents;
  }
  return setCodexRootValue(setCodexRootValue(contents, "model_provider", null), "model", null);
}

function codexProviderBlock(status: ProviderGatewayStatus): string {
  const model = status.codexDesktop.model ?? "default";
  return [
    CODEX_PROVIDER_BLOCK_START,
    "[model_providers.codepal]",
    'name = "CodePal Gateway"',
    `base_url = "${status.listener.localUrl.replace(/\/$/, "")}/v1"`,
    'wire_api = "responses"',
    "requires_openai_auth = false",
    'http_headers = { Authorization = "Bearer local-proxy" }',
    "",
    "[profiles.codepal-gateway]",
    `model = "${model}"`,
    'model_provider = "codepal"',
    CODEX_PROVIDER_BLOCK_END,
    "",
  ].join("\n");
}

export function codexConfigContents(current: string, status: ProviderGatewayStatus): string {
  const withoutManagedBlock = removeManagedCodexBlock(current);
  const withoutLegacyGlobalDefaults = stripLegacyCodexRootDefaults(withoutManagedBlock).trimEnd();
  return `${withoutLegacyGlobalDefaults ? `${withoutLegacyGlobalDefaults}\n\n` : ""}${codexProviderBlock(status)}`;
}

function isCodexConfigCurrent(current: string, status: ProviderGatewayStatus): boolean {
  const withoutActiveRoot = stripCodexGatewayRootDefaults(current);
  return codexConfigContents(withoutActiveRoot, status) === withoutActiveRoot;
}

function configureCodexDesktop(
  status: ProviderGatewayStatus,
  homeDir: string,
  now: () => number,
): ProviderGatewayClientSetupResult {
  const configPath = codexConfigPath(homeDir);
  const previous = fs.existsSync(configPath) ? fs.readFileSync(configPath, "utf8") : "";
  const model = status.codexDesktop.model ?? "default";
  if (!isCodexGatewayActive(previous)) {
    writeCodexGatewayRestoreState(
      homeDir,
      {
        previousModel: codexRootValue(previous, "model"),
        previousModelProvider: codexRootValue(previous, "model_provider"),
        savedAt: now(),
      },
      now,
    );
  }
  const profileContents = codexConfigContents(previous, status);
  const next = setCodexRootValue(
    setCodexRootValue(profileContents, "model", model),
    "model_provider",
    "codepal",
  );
  const writeResult = writeTextIfChanged(configPath, next, now);
  return {
    ok: true,
    target: "codex-desktop",
    changed: writeResult.changed,
    configPath,
    backupPath: writeResult.backupPath,
    message: writeResult.changed
      ? "Codex Desktop switched to CodePal Gateway. Restart Codex Desktop to reload config."
      : "Codex Desktop is already switched to CodePal Gateway.",
  };
}

function restoreCodexDesktop(
  status: ProviderGatewayStatus,
  homeDir: string,
  now: () => number,
): ProviderGatewayClientSetupResult {
  const configPath = codexConfigPath(homeDir);
  const previous = fs.existsSync(configPath) ? fs.readFileSync(configPath, "utf8") : "";
  const state = readCodexGatewayRestoreState(homeDir);
  if (!state) {
    return {
      ok: true,
      target: "codex-desktop-restore",
      changed: false,
      configPath,
      message: "Codex Desktop has no saved previous provider to restore.",
    };
  }
  let next = removeManagedCodexBlock(stripCodexGatewayRootDefaults(previous)).trimEnd();
  next = setCodexRootValue(next, "model", state.previousModel ?? null);
  next = setCodexRootValue(next, "model_provider", state.previousModelProvider ?? null);
  next = next.trimEnd();
  if (next) {
    next = `${next}\n`;
  }
  const writeResult = writeTextIfChanged(configPath, next, now);
  deleteCodexGatewayRestoreState(homeDir);
  return {
    ok: true,
    target: "codex-desktop-restore",
    changed: writeResult.changed,
    configPath,
    backupPath: writeResult.backupPath,
    message: "Codex Desktop restored to the previous default provider. Restart Codex Desktop to reload config.",
  };
}

export function configureProviderGatewayClient(
  options: ProviderGatewayClientSetupOptions,
): ProviderGatewayClientSetupResult {
  const now = options.now ?? Date.now;
  if (options.target === "claude-desktop") {
    return configureClaudeDesktop(options.status, options.homeDir, now);
  }
  if (options.target === "claude-desktop-restore") {
    return restoreClaudeDesktop(options.status, options.homeDir, now);
  }
  if (options.target === "claude-cli") {
    return configureClaudeCliGatewayEnv({
      status: options.status,
      homeDir: options.homeDir,
      force: true,
      now,
    });
  }
  if (options.target === "claude-cli-restore") {
    return restoreClaudeCliGatewayEnvResult(options.status, options.homeDir, now);
  }
  if (options.target === "codex-desktop-restore") {
    return restoreCodexDesktop(options.status, options.homeDir, now);
  }
  return configureCodexDesktop(options.status, options.homeDir, now);
}

export function inspectProviderGatewayClientSetup(options: {
  target: ProviderGatewayClientSetupTarget;
  status: ProviderGatewayStatus;
  homeDir: string;
}): ProviderGatewayClientSetupStatus {
  if (options.target === "claude-desktop") {
    const configPath = findClaudeConfigPath(options.homeDir, options.status);
    if (!fs.existsSync(configPath)) {
      return {
        configured: false,
        configPath,
        restartRequired: false,
        message: "Claude Desktop gateway configuration has not been written yet.",
      };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as unknown;
      const desktopConfigured = isClaudeConfigCurrent(parsed, options.status);
      const configured = desktopConfigured;
      const meta = readClaudeMeta(options.homeDir);
      const desktopActive = desktopConfigured && meta.appliedId === claudeConfigId(configPath);
      const canRestore = Object.prototype.hasOwnProperty.call(meta, "codePalPreviousAppliedId");
      return {
        configured,
        active: desktopActive,
        canRestore,
        configPath,
        restartRequired: configured,
        message: configured
          ? desktopActive
            ? "Configured and active. Restart Claude Desktop to make sure it reloads this gateway profile. Use Restore to switch back to the previous provider."
            : "Configured but not active. Click Configure Claude to switch Claude Desktop to CodePal Gateway."
          : "Claude Desktop config exists but does not match current CodePal Gateway settings.",
      };
    } catch {
      return {
        configured: false,
        configPath,
        restartRequired: false,
        message: "Claude Desktop config exists but is not valid JSON.",
      };
    }
  }
  if (options.target === "claude-cli") {
    const configPath = claudeCliSettingsPath(options.homeDir);
    if (!fs.existsSync(configPath)) {
      return {
        configured: false,
        active: false,
        canRestore: Boolean(readClaudeCliGatewayRestoreState(options.homeDir)),
        configPath,
        restartRequired: false,
        message: "Claude CLI env has not been written yet.",
      };
    }
    const configured = isClaudeCliGatewayEnvCurrent(options);
    return {
      configured,
      active: configured,
      canRestore: Boolean(readClaudeCliGatewayRestoreState(options.homeDir)),
      configPath,
      restartRequired: true,
      message: configured
        ? "Configured and active. Restart Claude CLI sessions to reload CodePal Gateway env. Use Restore to switch back to the previous provider env."
        : "Claude CLI settings exist, but env is not using CodePal Gateway. Click Configure Claude CLI to update it.",
    };
  }
  const configPath = codexConfigPath(options.homeDir);
  if (!fs.existsSync(configPath)) {
    return {
      configured: false,
      configPath,
      restartRequired: false,
      message: "Codex config.toml has not been written yet.",
    };
  }
  const contents = fs.readFileSync(configPath, "utf8");
  const configured = isCodexConfigCurrent(contents, options.status);
  const active = isCodexGatewayActive(contents);
  const canRestore = Boolean(readCodexGatewayRestoreState(options.homeDir));
  return {
    configured,
    active,
    canRestore,
    configPath,
    restartRequired: configured,
    message: configured
      ? active
        ? "Configured and active. Restart Codex Desktop to reload CodePal Gateway. Use Restore to switch back to the previous default provider."
        : "Configured but not active. Click Configure Codex to switch Codex Desktop to CodePal Gateway."
      : "Codex config.toml exists but does not match current CodePal Gateway settings.",
  };
}

// Migration only: unwind settings owned by the removed CodePal gateway. An unrelated
// or manually switched provider is deliberately left untouched, even with old state.
export function restoreRetiredGatewayClients(
  status: ProviderGatewayStatus,
  homeDir: string,
  now = Date.now,
): string[] {
  const failures: string[] = [];
  function attempt(name: string, restore: () => void) {
    try { restore(); } catch { failures.push(name); }
  }

  attempt("Claude Desktop", () => {
    const meta = readClaudeMeta(homeDir);
    if (!meta.appliedId || !Object.hasOwn(meta, "codePalPreviousAppliedId")
        || !meta.entries?.some((entry) => entry.id === meta.appliedId && entry.name === CLAUDE_CONFIG_NAME)
        || claudeConfigId(findClaudeConfigPath(homeDir, status)) !== meta.appliedId) return;
    restoreClaudeDesktop(status, homeDir, now);
  });

  attempt("Claude CLI", () => {
    const configPath = claudeCliSettingsPath(homeDir);
    if (!fs.existsSync(configPath)) return;
    const settings = JSON.parse(fs.readFileSync(configPath, "utf8")) as { env?: Record<string, unknown> };
    if (settings.env?.ANTHROPIC_BASE_URL !== status.claudeDesktop.baseUrl
        || settings.env?.ANTHROPIC_AUTH_TOKEN !== status.claudeDesktop.apiKey) return;
    restoreClaudeCliGatewayEnv(status, homeDir, now);
  });

  attempt("Codex", () => {
    const configPath = codexConfigPath(homeDir);
    if (!fs.existsSync(configPath)) return;
    const contents = fs.readFileSync(configPath, "utf8");
    if (codexRootValue(contents, "model_provider") !== "codepal"
        || !contents.includes(CODEX_PROVIDER_BLOCK_START) || !contents.includes(CODEX_PROVIDER_BLOCK_END)) return;
    const saved = readCodexGatewayRestoreState(homeDir);
    if (!saved) throw new Error("Missing CodePal-owned restore state");
    restoreCodexDesktop(status, homeDir, now);
  });
  return failures;
}
