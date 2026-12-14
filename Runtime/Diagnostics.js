import Database from 'better-sqlite3';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
const pkg = createRequire(import.meta.url)('../package.json');

// A runtime explicitly opts into publishing local snapshots. Never start a
// new mesh to answer a status request. No credentials or payloads are stored.
export function attachDiagnostics(kernel, file) {
  const db = new Database(file);
  db.exec('CREATE TABLE IF NOT EXISTS local_observation (id INTEGER PRIMARY KEY, node TEXT, payload TEXT)');
  db.prepare('INSERT OR IGNORE INTO local_observation VALUES (1, ?, NULL)').run(randomUUID());
  const node = db.prepare('SELECT node FROM local_observation WHERE id=1').get().node;
  function write(running = true) {
    const mesh = kernel.mesh.getClusterStatus();
    const payload = { observedAt: Date.now(), running, installation: node,
      cluster: { nodeId: mesh.nodeId, mode: mesh.mode, role: mesh.role, term: mesh.currentTerm,
        commitIndex: mesh.commitIndex, peerCount: mesh.peers.length },
      services: kernel.schemaRegistry.listServices() };
    db.prepare('UPDATE local_observation SET payload=? WHERE id=1').run(JSON.stringify(payload));
  }
  write();
  const refresh = () => {
    try { write(); } catch { console.warn('Local diagnostic snapshot unavailable'); }
  };
  const timer = setInterval(refresh, 15000);
  timer.unref();
  kernel.schemaRegistry.on('schemaRegistered', refresh);
  return () => {
    clearInterval(timer);
    kernel.schemaRegistry.off('schemaRegistered', refresh);
    try { write(false); } catch { console.warn('Final diagnostic snapshot unavailable'); }
    finally { db.close(); }
  };
}

export function observation(file = process.env.SAREMBOK_DIAGNOSTICS_DB) {
  if (!file) return { state: 'not configured' };
  let db;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const data = JSON.parse(db.prepare('SELECT payload FROM local_observation WHERE id=1').get().payload);
    const age = Date.now() - data.observedAt;
    if (!Array.isArray(data.services) || !data.cluster || !Number.isFinite(age)) throw Error();
    return { ...data, state: !data.running ? 'stopped' : age < 0 || age > 45000 ? 'stale' : 'recent' };
  } catch { return { state: 'unavailable' }; }
  finally { db?.close(); }
}

export async function session(host, request = fetch) {
  const start = performance.now();
  const result = { target: 'session broker', methodsExecuted: 0 };
  try {
    const url = new URL('/session', host);
    result.origin = url.origin;
    const response = await request(url, { signal: AbortSignal.timeout(8000), redirect: 'error' });
    result.http = response.status;
    if (!response.ok) throw Error();
    const { scope } = await response.json();
    if (!Array.isArray(scope) || !scope.length || !scope.every(s => typeof s === 'string' && s.trim())) throw Error();
    result.advertisedMethods = new Set(scope).size;
    result.ok = true;
  } catch { result.ok = false; }
  return { ...result, ms: Math.round(performance.now() - start) };
}

export async function doctor(flags) {
  const report = { schemaVersion: 1, version: pkg.version, node: process.version,
    timestamp: new Date().toISOString(), local: observation() };
  if (flags.includes('--production')) report.production = await session('https://sarembok.com');
  if (flags.includes('--providers')) {
    const key = process.env.GEMINI_API_KEY;
    report.providers = [];
    for (const model of new Set([process.env.SAREMBOK_PRIMARY_MODEL || 'gemini-3.1-flash-lite',
      process.env.SAREMBOK_SECONDARY_MODEL || 'gemini-3.5-flash-lite'])) {
      const row = { model, check: 'model metadata only', state: 'missing key' };
      report.providers.push(row);
      if (!key) continue;
      const start = performance.now();
      try {
        if (!/^[a-z0-9.-]+$/i.test(model)) throw Error();
        const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model,
          { headers: { 'x-goog-api-key': key }, redirect: 'error', signal: AbortSignal.timeout(6000) });
        row.http = response.status;
        row.state = response.ok && (await response.json()).supportedGenerationMethods?.includes('generateContent')
          ? 'listed' : 'unavailable';
      } catch { row.state = 'unavailable'; }
      row.ms = Math.round(performance.now() - start);
    }
  }
  if (flags.includes('--json')) console.log(JSON.stringify(report));
  else console.dir(report, { depth: null });
  if (report.production?.ok === false || report.providers?.some(p => p.state !== 'listed') ||
      ['stale','stopped','unavailable'].includes(report.local.state)) process.exitCode = 1;
}
