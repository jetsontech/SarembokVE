// ============================================================================
// Copyright (c) 2026 Timothy Hall Jr. / Jetsontech. All rights reserved.
//
// This source code is licensed under the Business Source License 1.1 (BSL).
// Commercial use, deployment in production environments, or redistribution 
// for profit is strictly prohibited without a valid commercial license.
//
// For commercial inquiries, licensing, or partnerships, contact the Licensor.
// ============================================================================

'use strict';

/**
 * Contract drift engine.
 *
 * fingerprint(openApiSpec) -> { "GET /users": ["200.id:integer", "status:200", ...] }
 * diff(baseline, current)  -> { breaking: [...], additive: [...] }
 *
 * Breaking:  an endpoint or response field that existed in the baseline is gone
 *            or changed type (a retyped field appears as its old form missing).
 * Additive:  new endpoints / new response fields. Never fails a gate.
 */

import {createHash} from 'node:crypto';
const METHODS = /^(get|post|put|patch|delete|head|options)$/i;

function resolveLocal(spec, node) {
    const seen = new Set();
    while (node?.$ref) {
        const ref = node.$ref;
        if (!ref.startsWith('#/') || seen.has(ref)) throw Error('Unsupported reference');
        seen.add(ref);
        node = ref.slice(2).split('/').reduce((obj, part) => {
            const key = part.replaceAll('~1','/').replaceAll('~0','~');
            if (!obj || !Object.hasOwn(obj,key)) throw Error('Missing local reference');
            return obj[key];
        },spec);
    }
    return node;
}

function collect(spec, raw, prefix, set, ancestors = new Set(), budget = {left:50000}) {
    if (--budget.left < 0) throw Error('Schema exceeds traversal budget');
    const schema = resolveLocal(spec,raw);
    if (!schema || typeof schema !== 'object') return;
    if (ancestors.has(schema)) return;
    if (ancestors.size > 48 || set.size > 50000) throw Error('Schema exceeds analysis budget');
    ancestors.add(schema);
    if (prefix.startsWith('body:')) {
        for (const name of schema.required || []) set.add('required:' + prefix + '.' + JSON.stringify(name));
    }
    if (Object.hasOwn(schema,'const')) set.add(prefix + ':const=' + JSON.stringify(schema.const));
    // Compare multisets of branch fingerprints. Moving a branch is harmless.
    for (const kind of ['oneOf','allOf','anyOf']) {
        if (!schema[kind]) continue;
        const hashes = schema[kind].map(branch => {
            const values = new Set();
            const node = resolveLocal(spec,branch);
            const type = Array.isArray(node.type) ? [...node.type].sort() : node.type;
            collect(spec,node,prefix,values,ancestors,budget);
            return createHash('sha256').update(JSON.stringify([type,[...(node.required||[])].sort(),[...values].sort()])).digest('hex');
        }).sort();
        set.add(prefix + ':composition=' + kind + ':' + hashes.join(','));
    }
    if (schema.enum) set.add(prefix + ':enum=' + JSON.stringify([...schema.enum].sort()));
    if (schema.nullable) set.add(prefix + ':nullable');
    for (const [key,value] of Object.entries(schema.properties || {})) {
        const child = resolveLocal(spec,value) || {};
        const field = prefix + '.' + key;
        set.add(field + ':' + (Array.isArray(child.type) ? [...child.type].sort().join('|') : child.type || 'any'));
        collect(spec,child,field,set,ancestors,budget);
    }
    if (schema.items) {
        set.add(prefix + '[]:' + (resolveLocal(spec,schema.items)?.type || 'any'));
        collect(spec,schema.items,prefix + '[]',set,ancestors,budget);
    }
    ancestors.delete(schema);
}

