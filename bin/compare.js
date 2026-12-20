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
import { diff, fingerprint, resolveLocal } from './contract-diff.js';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = message => { throw new Error(message); };

// Constraints use a separate index so saved audit fingerprints stay compatible.
function canonical(x) {
    if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']';
    if (!record(x)) return JSON.stringify(x);
    return '{' + Object.keys(x).sort().map(k => JSON.stringify(k) + ':' + canonical(x[k])).join(',') + '}';
}

function securityOptions(raw) {
    if (!Array.isArray(raw)) invalid('Invalid security requirements');
    return (raw.length ? raw : [{}]).map(option => {
        if (!record(option)) invalid('Invalid security option');
        const tokens = new Set();
        for (const [scheme, scopes] of Object.entries(option)) {
            if (!Array.isArray(scopes) || scopes.some(s => typeof s !== 'string'))
                invalid('Invalid security scopes');
            tokens.add(JSON.stringify([scheme]));
            for (const scope of scopes) tokens.add(JSON.stringify([scheme, scope]));
        }
        return tokens;
    });
}

function bounds(s, legacy) {
    const out = {};
    for (const suffix of ['Length', 'Items', 'Properties']) {
        for (const k of ['min' + suffix, 'max' + suffix]) {
            if (k in s && (!Number.isSafeInteger(s[k]) || s[k] < 0)) invalid('Invalid ' + k);
            out[k] = s[k] ?? (k.startsWith('min') ? 0 : Infinity);
        }
    }
    for (const [key, flag, sign] of [['minimum','exclusiveMinimum',1],['maximum','exclusiveMaximum',-1]]) {
        if (key in s && !Number.isFinite(s[key])) invalid('Invalid ' + key);
        const value = key in s ? sign * s[key] : -Infinity;
        let strict = -Infinity;
        if (flag in s) {
            if (legacy) {
                if (typeof s[flag] !== 'boolean' || (s[flag] && !(key in s))) invalid('Invalid ' + flag);
                if (s[flag]) strict = value;
            } else {
                if (!Number.isFinite(s[flag])) invalid('Invalid ' + flag);
                strict = sign * s[flag];
            }
        }
        out[key] = Math.max(value, strict);
        out[flag] = strict !== -Infinity && strict >= value;
    }
    if ('enum' in s) {
        if (!Array.isArray(s.enum) || !s.enum.length) invalid('Invalid enum');
        out.values = new Set(s.enum.map(canonical));
    }
    if ('uniqueItems' in s && typeof s.uniqueItems !== 'boolean') invalid('Invalid uniqueItems');
    out.uniqueItems = s.uniqueItems === true;
    return out;
}

// True if switching from a to b excludes any previously allowed values
// under a supported keyword. Reverse the comparison for response guarantees.
function restricts(a, b) {
    const changes = [];
    if (b.values && (!a.values || [...a.values].some(x => !b.values.has(x)))) changes.push('enum');
    for (const k of ['minimum','maximum']) {
        const flag = k === 'minimum' ? 'exclusiveMinimum' : 'exclusiveMaximum';
        if (b[k] > a[k] || (b[k] === a[k] && b[flag] && !a[flag])) changes.push(k);
    }
    for (const suffix of ['Length','Items','Properties']) {
        if (b['min'+suffix] > a['min'+suffix]) changes.push('min'+suffix);
        if (b['max'+suffix] < a['max'+suffix]) changes.push('max'+suffix);
    }
    if (b.uniqueItems && !a.uniqueItems) changes.push('uniqueItems');
    return changes;
}

