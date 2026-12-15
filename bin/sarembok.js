#!/usr/bin/env node
// ============================================================================
// Copyright (c) 2026 Timothy Hall Jr. / Jetsontech. All rights reserved.
//
// This source code is licensed under the Business Source License 1.1 (BSL).
// Commercial use, deployment in production environments, or redistribution 
// for profit is strictly prohibited without a valid commercial license.
//
// For commercial inquiries, licensing, or partnerships, contact the Licensor.
// ============================================================================


/**
 * SarembokVE Official CLI
 * 1-Command Autonomous Systems Verification & CI/CD Contract Auditor
 * 
 * Usage:
 *   npx sarembok spec <target_url> [--out <file>] [--format <openapi|typescript>]
 *   npx sarembok audit <target_url>
 *   npx sarembok health
 *   npx sarembok worker
 */

import https from 'https';
import http from 'http';
import fs from 'fs';
import {gzipSync,gunzipSync} from 'node:zlib';
import path from 'path';
import { fingerprint, diff } from './contract-diff.js';
import { commitHtmlAuditReport } from '../Tools/AuditReportGenerator.js';

const SAREMBOK_HOST = process.env.SAREMBOK_HOST || 'https://sarembok.com';

function printBanner() {
    console.log('\x1b[36m%s\x1b[0m', '=======================================================');
    console.log('\x1b[1m\x1b[36m   SAREMBOK VE · AUTONOMOUS SYSTEMS VERIFICATION\x1b[0m');
    console.log('\x1b[36m%s\x1b[0m', '=======================================================');
}

function fetchJson(url, postData = null, extraHeaders = {}) {
    return new Promise((resolve, reject) => {
        const client = url.startsWith('https') ? https : http;
        const urlObj = new URL(url);
        const options = {
            hostname: urlObj.hostname,
            port: urlObj.port || (url.startsWith('https') ? 443 : 80),
            path: urlObj.pathname + urlObj.search,
            method: postData ? 'POST' : 'GET',
            timeout: 45000,
            headers: {
                'User-Agent': 'SarembokCLI/1.0 (Node.js)',
                ...(postData ? { 'Content-Type': 'application/json' } : {}),
                ...extraHeaders
            }
        };
        const req = client.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                if (res.statusCode >= 400) {
                    return reject(new Error(`HTTP ${res.statusCode}: ${data}`));
                }
                try {
                    resolve(JSON.parse(data));
                } catch (e) {
                    resolve(data);
                }
            });
        }).on('error', reject)
          .on('timeout', () => {
              req.destroy(new Error('Request timed out after 45000ms'));
          });
        if (postData) {
            req.write(JSON.stringify(postData));
        }
        req.end();
    });
}

function downloadFile(url, destPath) {
    return new Promise((resolve, reject) => {
        const client = url.startsWith('https') ? https : http;
        const file = fs.createWriteStream(destPath);
        client.get(url, { headers: { 'User-Agent': 'SarembokCLI/1.0 (Node.js)' } }, (res) => {
            if (res.statusCode >= 400) {
                return reject(new Error(`HTTP ${res.statusCode} on download`));
            }
            res.pipe(file);
            file.on('finish', () => {
                file.close(resolve);
            });
        }).on('error', (err) => {
            fs.unlink(destPath, () => {});
            reject(err);
        });
    });
}

async function handleSpec(args) {
    const target = args[0];
    if (!target) {
        console.error('\x1b[31mError: Target URL required. Example: npx sarembok spec https://httpbin.org\x1b[0m');
        process.exit(2);
    }

    let outFile = null;
    let format = 'openapi';
    for (let i = 1; i < args.length; i++) {
        if (['--out','-o'].includes(args[i]) && args[i+1]) outFile = args[++i];
        else if (['--format','-f'].includes(args[i]) && args[i+1]) format = args[++i];
        else throw Error('Unsupported option. Use a public URL without credentials.');
    }
    if (!['typescript','openapi'].includes(format)) throw Error('Unsupported format');
    console.log(`\x1b[33m⚡ Dispatched Playwright Chromium verification to cluster: ${target}...\x1b[0m`);
    const t0 = Date.now();

    try {
        let endpoint = `${SAREMBOK_HOST}/api/spec?target=${encodeURIComponent(target)}`;
        const result = await fetchJson(endpoint);
        const duration = Date.now() - t0;
        if (result.verified !== true) throw Error("Extraction was not verified");

        console.log(`\x1b[32m✔ Verification Complete in ${duration}ms (Cluster Latency: ${result.latencyMs || 'N/A'}ms)\x1b[0m`);
        console.log(`\x1b[36m  Automation Engine:\x1b[0m ${result.engine || 'Chromium'} (${result.automation || 'Playwright'})`);
        console.log(`\x1b[36m  Extraction:\x1b[0m ${result.verified ? 'OK' : 'FAILED'}${result.cached ? ' (served from cache; use `audit` for a fresh run)' : ''}`);

        if (outFile) {
            const exportUrl = `${SAREMBOK_HOST}/api/spec/export?target=${encodeURIComponent(target)}&format=${format}`;
            await downloadFile(exportUrl, outFile);
            console.log(`\x1b[32m✔ Exported ${format.toUpperCase()} contract to: ${outFile}\x1b[0m`);
        } else {
            console.log('\n\x1b[1mTypeScript Contract Interface:\x1b[0m\n');
            console.log(result.typeScriptContracts || '// No contracts generated');
        }
    } catch (err) {
        console.error(`\x1b[31m✖ Specification failed: ${err.message}\x1b[0m`);
        process.exit(2);
    }
}