function fingerprint(spec) {
    const out = {};
    const paths = (spec && spec.paths) || {};
    for (const p of Object.keys(paths)) {
        for (const method of Object.keys(paths[p] || {})) {
            if (!METHODS.test(method)) continue;
            const op = paths[p][method] || {};
            const set = new Set();
            const parameters = new Map();
            for (const raw of [...(paths[p].parameters || []), ...(op.parameters || [])]) {
                const param = resolveLocal(spec,raw);
                parameters.set(param.in + ':' + param.name, param);
            }
            for (const [key,param] of parameters) {
                const schema = resolveLocal(spec,param.schema);
                const prefix = 'param:' + key;
                set.add(prefix + ':' + (schema?.type || 'any'));
                if (param.required) set.add('required:' + prefix);
                collect(spec,schema,prefix,set);
            }
            const body = resolveLocal(spec,op.requestBody);
            if (body?.required) set.add('required:body:root');
            for (const [media,entry] of Object.entries(body?.content || {})) {
                const prefix='body:'+media;
                const schema=resolveLocal(spec,entry.schema);
                set.add(prefix+':root='+(schema?.type || 'any'));
                collect(spec,schema,prefix,set);
            }
            const security = op.security ?? spec.security ?? [];
            const alternatives = security.map(req=>JSON.stringify(Object.keys(req).sort().map(k=>[k,[...req[k]].sort()])));
            if (alternatives.length && !alternatives.includes('[]'))
                set.add('security:'+JSON.stringify([...new Set(alternatives)].sort()));
            const responses = op.responses || {};
            for (const code of Object.keys(responses)) {
                set.add(`status:${code}`);
                const response=resolveLocal(spec,responses[code]) || {};
                for (const [name,raw] of Object.entries(response.headers || {})) {
                    const header=resolveLocal(spec,raw);
                    const prefix=code+':header:'+name.toLowerCase();
                    const schema=resolveLocal(spec,header.schema);
                    set.add(prefix+':'+(schema?.type || 'any'));
                    if (header.required) set.add('header-required:'+prefix);
                    collect(spec,schema,prefix,set);
                }
                const content = response.content || {};
                for (const ct of Object.keys(content)) {
                    const schema = resolveLocal(spec,content[ct]?.schema);
                    if (schema?.type) set.add(code + ':root=' + schema.type);
                    collect(spec,schema,code,set);
                }
            }
            out[`${method.toUpperCase()} ${p}`] = Array.from(set).sort();
        }
    }
    return out;
}

function matchObservations(base,current) {
    const result = {...current};
    const missing = Object.keys(base).filter(key=>!Object.hasOwn(current,key) && key.includes('{'));
    const candidates=new Map();
    for(const key of Object.keys(current)){
        if(Object.hasOwn(base,key))continue;
        const parts=key.split('/');
        const matches=missing.filter(pattern=>{
            const tokens=pattern.split('/');
            return tokens.length===parts.length && tokens.every((t,i)=>t===parts[i] ||
                (/^\{[^{}]+\}$/.test(t) && /^(?:[0-9]+|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i.test(parts[i])));
        });
        if(matches.length!==1)continue;
        const pattern=matches[0];
        candidates.set(pattern,candidates.has(pattern)?null:key);
    }
    for(const [pattern,key] of candidates) if(key){
        result[pattern]=result[key];
        delete result[key];
    }
    return result;
}

function diff(baseline, current, {observedPaths=false}={}) {
    const breaking = [];
    const additive = [];
    const base = baseline || {};
    const cur = observedPaths ? matchObservations(base,current || {}) : current || {};

    for (const key of Object.keys(base)) {
        if (!(key in cur)) {
            breaking.push(`removed endpoint: ${key}`);
            continue;
        }
        const now = new Set(cur[key]);
        for (const f of base[key]) {
            if (!now.has(f) && !f.startsWith("required:")) breaking.push(`${key}: removed or retyped ${f}`);
        }
        const was = new Set(base[key]);
        for (const f of cur[key]) {
            if (was.has(f)) continue;
            if (f.startsWith("required:") || f.startsWith("security:") || f.includes(":composition=") || f.includes(":const=") || f.endsWith(":nullable") || f.includes(":enum=")) {
                breaking.push(key + ": review constraint " + f);
            } else additive.push(`${key}: new ${f}`);
        }
    }
    for (const key of Object.keys(cur)) {
        if (!(key in base)) additive.push(`new endpoint: ${key}`);
    }
    return { breaking, additive };
}

export { fingerprint, diff };
export default { fingerprint, diff };