function policyIndex(spec) {
    const index = new Map();
    const legacy = spec.openapi.startsWith('3.0.');
    const inherited = securityOptions('security' in spec ? spec.security : []);
    let remaining = 200000;
    for (const [path, item] of Object.entries(spec.paths)) {
        for (const [method, op] of Object.entries(item)) {
            if (!/^(get|post|put|patch|delete|head|options)$/.test(method)) continue;
            const fields = new Map();
            const security = 'security' in op ? securityOptions(op.security) : inherited;
            index.set(method.toUpperCase() + ' ' + path, {fields, security});
            const ancestors = new Set();
            function visit(raw, location, response, inBranch = false) {
                const s = resolveLocal(spec, raw);
                if (!record(s) || --remaining < 0 || ancestors.size > 48) invalid('Unsupported schema or analysis limit');
                if (ancestors.has(s) || (!response && s.readOnly === true)) return;
                ancestors.add(s);
                const groups = inBranch ? {schema:canonical(s)} : {};
                for (const k of ['oneOf','anyOf','allOf']) {
                    if (!(k in s)) continue;
                    if (!Array.isArray(s[k]) || !s[k].length) invalid('Invalid ' + k);
                    const branches = s[k].map(branch => {
                        const value = resolveLocal(spec,branch);
                        if (!record(value)) invalid('Invalid composition branch');
                        return {raw:branch, text:canonical(value)};
                    }).sort((a,b) => a.text < b.text ? -1 : a.text > b.text ? 1 : 0);
                    groups[k] = branches.map(b => b.text);
                    for (const [i, branch] of branches.entries()) {
                        // Branch contents are compared conservatively. Traverse references
                        // separately to detect changes behind identical nested pointers.
                        visit(branch.raw, [...location, k, i], response, true);
                    }
                }
                fields.set(JSON.stringify(location), {response, limits:bounds(s,legacy), groups:canonical(groups)});
                for (const [name, child] of Object.entries(s.properties || {}))
                    visit(child,[...location,'property',name],response,inBranch);
                if ('items' in s) visit(s.items,[...location,'items'],response,inBranch);
                ancestors.delete(s);
            }
            const params = new Map();
            for (const raw of [...(item.parameters || []), ...(op.parameters || [])]) {
                const p = resolveLocal(spec,raw);
                params.set(JSON.stringify([p.in,p.name]),p);
            }
            for (const p of params.values()) if ('schema' in p) visit(p.schema,['parameter',p.in,p.name],false);
            function media(node, location, response) {
                for (const [type, value] of Object.entries(resolveLocal(spec,node).content || {}))
                    if ('schema' in value) visit(value.schema,[...location,type],response);
            }
            if ('requestBody' in op) media(op.requestBody,['request'],false);
            for (const [code, node] of Object.entries(op.responses)) media(node,['response',code],true);
        }
    }
    return index;
}

function comparePolicies(before, after, breaking) {
    for (const [key, old] of before) {
        const next = after.get(key);
        if (!next) continue;
        if (old.security.some(option => !next.security.some(choice => [...choice].every(t => option.has(t)))))
            breaking.push(key + ': review constraint security');
        for (const [location, field] of old.fields) {
            const other = next.fields.get(location);
            if (!other) continue;
            if (field.groups !== other.groups) invalid('Changed composition requires review at ' + key + ' ' + location);
            const changes = field.response ? restricts(other.limits, field.limits) : restricts(field.limits, other.limits);
            for (const change of changes) breaking.push(key + ': review constraint ' + change + ' ' + location);
        }
    }
}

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
            if (child && typeof child === 'object') stack.push(child);
        }
    }
    try { return {operations:fingerprint(spec, {requestRequirements:true, directional:true}), policies:policyIndex(spec)}; }
    catch { invalid('Could not fingerprint ' + side + ' (check references and schema limits)'); }
}

export function compareFiles(before, after) {
    const base = readSpec(before, 'baseline');
    const current = readSpec(after, 'candidate');
    const {breaking, additive} = diff(base.operations, current.operations);
    comparePolicies(base.policies,current.policies,breaking);
    return { fingerprintVersion: 3, baselineOperations: Object.keys(base.operations).length,
        candidateOperations: Object.keys(current.operations).length,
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
