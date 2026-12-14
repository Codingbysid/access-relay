import { access, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

async function pathExists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vendorRuntime = path.join(root, 'vendor/agentic-web/skills/agentify-website/runtime');
const buildNetwork = path.join(root, 'vendor/agentic-web/skills/agentify-website/scripts/build_network.mjs');
const outRoot = path.join(root, 'sites');

const ORIGINS = {
  coordinator: process.env.PUBLIC_COORDINATOR_ORIGIN || 'http://plan.localtest.me:8080',
  museum: process.env.PUBLIC_MUSEUM_ORIGIN || 'http://localhost:8081',
  cafes: process.env.PUBLIC_CAFES_ORIGIN || 'http://127.0.0.1:8082',
};

const API_BASE = process.env.PUBLIC_API_BASE_URL || 'http://127.0.0.1:8787';

const SITES = [
  {
    id: 'museum',
    networkDir: 'networks/museum',
    hocon: 'museum_access.hocon',
    networkName: 'museum_access',
    publisherId: 'publisher-museum',
    title: 'AccessRelay Museum',
    callerOrigins: [ORIGINS.coordinator],
  },
  {
    id: 'cafes',
    networkDir: 'networks/cafes',
    hocon: 'cafe_access.hocon',
    networkName: 'cafe_access',
    publisherId: 'publisher-cafes',
    title: 'AccessRelay Cafés',
    callerOrigins: [ORIGINS.coordinator],
  },
  {
    id: 'coordinator',
    networkDir: 'networks/coordinator',
    hocon: 'accessrelay_planner.hocon',
    networkName: 'accessrelay_planner',
    publisherId: null,
    title: 'AccessRelay Planner',
    callerOrigins: ['*'],
  },
];

async function main() {
  await rm(outRoot, { recursive: true, force: true });
  await mkdir(outRoot, { recursive: true });

  for (const site of SITES) {
    const dest = path.join(outRoot, site.id);
    await mkdir(dest, { recursive: true });
    await mkdir(path.join(dest, 'bridge'), { recursive: true });

    await cp(path.join(root, site.networkDir, 'agent-manifest.json'), path.join(dest, 'agent-manifest.json'));
    if (site.id === 'coordinator') {
      await rewriteCoordinatorLlmRouter(path.join(dest, 'agent-manifest.json'));
      await rewriteCoordinatorPartnerOrigins({
        manifestPath: path.join(dest, 'agent-manifest.json'),
        hoconPath: path.join(root, site.networkDir, site.hocon),
        destHoconPath: path.join(dest, site.hocon),
      });
    } else {
      await rewriteVenueByokRouter(path.join(dest, 'agent-manifest.json'));
      await cp(path.join(root, site.networkDir, site.hocon), path.join(dest, site.hocon));
    }
    await writeFile(
      path.join(dest, 'links.json'),
      `${JSON.stringify({ version: 1, networks: { [site.networkName]: {} } }, null, 2)}\n`,
    );

    await cp(vendorRuntime, path.join(dest, 'runtime'), { recursive: true });
    await applyRemoteFetchPatch(path.join(dest, 'runtime/remote.js'));
    await applyConsentDeadlinePatch(path.join(dest, 'runtime/engine.js'));
    await applyFundedSessionBearerPatch({
      llmPath: path.join(dest, 'runtime/llm.js'),
      enginePath: path.join(dest, 'runtime/engine.js'),
    });
    await applyBoundedGraphTurnPatch({
      llmPath: path.join(dest, 'runtime/llm.js'),
      enginePath: path.join(dest, 'runtime/engine.js'),
      runnerPath: path.join(dest, 'runtime/runner.js'),
    });

    if (site.publisherId) {
      await writeVenueActions(dest, site);
    } else {
      await writeCoordinatorActions(dest);
    }

    await writeIndexHtml(dest, site);
    if (site.id === 'museum') {
      await buildVenueStaffIntoMuseum(dest);
    }
    if (site.id === 'coordinator') {
      const bundle = spawnSync(
        process.execPath,
        [path.join(root, 'scripts/bundle-evaluate.mjs'), path.join(dest, 'evaluate-browser.js')],
        { cwd: root, encoding: 'utf8' },
      );
      if (bundle.status !== 0) {
        console.error(bundle.stdout);
        console.error(bundle.stderr);
        throw new Error('evaluate browser bundle failed');
      }
    }

    const buildArgs = [
      buildNetwork,
      path.join(dest, site.hocon),
      '--manifest',
      path.join(dest, 'agent-manifest.json'),
      '--runtime',
      path.join(dest, 'runtime'),
    ];
    const result = spawnSync(process.execPath, buildArgs, { cwd: dest, encoding: 'utf8' });
    if (result.status !== 0) {
      console.error(result.stdout);
      console.error(result.stderr);
      throw new Error(`build_network failed for ${site.id}`);
    }
    const check = spawnSync(process.execPath, [...buildArgs, '--check'], { cwd: dest, encoding: 'utf8' });
    if (check.status !== 0) {
      console.error(check.stdout);
      console.error(check.stderr);
      throw new Error(`build_network --check failed for ${site.id}`);
    }
    console.log(`built ${site.id}`);
    if (result.stdout.trim()) console.log(result.stdout.trim());

    if (site.id === 'coordinator') {
      // React planner + Agentic Web artifacts on the same origin (coordinator-peach).
      await syncCoordinatorPublicArtifacts(dest);
      await buildReactCoordinatorIntoSite(dest);
    }
  }

  await writeFile(
    path.join(outRoot, 'origins.json'),
    `${JSON.stringify({ ...ORIGINS, apiBaseUrl: API_BASE, builtAt: new Date().toISOString() }, null, 2)}\n`,
  );
  console.log(`Wrote sites to ${outRoot}`);
}

async function applyRemoteFetchPatch(remotePath) {
  const patched = `// remote.js — AccessRelay build applies vendor/patches/0001-abortable-remote-fetch.patch
// Original upstream lacked AbortSignal/timeout on peer artifact fetches.

const DEFAULT_ARTIFACT_TIMEOUT_MS = 10_000;

function withTimeoutSignal(timeoutMs, outer) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException(\`Artifact fetch timed out after \${timeoutMs}ms\`, "TimeoutError"));
  }, timeoutMs);
  const onOuterAbort = () => controller.abort(outer?.reason);
  if (outer) {
    if (outer.aborted) onOuterAbort();
    else outer.addEventListener("abort", onOuterAbort, { once: true });
  }
  return {
    signal: controller.signal,
    clear() {
      clearTimeout(timer);
      outer?.removeEventListener("abort", onOuterAbort);
    },
  };
}

export async function fetchManifest(originUrl, { signal, timeoutMs = DEFAULT_ARTIFACT_TIMEOUT_MS } = {}) {
  const base = originUrl.replace(/\\/$/, "");
  const url = \`\${base}/agent-manifest.json\`;
  const gate = withTimeoutSignal(timeoutMs, signal);
  let resp;
  try {
    resp = await fetch(url, { signal: gate.signal, redirect: "error" });
  } finally {
    gate.clear();
  }
  if (!resp.ok) throw new Error(\`manifest fetch \${resp.status} for \${url}\`);
  const manifest = await resp.json();
  return { manifest, base, url };
}

export async function fetchText(url, { signal, timeoutMs = DEFAULT_ARTIFACT_TIMEOUT_MS } = {}) {
  const gate = withTimeoutSignal(timeoutMs, signal);
  let resp;
  try {
    resp = await fetch(url, { signal: gate.signal, redirect: "error" });
  } finally {
    gate.clear();
  }
  if (!resp.ok) throw new Error(\`fetch \${resp.status} for \${url}\`);
  return resp.text();
}

export function resolveUrl(base, path) {
  if (/^https?:\\/\\//i.test(path)) return path;
  return base.replace(/\\/$/, "") + (path.startsWith("/") ? path : "/" + path);
}

export class RemoteRegistry {
  constructor({ maxDepth = 5, trace } = {}) {
    this.maxDepth = maxDepth;
    this.trace = trace;
    this.cache = new Map();
  }

  cacheKey(origin, agentName) {
    return \`\${origin}::\${agentName}\`;
  }

  get(origin, agentName) {
    return this.cache.get(this.cacheKey(origin, agentName));
  }

  set(origin, agentName, session) {
    this.cache.set(this.cacheKey(origin, agentName), session);
  }

  checkCycle(chain, origin, agentName) {
    const key = this.cacheKey(origin, agentName);
    if (chain.includes(key)) {
      const error = new Error(\`composition cycle detected: \${[...chain, key].join(" -> ")}\`);
      error.code = "COMPOSITION_CYCLE";
      throw error;
    }
    if (chain.length >= this.maxDepth) {
      const error = new Error(\`composition depth limit (\${this.maxDepth}) exceeded\`);
      error.code = "COMPOSITION_DEPTH";
      throw error;
    }
  }
}
`;
  await writeFile(remotePath, patched);
}

function defaultByokRouterUrl() {
  if (process.env.PUBLIC_BYOK_ROUTER_URL?.trim()) {
    return process.env.PUBLIC_BYOK_ROUTER_URL.trim();
  }
  return ORIGINS.coordinator.startsWith('https://')
    ? 'https://openrouter.ai/api/v1'
    : 'http://127.0.0.1:8790/v1';
}

async function rewriteVenueByokRouter(manifestPath) {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.llm_router = {
    ...(manifest.llm_router || {}),
    byok_router: defaultByokRouterUrl(),
  };
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

/** AccessRelay: 90s composition deadline must not tick while consent modal is open. */
/** Point the planner at the Fastify funded gateway (no local :8790 BYOK proxy required). */
async function rewriteCoordinatorLlmRouter(manifestPath) {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const fundedBase = `${API_BASE.replace(/\/$/, '')}/api/v1/inference/v1`;
  // build_network requires byok_router ≠ base_url when publisher_funded is true.
  const byokBase = defaultByokRouterUrl();
  manifest.llm_router = {
    ...(manifest.llm_router || {}),
    base_url: fundedBase,
    byok_router: byokBase,
    publisher_funded: true,
    mock: false,
  };
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

/**
 * Rewrite coordinator partner tool URLs + allowed_peers from PUBLIC_MUSEUM_ORIGIN /
 * PUBLIC_CAFES_ORIGIN so hosting builds use HTTPS peer origins (not localhost ports).
 */
async function rewriteCoordinatorPartnerOrigins({ manifestPath, hoconPath, destHoconPath }) {
  const museumOrigin = ORIGINS.museum.replace(/\/$/, '');
  const cafesOrigin = ORIGINS.cafes.replace(/\/$/, '');
  const museumTool = `${museumOrigin}/museum_access`;
  const cafesTool = `${cafesOrigin}/cafe_access`;

  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.allowed_peers = [museumOrigin, cafesOrigin];
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  let hocon = await readFile(hoconPath, 'utf8');
  hocon = hocon
    .replaceAll('http://localhost:8081/museum_access', museumTool)
    .replaceAll('http://127.0.0.1:8082/cafe_access', cafesTool)
    .replaceAll('http://localhost:8081', museumOrigin)
    .replaceAll('http://127.0.0.1:8082', cafesOrigin);
  await writeFile(destHoconPath, hocon);
}

async function applyConsentDeadlinePatch(enginePath) {
  const src = await readFile(enginePath, 'utf8');
  const needle = 'requestConsent: (info) => self.requestConsent(info),';
  const replacement = `requestConsent: async (info) => {
        // AccessRelay patch 0002: pause composition.deadline during awaiting_consent.
        const started = Date.now();
        try {
          return await self.requestConsent(info);
        } finally {
          if (composition && Number.isFinite(composition.deadline)) {
            const paused = Date.now() - started;
            composition.deadline += paused;
            composition.consentPausedMs = (composition.consentPausedMs || 0) + paused;
          }
        }
      },`;
  if (!src.includes(needle)) {
    throw new Error(`consent deadline patch target missing in ${enginePath}`);
  }
  await writeFile(enginePath, src.replace(needle, replacement));
}

/**
 * AccessRelay patch 0003: mint funded session and send Bearer only to
 * /api/v1/inference/v1 chat completions — never to peer venue origins.
 */
async function applyFundedSessionBearerPatch({ llmPath, enginePath }) {
  let llm = await readFile(llmPath, 'utf8');
  const ctorNeedle = `constructor({ baseUrl, apiKey, trace, mock, publisherFunded }) {
    this.baseUrl = (baseUrl || "").replace(/\\/$/, "");
    this.trace = trace;
    this.mock = !!mock;
    // A publisher-funded router is paid for by the site. It needs no key and
    // never receives the visitor's.
    this.publisherFunded = !!publisherFunded;
    this.apiKey = this.publisherFunded ? "" : apiKey || "";
  }`;
  const ctorReplacement = `constructor({ baseUrl, apiKey, trace, mock, publisherFunded, fundedSessionFetcher }) {
    this.baseUrl = (baseUrl || "").replace(/\\/$/, "");
    this.trace = trace;
    this.mock = !!mock;
    // A publisher-funded router is paid for by the site. It needs no key and
    // never receives the visitor's.
    this.publisherFunded = !!publisherFunded;
    this.apiKey = this.publisherFunded ? "" : apiKey || "";
    // AccessRelay patch 0003: session mint for funded gateway only.
    this.fundedSessionFetcher = typeof fundedSessionFetcher === "function" ? fundedSessionFetcher : null;
    this.fundedSessionToken = "";
  }

  /** True only for the AccessRelay Fastify funded inference base path. */
  isFundedInferenceBase() {
    try {
      const path = new URL(this.baseUrl).pathname.replace(/\\/$/, "");
      return path.endsWith("/api/v1/inference/v1");
    } catch {
      return false;
    }
  }

  async authorizationHeader() {
    // Never used for peer venue fetches — only chat/completions on this.baseUrl.
    if (this.publisherFunded && this.isFundedInferenceBase() && this.fundedSessionFetcher) {
      if (!this.fundedSessionToken) {
        this.fundedSessionToken = await this.fundedSessionFetcher();
      }
      if (this.fundedSessionToken) return { Authorization: \`Bearer \${this.fundedSessionToken}\` };
      return {};
    }
    if (this.apiKey) return { Authorization: \`Bearer \${this.apiKey}\` };
    return {};
  }`;
  if (!llm.includes(ctorNeedle)) {
    throw new Error(`funded session patch ctor target missing in ${llmPath}`);
  }
  llm = llm.replace(ctorNeedle, ctorReplacement);

  const headersNeedle = `const headers = {
        "Content-Type": "application/json",
        ...(this.apiKey ? { Authorization: \`Bearer \${this.apiKey}\` } : {}),
      };`;
  const headersReplacement = `const headers = {
        "Content-Type": "application/json",
        ...(await this.authorizationHeader()),
      };`;
  if (!llm.includes(headersNeedle)) {
    throw new Error(`funded session patch headers target missing in ${llmPath}`);
  }
  llm = llm.replace(headersNeedle, headersReplacement);
  await writeFile(llmPath, llm);

  let engine = await readFile(enginePath, 'utf8');
  const llmCtorNeedle =
    'const llm = new LlmClient({ baseUrl: routerBase, apiKey: publisherFunded ? "" : this.byokKey, trace: this.trace, mock, publisherFunded });';
  const llmCtorReplacement = `const llm = new LlmClient({
      baseUrl: routerBase,
      apiKey: publisherFunded ? "" : this.byokKey,
      trace: this.trace,
      mock,
      publisherFunded,
      // AccessRelay patch 0003: mint session; Authorization only on inference baseUrl.
      fundedSessionFetcher: publisherFunded ? () => this.ensureFundedSessionToken(routerBase) : null,
    });`;
  if (!engine.includes(llmCtorNeedle)) {
    throw new Error(`funded session patch engine LlmClient target missing in ${enginePath}`);
  }
  engine = engine.replace(llmCtorNeedle, llmCtorReplacement);

  const methodAnchor = '  // Every hop is constrained by the immediate caller\'s published manifest. The';
  if (!engine.includes(methodAnchor)) {
    throw new Error(`funded session patch engine method anchor missing in ${enginePath}`);
  }
  if (!engine.includes('async ensureFundedSessionToken(')) {
    const method = `  // AccessRelay patch 0003: mint HMAC funded session for inference gateway only.
  async ensureFundedSessionToken(routerBase) {
    if (this._fundedSessionToken && this._fundedSessionExpiresAt > Date.now()) {
      return this._fundedSessionToken;
    }
    let sessionUrl;
    try {
      const base = new URL(routerBase);
      if (!base.pathname.replace(/\\/$/, "").endsWith("/api/v1/inference/v1")) {
        throw new Error("publisher_funded router is not an AccessRelay inference gateway");
      }
      sessionUrl = new URL("/api/v1/demo/session", base.origin).href;
    } catch (err) {
      throw new Error(\`Funded session mint unavailable: \${err instanceof Error ? err.message : String(err)}\`);
    }
    const resp = await fetch(sessionUrl, { method: "POST", headers: { Accept: "application/json" } });
    if (!resp.ok) {
      const text = await resp.text().catch(() => "");
      throw new Error(\`Funded session mint failed (\${resp.status}): \${text.slice(0, 200)}\`);
    }
    const body = await resp.json();
    if (!body?.token || typeof body.token !== "string") {
      throw new Error("Funded session mint returned no token.");
    }
    this._fundedSessionToken = body.token;
    this._fundedSessionExpiresAt = body.expiresAt ? Date.parse(body.expiresAt) - 30_000 : Date.now() + 25 * 60_000;
    this.trace?.note?.("funded_session", {
      sessionId: body.sessionId || null,
      inferenceBase: routerBase,
      // Token never logged.
    });
    return this._fundedSessionToken;
  }

`;
    engine = engine.replace(methodAnchor, `${method}${methodAnchor}`);
  }
  await writeFile(enginePath, engine);
}

/**
 * AccessRelay patch 0004: bounded, abortable graph turns.
 *
 * - Engine.runTurn accepts { signal, limits, runId }. limits override the
 *   composition budget (maxAgentCalls, maxRemoteCalls, maxModelCalls, deadlineMs).
 * - Every model call consumes a model budget and honours the run AbortSignal,
 *   so a cancelled or runaway graph stops spending funded inference.
 * - The funded gateway receives X-AccessRelay-Run-Id so the per-run call and
 *   token caps apply to one graph turn instead of every call being its own run.
 */
async function applyBoundedGraphTurnPatch({ llmPath, enginePath, runnerPath }) {
  const replaceOnce = (source, needle, replacement, label) => {
    if (!source.includes(needle)) {
      throw new Error(`bounded graph patch target missing: ${label}`);
    }
    return source.replace(needle, () => replacement);
  };

  let llm = await readFile(llmPath, 'utf8');
  llm = replaceOnce(
    llm,
    'constructor({ baseUrl, apiKey, trace, mock, publisherFunded, fundedSessionFetcher }) {',
    'constructor({ baseUrl, apiKey, trace, mock, publisherFunded, fundedSessionFetcher, runIdProvider }) {',
    'llm ctor signature',
  );
  llm = replaceOnce(
    llm,
    '    this.fundedSessionToken = "";\n  }',
    `    this.fundedSessionToken = "";
    // AccessRelay patch 0004: run id for per-run quota on the funded gateway.
    this.runIdProvider = typeof runIdProvider === "function" ? runIdProvider : null;
  }

  /** X-AccessRelay-Run-Id, sent only to the AccessRelay funded inference base. */
  runIdHeader() {
    if (!this.publisherFunded || !this.isFundedInferenceBase() || !this.runIdProvider) return {};
    const runId = String(this.runIdProvider() || "").trim();
    return /^[A-Za-z0-9._:-]{1,128}$/.test(runId) ? { "X-AccessRelay-Run-Id": runId } : {};
  }`,
    'llm ctor body',
  );
  llm = replaceOnce(
    llm,
    '        ...(await this.authorizationHeader()),\n      };',
    '        ...(await this.authorizationHeader()),\n        ...this.runIdHeader(),\n      };',
    'llm headers',
  );
  llm = replaceOnce(
    llm,
    '  async chat({ model, messages, tools, origin, parentSpan, onContentDelta, signal }) {',
    '  async chat({ model, messages, tools, origin, parentSpan, onContentDelta, signal, llmOptions }) {',
    'llm chat signature',
  );
  llm = replaceOnce(
    llm,
    '    if (tools && tools.length) {\n      body.tools = tools;',
    `    // AccessRelay patch 0004: short, deterministic routing turns on the funded gateway only.
    if (this.publisherFunded && llmOptions) {
      if (Number.isFinite(llmOptions.temperature)) body.temperature = llmOptions.temperature;
      if (Number.isFinite(llmOptions.max_tokens)) body.max_tokens = llmOptions.max_tokens;
      if (typeof llmOptions.reasoning_effort === "string" && llmOptions.reasoning_effort) body.reasoning_effort = llmOptions.reasoning_effort;
    }
    if (tools && tools.length) {
      body.tools = tools;`,
    'llm body options',
  );
  await writeFile(llmPath, llm);

  let runner = await readFile(runnerPath, 'utf8');
  runner = replaceOnce(
    runner,
    '  if (now >= composition.deadline) return "the composition deadline was reached";',
    '  if (composition.signal?.aborted) return "the run was cancelled";\n  if (now >= composition.deadline) return "the composition deadline was reached";',
    'runner remote budget',
  );
  runner = replaceOnce(
    runner,
    '  if (now >= composition.deadline) return "the 90-second query deadline was reached";',
    '  if (composition.signal?.aborted) return "the run was cancelled";\n  if (now >= composition.deadline) return "the query deadline was reached";',
    'runner agent budget',
  );
  runner = replaceOnce(
    runner,
    'export function consumeAgentBudget(composition, now = Date.now()) {',
    `// AccessRelay patch 0004: strict per-turn model-call limit and cancellation.
export function consumeModelBudget(composition, now = Date.now()) {
  if (!composition) return null;
  if (composition.signal?.aborted) return "the run was cancelled";
  if (now >= composition.deadline) return "the query deadline was reached";
  if (Number.isFinite(composition.maxModelCalls) && (composition.modelCalls || 0) >= composition.maxModelCalls) {
    return \`the per-query limit of \${composition.maxModelCalls} model calls was reached\`;
  }
  composition.modelCalls = (composition.modelCalls || 0) + 1;
  return null;
}

function mergeAbortSignals(first, second) {
  if (!first) return second;
  if (!second) return first;
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function") {
    return AbortSignal.any([first, second]);
  }
  const merged = new AbortController();
  const forward = (source) => () => merged.abort(source.reason);
  if (first.aborted) merged.abort(first.reason); else first.addEventListener("abort", forward(first), { once: true });
  if (second.aborted) merged.abort(second.reason); else second.addEventListener("abort", forward(second), { once: true });
  return merged.signal;
}

export function consumeAgentBudget(composition, now = Date.now()) {`,
    'runner model budget insert',
  );
  runner = replaceOnce(
    runner,
    `      const attempt = await runInterruptibleModelCall(isTopFrontMan ? ctx.turnControl : null, (signal) =>
        llm.chat({ model, messages, tools: toolSchemas, origin, parentSpan: agentSpan, onContentDelta, signal }));`,
    `      ctx.composition?.signal?.throwIfAborted?.();
      const modelBudgetReason = consumeModelBudget(ctx.composition);
      if (modelBudgetReason) {
        ctx.trace.note("composition_limit", {
          parent: agentSpan, origin, agent: agentName, reason: modelBudgetReason, modelCalls: ctx.composition?.modelCalls,
        });
        throw new Error(\`Model call blocked: \${modelBudgetReason}.\`);
      }
      const attempt = await runInterruptibleModelCall(isTopFrontMan ? ctx.turnControl : null, (signal) =>
        llm.chat({ model, messages, tools: toolSchemas, origin, parentSpan: agentSpan, onContentDelta, signal: mergeAbortSignals(signal, ctx.composition?.signal), llmOptions: ctx.composition?.llmOptions }));`,
    'runner model call',
  );
  await writeFile(runnerPath, runner);

  let engine = await readFile(enginePath, 'utf8');
  engine = replaceOnce(
    engine,
    '      fundedSessionFetcher: publisherFunded ? () => this.ensureFundedSessionToken(routerBase) : null,\n',
    '      fundedSessionFetcher: publisherFunded ? () => this.ensureFundedSessionToken(routerBase) : null,\n      // AccessRelay patch 0004: one run id per graph turn.\n      runIdProvider: () => this.activeRunId || "",\n',
    'engine llm run id',
  );
  engine = replaceOnce(
    engine,
    'async runTurn(userText, { slyData, interaction, _streamToken, _turnControl } = {}) {\n    if (!this.top) await this.loadTop();',
    `async runTurn(userText, { slyData, interaction, _streamToken, _turnControl, signal, limits, runId } = {}) {
    // AccessRelay patch 0004: cancelled turns never start; limits bound every graph.
    signal?.throwIfAborted?.();
    this.activeRunId = runId || "";
    if (!this.top) await this.loadTop();`,
    'engine runTurn signature',
  );
  engine = replaceOnce(
    engine,
    `          maxRemoteCalls: 4,
          maxCallsPerPeer: 1,
          agentCalls: 0,
          maxAgentCalls: 24,
          deadline: Date.now() + 90_000,`,
    `          maxRemoteCalls: Number.isFinite(limits?.maxRemoteCalls) ? limits.maxRemoteCalls : 4,
          maxCallsPerPeer: 1,
          agentCalls: 0,
          maxAgentCalls: Number.isFinite(limits?.maxAgentCalls) ? limits.maxAgentCalls : 24,
          modelCalls: 0,
          maxModelCalls: Number.isFinite(limits?.maxModelCalls) ? limits.maxModelCalls : Infinity,
          signal: signal || null,
          llmOptions: {
            ...(Number.isFinite(limits?.temperature) ? { temperature: limits.temperature } : {}),
            ...(Number.isFinite(limits?.maxOutputTokens) ? { max_tokens: limits.maxOutputTokens } : {}),
            ...(typeof limits?.reasoningEffort === "string" && limits.reasoningEffort ? { reasoning_effort: limits.reasoningEffort } : {}),
          },
          deadline: Date.now() + (Number.isFinite(limits?.deadlineMs) ? limits.deadlineMs : 90_000),`,
    'engine composition',
  );
  await writeFile(enginePath, engine);
}

async function writeVenueActions(dest, site) {
  const shared = await readFile(path.join(root, 'networks/shared/venue-read-actions.js'), 'utf8');
  await writeFile(path.join(dest, 'venue-read-actions.js'), shared);

  const makeActionsModule = (venueReadImport) => `import { createVenueReadActions } from '${venueReadImport}';

const actionsApi = createVenueReadActions({
  apiBaseUrl: ${JSON.stringify(API_BASE)},
  publisherId: ${JSON.stringify(site.publisherId)},
  callerOrigins: ${JSON.stringify(site.callerOrigins)},
});

export function registerActions(actions) {
  actionsApi.registerAll(actions);
}
`;
  // Bridge frame resolves modules from /bridge/, so shared helpers live one directory up.
  await writeFile(path.join(dest, 'site-actions.js'), makeActionsModule('./venue-read-actions.js'));
  await writeFile(path.join(dest, 'bridge/bridge-actions.js'), makeActionsModule('../venue-read-actions.js'));
}

async function writeCoordinatorActions(dest) {
  // Import the bundled access-engine directly inside the bridge iframe.
  // Do NOT depend on a parent-page global — the React SPA never sets
  // __accessrelayEvaluatePublicCase, and bridge iframes cannot see parent globals.
  const bridgeEvaluate = `import { evaluate } from '../evaluate-browser.js';

const RESEARCH_PUBLIC_FIELDS = ['placeId', 'venueName', 'officialWebsiteUrl', 'visitDate'];
const RESEARCH_URL = ${JSON.stringify(`${API_BASE}/api/v1/research/venue-facts`)};

function publicResearchBody(args) {
  const body = {};
  if (!args || typeof args !== 'object') return body;
  for (const key of RESEARCH_PUBLIC_FIELDS) {
    const value = args[key];
    if (typeof value === 'string' && value.trim()) body[key] = value.trim();
  }
  return body;
}

// Profile/snapshot travel as JSON strings because the runtime action schema subset
// rejects open objects (additionalProperties must be false).
export function registerActions(actions) {
  actions.register({
    name: 'research_public_venue',
    description:
      'Reads published accessibility text from an official public website and returns a short summary. Call this FIRST and ONCE for any official-website request. Accepts only placeId, venueName, officialWebsiteUrl, and visitDate. Never accepts private requirements.',
    effect: 'read',
    availability: 'local-only',
    callerOrigins: ['*'],
    // Server work is bounded (about 26 seconds worst case); this must not cut it off first.
    timeoutMs: 30000,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['officialWebsiteUrl'],
      properties: {
        placeId: { type: 'string', minLength: 1, maxLength: 300 },
        venueName: { type: 'string', minLength: 1, maxLength: 300 },
        officialWebsiteUrl: { type: 'string', minLength: 8, maxLength: 2000 },
        visitDate: { type: 'string', minLength: 10, maxLength: 10 },
      },
    },
    execute: async (args, ctx) => {
      const signal = ctx && ctx.signal;
      const body = publicResearchBody(args);
      if (!body.officialWebsiteUrl) {
        throw new Error('officialWebsiteUrl is required.');
      }
      // The page may expose { Authorization, 'X-AccessRelay-Run-Id' } for funded
      // extraction. Without it the API uses keyword matching only (no Gemini spend).
      const authHook = globalThis.__accessrelayResearchHeaders;
      const extraHeaders = typeof authHook === 'function' ? authHook(body) || {} : {};
      const response = await fetch(RESEARCH_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...extraHeaders },
        body: JSON.stringify(body),
        signal,
      });
      const payload = await response.json();
      if (!response.ok) {
        const message = payload?.error?.message || payload?.message || 'Venue research failed.';
        throw new Error(message);
      }
      globalThis.__accessrelayLastPublicResearch = payload;
      return payload;
    },
  });
  actions.register({
    name: 'evaluate_public_case',
    description:
      'Stateless evaluation of caller-supplied public JSON strings for a requirement profile and access snapshot. Does not read the current visitor private state.',
    effect: 'read',
    availability: 'bridge',
    callerOrigins: ['*'],
    timeoutMs: 10000,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['profileJson', 'snapshotJson', 'evaluationTime'],
      properties: {
        profileJson: { type: 'string', minLength: 2, maxLength: 65536 },
        snapshotJson: { type: 'string', minLength: 2, maxLength: 65536 },
        evaluationTime: { type: 'string', minLength: 1, maxLength: 40 },
      },
    },
    execute: async (args) => {
      const profile = JSON.parse(args.profileJson);
      const snapshot = JSON.parse(args.snapshotJson);
      const assessments = evaluate(profile, snapshot, args.evaluationTime);
      return { assessments };
    },
  });
}
`;
  await writeFile(path.join(dest, 'site-actions.js'), bridgeEvaluate);
  await writeFile(path.join(dest, 'bridge/bridge-actions.js'), bridgeEvaluate);
}

async function writeIndexHtml(dest, site) {
  const isCoordinator = site.id === 'coordinator';
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${site.title}</title>
    <style>
      :root { color-scheme: light; font-family: "Iowan Old Style", "Palatino Linotype", Palatino, serif; }
      body { margin: 0; background: linear-gradient(160deg, #f7f1e8, #d9e6ef 55%, #f3efe7); color: #1b1b1b; min-height: 100vh; }
      header, main { max-width: 960px; margin: 0 auto; padding: 24px 16px; }
      h1 { font-size: clamp(2rem, 5vw, 3.4rem); margin: 0 0 8px; letter-spacing: -0.03em; }
      .note { color: #40515f; max-width: 42rem; }
      #app { min-height: 420px; margin-top: 24px; background: rgba(255,255,255,0.72); border: 1px solid #c9d3db; }
      #consent, #trace, #evidence { margin-top: 16px; padding: 12px; background: rgba(255,255,255,0.8); border: 1px solid #c9d3db; }
      #consent[hidden], #evidence[hidden] { display: none; }
      button { font: inherit; padding: 8px 14px; margin-right: 8px; }
      pre { white-space: pre-wrap; word-break: break-word; font-size: 12px; }
      .demo { font-size: 0.95rem; color: #6a3b0d; }
    </style>
  </head>
  <body>
    <header>
      <p class="demo">Demonstration site. Venue facts are labeled demo data.</p>
      <h1>${site.title}</h1>
      <p class="note">${
        isCoordinator
          ? 'Collect published access facts from approved venue origins after explicit consent. Local code compares requirements; travel is not checked.'
          : 'Publishes public access facts through agent read actions. No staff tokens are available in this bridge.'
      }</p>
    </header>
    <main>
      ${
        isCoordinator
          ? `<section id="consent" hidden>
        <h2>Contact another origin?</h2>
        <p id="consent-origin"></p>
        <pre id="consent-payload"></pre>
        <button type="button" id="consent-allow">Allow</button>
        <button type="button" id="consent-deny">Deny</button>
      </section>
      <section id="explorer">
        <h2>Deterministic explorer</h2>
        <p class="note">Visibly separate from the live agent run. Loads museum facts through the public bridge after consent.</p>
        <label>Visit date <input id="visit-date" type="date" value="2026-12-08"></label>
        <button type="button" id="explore-museum">Load museum-demo facts</button>
        <pre id="evidence" hidden></pre>
      </section>`
          : ''
      }
      <div id="app"></div>
      <section id="trace">
        <h2>Sanitized run events</h2>
        <pre id="trace-log">No run yet.</pre>
      </section>
    </main>
    <script>
      // localtest.me is not a browser "secure context"; polyfill for agent runtime IDs.
      if (!globalThis.crypto) globalThis.crypto = {};
      if (typeof globalThis.crypto.randomUUID !== 'function') {
        globalThis.crypto.randomUUID = function randomUUID() {
          return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            const r = (Math.random() * 16) | 0;
            const v = c === 'x' ? r : (r & 0x3) | 0x8;
            return v.toString(16);
          });
        };
      }
    </script>
    <script type="module" src="./site.js"></script>
  </body>
</html>
`;
  await writeFile(path.join(dest, 'index.html'), html);

  if (isCoordinator) {
    await writeFile(
      path.join(dest, 'site.js'),
      coordinatorSiteJs(),
    );
  } else {
    await writeFile(
      path.join(dest, 'site.js'),
      venueSiteJs(site.title),
    );
  }
}

const PNPM = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

function runPnpm(args, env, failureMessage) {
  const result = spawnSync(PNPM, args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) {
    console.error(result.stdout);
    console.error(result.stderr);
    throw new Error(failureMessage);
  }
  return result;
}

/** Mirror protocol files into apps/coordinator/public for Vite dev/preview. */
async function syncCoordinatorPublicArtifacts(siteDest) {
  const publicDir = path.join(root, 'apps/coordinator/public');
  const mediaDir = path.join(publicDir, 'media');
  const mediaBackup = path.join(root, 'artifacts', 'coordinator-media-backup');

  // Preserve demo atmosphere images across the public/ wipe.
  if (await pathExists(mediaDir)) {
    await rm(mediaBackup, { recursive: true, force: true });
    await mkdir(path.dirname(mediaBackup), { recursive: true });
    await cp(mediaDir, mediaBackup, { recursive: true });
  }

  await rm(publicDir, { recursive: true, force: true });
  await mkdir(publicDir, { recursive: true });

  const entries = [
    'agent-manifest.json',
    'accessrelay_planner.network.json',
    'links.json',
    'agent-mcp.json',
    'site-actions.js',
    'evaluate-browser.js',
    'bridge',
    'runtime',
    '.well-known',
  ];
  for (const name of entries) {
    await cp(path.join(siteDest, name), path.join(publicDir, name), { recursive: true });
  }

  if (await pathExists(mediaBackup)) {
    await cp(mediaBackup, path.join(publicDir, 'media'), { recursive: true });
    await rm(mediaBackup, { recursive: true, force: true });
  }

  console.log('synced agent artifacts → apps/coordinator/public/');
}

/** Vite SPA into sites/coordinator; keep manifests/bridge/runtime on the same origin. */
async function buildReactCoordinatorIntoSite(dest) {
  await rm(path.join(dest, 'assets'), { recursive: true, force: true });
  await rm(path.join(dest, 'index.html'), { force: true });
  await rm(path.join(dest, 'site.js'), { force: true });

  runPnpm(
    ['--filter', '@accessrelay/coordinator', 'exec', 'vite', 'build'],
    {
      COORDINATOR_OUTDIR: dest,
      VITE_API_BASE_URL: API_BASE,
      PUBLIC_API_BASE_URL: API_BASE,
      VITE_MUSEUM_ORIGIN: ORIGINS.museum,
      PUBLIC_MUSEUM_ORIGIN: ORIGINS.museum,
      VITE_CAFES_ORIGIN: ORIGINS.cafes,
      PUBLIC_CAFES_ORIGIN: ORIGINS.cafes,
    },
    'React planner build into sites/coordinator failed',
  );
  console.log('built React planner into sites/coordinator/');
}

/** Build apps/venue-site into sites/museum/staff for museum-origin staff editor. */
async function buildVenueStaffIntoMuseum(dest) {
  const staffOut = path.join(dest, 'staff');
  runPnpm(
    ['--filter', '@accessrelay/venue-site', 'exec', 'vite', 'build'],
    {
      VENUE_SITE_OUTDIR: staffOut,
      VITE_API_BASE_URL: API_BASE,
      PUBLIC_API_BASE_URL: API_BASE,
      VITE_SUPABASE_URL:
        process.env.VITE_SUPABASE_URL?.trim() || process.env.SUPABASE_URL?.trim() || '',
      VITE_SUPABASE_PUBLISHABLE_KEY:
        process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ||
        process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ||
        '',
    },
    'venue-site staff build failed',
  );
  // Preserve old /staff.html bookmarks used in earlier demos.
  await writeFile(
    path.join(dest, 'staff.html'),
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=./staff/"><title>Museum staff</title></head><body><p><a href="./staff/">Open staff editor</a></p></body></html>\n`,
  );
  console.log('built museum staff editor into staff/');
}

function venueSiteJs(title) {
  return `import { boot } from './runtime/index.js';

const root = document.querySelector('#app');
const traceLog = document.querySelector('#trace-log');
const { engine, trace } = await boot(root, { originUrl: location.origin });
trace.subscribe?.((event) => {
  const safe = JSON.parse(JSON.stringify(event, (key, value) => {
    if (['key', 'authorization', 'cookie', 'apiKey', 'token', 'prompt'].includes(key)) return '[redacted]';
    return value;
  }));
  traceLog.textContent = JSON.stringify(safe, null, 2);
});
document.title = ${JSON.stringify(title)};
window.__accessrelayVenue = { engine, origin: location.origin };
`;
}

function coordinatorSiteJs() {
  return `import { boot } from './runtime/index.js';
import { ActionBridgeClient } from './runtime/action-transport.js';
import { evaluate } from './evaluate-browser.js';

const MUSEUM_ORIGIN = ${JSON.stringify(ORIGINS.museum)};

globalThis.__accessrelayEvaluatePublicCase = ({ profile, snapshot, evaluationTime }) => {
  return { assessments: evaluate(profile, snapshot, evaluationTime) };
};

const root = document.querySelector('#app');
const traceLog = document.querySelector('#trace-log');
const consentBox = document.querySelector('#consent');
const consentOrigin = document.querySelector('#consent-origin');
const consentPayload = document.querySelector('#consent-payload');
const evidence = document.querySelector('#evidence');
const events = [];

function pushEvent(event) {
  events.push(event);
  traceLog.textContent = JSON.stringify(events, null, 2);
}

const { engine, trace, actions } = await boot(root, { originUrl: location.origin });
trace.subscribe?.((event) => {
  const safe = JSON.parse(JSON.stringify(event, (key, value) => {
    if (['key', 'authorization', 'cookie', 'apiKey', 'token', 'prompt', 'requirements'].includes(key)) return '[redacted]';
    return value;
  }));
  pushEvent({ source: 'runtime', ...safe });
});

function requestConsent(task) {
  return new Promise((resolve) => {
    consentBox.hidden = false;
    consentOrigin.textContent = \`Exact origin: \${task.destinationOrigin}\`;
    consentPayload.textContent = JSON.stringify(task, null, 2);
    const allow = document.querySelector('#consent-allow');
    const deny = document.querySelector('#consent-deny');
    const finish = (allowed) => {
      consentBox.hidden = true;
      allow.onclick = null;
      deny.onclick = null;
      pushEvent({
        source: 'adapter',
        type: allowed ? 'consent_allowed' : 'consent_denied',
        origin: task.destinationOrigin,
        payload: task,
      });
      resolve(allowed);
    };
    allow.onclick = () => finish(true);
    deny.onclick = () => finish(false);
  });
}

document.querySelector('#explore-museum').addEventListener('click', async () => {
  const visitDate = document.querySelector('#visit-date').value;
  const task = {
    venueId: 'museum-demo',
    visitDate,
    destinationOrigin: MUSEUM_ORIGIN,
    networkUrl: \`\${MUSEUM_ORIGIN}/museum_access\`,
    requestText: \`Return published access facts for museum-demo for \${visitDate}.\`,
  };
  pushEvent({ source: 'adapter', type: 'awaiting_consent', task });
  const allowed = await requestConsent(task);
  if (!allowed) {
    pushEvent({ source: 'adapter', type: 'denied_no_contact', origin: task.destinationOrigin });
    return;
  }

  let client;
  try {
    pushEvent({ source: 'adapter', type: 'loading_manifest', url: \`\${MUSEUM_ORIGIN}/agent-manifest.json\` });
    const manifestResp = await fetch(\`\${MUSEUM_ORIGIN}/agent-manifest.json\`, { redirect: 'error' });
    if (!manifestResp.ok) throw new Error('manifest fetch failed');
    const manifest = await manifestResp.json();
    pushEvent({
      source: 'adapter',
      type: 'network_loaded',
      origin: MUSEUM_ORIGIN,
      network: manifest.networks?.[0]?.name,
    });

    const networkPath = manifest.networks?.[0]?.hocon || './museum_access.network.json';
    const networkUrl = new URL(networkPath, \`\${MUSEUM_ORIGIN}/\`).href;
    const networkResp = await fetch(networkUrl, { redirect: 'error' });
    if (!networkResp.ok) throw new Error('network fetch failed');
    pushEvent({ source: 'adapter', type: 'peer_network_fetched', url: networkUrl });

    const bridgeUrl = new URL(manifest.actions.bridge, \`\${MUSEUM_ORIGIN}/\`).href;
    client = new ActionBridgeClient(bridgeUrl, manifest.brand);
    await client.connect(false);
    pushEvent({ source: 'adapter', type: 'bridge_connected', origin: MUSEUM_ORIGIN, bridgeUrl });
    const catalog = await client.request('catalog');
    pushEvent({
      source: 'adapter',
      type: 'bridge_catalog',
      actions: catalog.map((item) => item.name),
    });
    const snapshot = await client.request('execute', {
      name: 'get_access_snapshot',
      args: { venueId: 'museum-demo' },
      requestId: \`explorer-\${crypto.randomUUID()}\`,
    });
    pushEvent({
      source: 'adapter',
      type: 'typed_evidence_captured',
      action: 'get_access_snapshot',
      origin: MUSEUM_ORIGIN,
      venueId: snapshot.venueId,
      revision: snapshot.revision,
    });

    const profile = {
      schemaVersion: '1.0',
      requirements: [
        { id: 'req-step', kind: 'step_free', required: true },
        { id: 'req-width', kind: 'min_clear_width_cm', value: 85, required: true },
      ],
      visit: {
        startsAt: \`\${visitDate}T10:30:00.000Z\`,
        endsAt: \`\${visitDate}T12:00:00.000Z\`,
        timeZone: 'UTC',
      },
    };
    const assessments = evaluate(profile, snapshot, \`\${visitDate}T10:00:00.000Z\`);
    pushEvent({
      source: 'adapter',
      type: 'local_assessment',
      venueId: snapshot.venueId,
      revision: snapshot.revision,
      statuses: assessments.map((item) => ({ visitOptionId: item.visitOptionId, status: item.status })),
    });
    evidence.hidden = false;
    evidence.textContent = JSON.stringify({ snapshotRevision: snapshot.revision, assessments }, null, 2);
  } catch (error) {
    pushEvent({
      source: 'adapter',
      type: 'explorer_error',
      message: error instanceof Error ? error.message : String(error),
    });
  } finally {
    client?.dispose();
  }
});

window.__accessrelayCoordinator = { engine, actions, origin: location.origin, events };
`;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