async function handleAudit(args) {
    const target = args[0];
    if (!target) {
        console.error('\x1b[31mError: Target URL required. Example: npx sarembok audit https://example.org\x1b[0m');
        process.exit(2);
    }

    let baselinePath = path.join('.sarembok', 'baseline.json');
    let updateBaseline = false;
    let failOnDrift = true;
    let observedPaths = false;
    for (let i = 1; i < args.length; i++) {
        if (args[i] === '--baseline' && args[i+1]) {
            baselinePath = args[++i];
        } else if (args[i] === '--update-baseline') {
            updateBaseline = true;
        } else if (args[i] === '--observed-paths') {
            observedPaths=true;
        } else if (args[i] === '--no-fail') {
            failOnDrift = false;
        } else throw Error('Unsupported option. Use a public URL without credentials.');
    }

    let baseline;
    if (!updateBaseline) {
        if (!fs.existsSync(baselinePath)) throw Error('Missing baseline. Review and initialize explicitly with --update-baseline.');
        const bytes=fs.readFileSync(baselinePath);
        baseline=JSON.parse(baselinePath.endsWith('.gz') ? gunzipSync(bytes,{maxOutputLength:134217728}) : bytes);
        const contract = baseline?.contract;
        if (baseline?.fingerprintVersion !== 3 || baseline?.target !== target || !contract || typeof contract !== 'object' || Array.isArray(contract)
            || !Object.keys(contract).length || !Object.values(contract).every(v =>
                Array.isArray(v) && v.length && v.every(x => typeof x === 'string'))) {
            throw Error('Invalid, legacy or mismatched baseline. Review before using --update-baseline');
        }
    }
    console.log(`\x1b[33m[AUDIT] Extracting live contract (fresh, uncached): ${target}\x1b[0m`);
    try {
        // fresh=1 bypasses the server's 30-minute spec cache: a drift gate must never read stale data.
        let endpoint = `${SAREMBOK_HOST}/api/spec?target=${encodeURIComponent(target)}&fresh=1`;
        const result = await fetchJson(endpoint);

        if (result.verified !== true) {
            console.error(`\x1b[31m✖ EXTRACTION FAILED for ${target}. Nothing to compare.\x1b[0m`);
            process.exit(2);
        }
        if (result.cached !== false) {
            console.error('\x1b[31m✖ Server returned a cached result for a fresh request (server too old). Refusing to gate on stale data.\x1b[0m');
            process.exit(2);
        }

        const current = fingerprint(result.openApiSpec);
        const opCount = Object.keys(current).length;

        if (!opCount || Object.values(current).some(v => !v.length)) throw Error('Incomplete extraction');
        if (updateBaseline) {
            fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
            const json=JSON.stringify({fingerprintVersion:3,target,createdAt:new Date().toISOString(),contract:current});
            if(Buffer.byteLength(json)>134217728) throw Error('Baseline exceeds 128 MiB');
            fs.writeFileSync(baselinePath,baselinePath.endsWith('.gz') ? gzipSync(json) : json);
            console.log(`\x1b[32m✔ Baseline ${updateBaseline ? 'updated' : 'created'} at ${baselinePath} (${opCount} operations).\x1b[0m`);
            console.log('  Commit this file. Future runs fail on breaking changes against it.');
            process.exit(0);
        }


        const { breaking, additive } = diff(baseline.contract, current, {observedPaths});

        additive.forEach(a => console.log(`\x1b[36m  + ${a}\x1b[0m`));
        breaking.forEach(b => console.log(`\x1b[31m  - ${b}\x1b[0m`));

        try {
            commitHtmlAuditReport({
                targetUrl: target,
                breaking,
                additive
            });
        } catch {
            // Non-blocking visual report commit
        }

        if (breaking.length) {
            console.error(`\x1b[31m✖ ${breaking.length} breaking change(s) vs baseline (${opCount} operations now).\x1b[0m`);
            process.exit(failOnDrift ? 1 : 0);
        }
        console.log(`\x1b[32m✔ No breaking changes vs baseline (${opCount} operations, ${additive.length} additive).\x1b[0m`);
        process.exit(0);
    } catch (err) {
        console.error(`\x1b[31m✖ AUDIT ERROR: ${err.message}\x1b[0m`);
        process.exit(2);
    }
}

async function handleHealth() {
    const { session } = await import('../Runtime/Diagnostics.js');
    const result = await session(SAREMBOK_HOST);
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
}

function handleWorker() {
    console.log('No public worker installer is available.');
}

async function main() {
    const args = process.argv.slice(2);
    const command = args[0] || 'help';

    if (['audit','spec'].includes(command.toLowerCase())) {
        let url;
        try { url = new URL(args[1]); } catch { throw Error('Provide a public HTTP(S) URL'); }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
            throw Error('Only public HTTP(S) URLs without credentials, queries or fragments are supported.');
    }
    printBanner();

    switch (command.toLowerCase()) {
        case 'spec':
            await handleSpec(args.slice(1));
            break;
        case 'audit':
            await handleAudit(args.slice(1));
            break;
        case 'health':
            await handleHealth();
            break;
        case 'worker':
            handleWorker();
            break;
        default:
            console.log(`Commands:
  sarembok spec <url> [--out <path>] [--format openapi|typescript]
  sarembok audit <url> [--baseline <file>] [--update-baseline] [--no-fail] [--observed-paths]
                             (Diffs the live contract against a committed baseline;
                              exit 1 on breaking changes. Use --update-baseline to initialize. Errors exit 2.)
  sarembok health            (Checks session broker only)
  sarembok worker            (Shows worker availability)
            `);
            break;
    }
}

main().catch(err => {
    console.error(err);
    process.exit(2);
});
