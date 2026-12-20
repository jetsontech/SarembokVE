// ============================================================================
// Copyright (c) 2026 Timothy Hall Jr. / Jetsontech. All rights reserved.
//
// This source code is licensed under the Business Source License 1.1 (BSL).
// Commercial use, deployment in production environments, or redistribution 
// for profit is strictly prohibited without a valid commercial license.
//
// For commercial inquiries, licensing, or partnerships, contact the Licensor.
// ============================================================================

import { readFileSync, statSync } from 'node:fs';
import { diff, fingerprint } from './contract-diff.js';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = message => { throw new Error(message); };

function readSpec(file, side) {
    if (/^[a-z]+:\/\//i.test(file) || /^[\\/]{2}/.test(file)) invalid('Expected local files');
    let spec;
    try {
        const stat = statSync(file);
        if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error();
        spec = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    } catch {
        invalid('Cannot read ' + side + ' as a local JSON file up to 8 MiB');
    }
    if (!record(spec) || typeof spec.openapi !== 'string' || !/^3\.[01]\.\d+$/.test(spec.openapi) || !record(spec.paths))
        invalid('Expected OpenAPI 3.0 or 3.1 JSON with paths in ' + side);
    let operations = 0;
    for (const [path, item] of Object.entries(spec.paths)) {
        if (!path.startsWith('/') || !record(item) || '$ref' in item || 'trace' in item)
            invalid('Invalid or unsupported path item in ' + side);
        for (const [method, op] of Object.entries(item)) {
            if (!/^(get|post|put|patch|delete|head|options)$/.test(method)) {
                if (!['summary', 'description', 'servers', 'parameters'].includes(method) && !method.startsWith('x-'))
                    invalid('Unsupported path key in ' + side);
                continue;
            }
            if (!record(op) || !record(op.responses) || !Object.keys(op.responses).length ||
                Object.entries(op.responses).some(([code, response]) =>
                    !/^(default|[1-5](?:[0-9]{2}|XX))$/.test(code) || !record(response) ||
                    ('content' in response && !record(response.content))))
                invalid('Invalid operation responses in ' + side);
            operations++;
        }
    }
    if (!operations) invalid('No supported operations in ' + side);
    const stack = [spec];
    while (stack.length) {
        const value = stack.pop();
        for (const [key, child] of Object.entries(value)) {
            if (key === '$ref' && (typeof child !== 'string' || !child.startsWith('#/')))
                invalid('Only local references are supported');
            if (['allOf','anyOf','oneOf'].includes(key) && Array.isArray(child))
                invalid('Composed schemas are unsupported');
            if (child && typeof child === 'object') stack.push(child);
        }
    }
    try { return fingerprint(spec, {requestRequirements:true}); }
    catch { invalid('Could not fingerprint ' + side + ' (check references and schema limits)'); }
}

export function compareFiles(before, after) {
    const base = readSpec(before, 'baseline');
    const current = readSpec(after, 'candidate');
    const {breaking, additive} = diff(base, current);
    return { fingerprintVersion: 3, baselineOperations: Object.keys(base).length,
        candidateOperations: Object.keys(current).length,
        breaking: breaking.sort(), additive: additive.sort() };
}

export function runCompare(args) {
    const json = args.includes('--json');
    try {
        const files = args.filter(arg => arg !== '--json');
        if (files.length !== 2 || args.length !== (json ? 3 : 2) || files.some(x => x.startsWith('-')))
            invalid('Usage: sarembok compare <before.json> <after.json> [--json]');
        const report = compareFiles(...files);
        if (json) console.log(JSON.stringify(report));
        else {
            console.log(report.breaking.length + ' breaking, ' + report.additive.length + ' additive');
            for (const line of [...report.breaking, ...report.additive])
                console.log('  ' + JSON.stringify(line));
        }
        return report.breaking.length ? 1 : 0;
    } catch (err) {
        if (json) console.log(JSON.stringify({error: err.message}));
        else console.error(err.message);
        return 2;
    }
}
