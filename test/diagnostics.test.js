import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { FabricKernel } from '../fabric/src/index.js';
import { SemanticCache } from '../Runtime/SemanticCache.js';
import { observation, session } from '../Runtime/Diagnostics.js';

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sarembok-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'test.db');
}

test('per-read accounting survives replacements and excludes expired misses', () => {
  const cache = new SemanticCache({dbPath: ':memory:'});
  cache.set('q', 'first', 500);
  assert.equal(cache.getStats().total_cache_hits, 0);
  cache.get('q');
  cache.set('q', 'next', 120);
  cache.get('q');
  assert.equal(cache.getStats().total_tokens_saved, 620);
  assert.equal(cache.getStats(1).estimated_savings_usd, '$0.6200');
  cache.set('expired', 'old', 100);
  cache.db.prepare('UPDATE semantic_cache SET expires_at=0 WHERE cache_key=?').run(cache.computeSignature('expired'));
  assert.equal(cache.get('expired'), null);
  assert.equal(cache.getStats().total_cache_hits, 2);
  cache.close();
});

test('legacy payload survives upgrade without invented savings', t => {
  const dbPath = temp(t);
  let c = new SemanticCache({dbPath});
  c.set('q', 'answer', 350);
  c.db.exec('ALTER TABLE semantic_cache DROP COLUMN saved_on_reads; UPDATE semantic_cache SET hit_count=40');
  c.close();
  c = new SemanticCache({dbPath});
  assert.equal(c.get('q').data, 'answer');
  assert.equal(c.getStats().total_tokens_saved, 0);
  c.close();
  c = new SemanticCache({dbPath});
  assert.equal(c.getStats().total_cache_hits, 1);
  c.close();
});

test('runtime reports registered services, stale observations and shutdown across processes', t => {
  const diagnosticsPath = temp(t);
  assert.equal(observation(diagnosticsPath).state, 'unavailable');
  const kernel = new FabricKernel({diagnosticsPath, dbPath: ':memory:'});
  const initial = observation(diagnosticsPath);
  try {
    kernel.schemaRegistry.registerSchema('catalog', {paths:{}});
    const report = JSON.parse(execFileSync(process.execPath, ['bin/sarembok-cli.js','doctor','--json'],
      {env:{...process.env,SAREMBOK_DIAGNOSTICS_DB:diagnosticsPath}}));
    assert.equal(report.local.services[0].serviceName,'catalog');
    assert.equal(report.local.cluster.nodeId,kernel.mesh.nodeId);
    assert.equal(report.production,undefined);
    const db = new Database(diagnosticsPath);
    db.prepare('UPDATE local_observation SET payload=?').run(JSON.stringify({...initial,observedAt:1}));
    db.close();
    assert.equal(observation(diagnosticsPath).state,'stale');
  } finally { kernel.close(); }
  assert.equal(observation(diagnosticsPath).state,'stopped');
  const again = new FabricKernel({diagnosticsPath, dbPath: ':memory:'});
  assert.equal(observation(diagnosticsPath).installation,initial.installation);
  again.close();
});

test('session rejects challenges, invalid scopes and errors without disclosing bodies', async () => {
  for (const reply of [new Response('challenge'), Response.json({scope:'invalid'}), new Response('private',{status:503})]) {
    const result = await session('https://example.org',async()=>reply);
    assert.equal(result.ok,false);
    assert.doesNotMatch(JSON.stringify(result),/private|challenge/);
  }
  const result = await session('https://example.org',async()=>Response.json({scope:['one','one','two'],token:'private'}));
  assert.equal(result.advertisedMethods,2);
  assert.equal(result.methodsExecuted,0);
  assert.doesNotMatch(JSON.stringify(result),/private/);
});
