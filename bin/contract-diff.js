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

function collect(spec, raw, prefix, set, ancestors = new Set(), directional = false) {
    const schema = resolveLocal(spec,raw);
    if (!schema || typeof schema !== 'object') return;
    if (ancestors.has(schema)) return;
    if (ancestors.size > 48 || set.size > 50000) throw Error('Schema exceeds analysis budget');
    ancestors.add(schema);
    if (!directional && schema.enum) set.add(prefix + ':enum=' + JSON.stringify([...schema.enum].sort()));
    if (schema.nullable) set.add(prefix + ':nullable');
    for (const [key,value] of Object.entries(schema.properties || {})) {
        const child = resolveLocal(spec,value) || {};
        const field = prefix + '.' + key;
        set.add(field + ':' + (Array.isArray(child.type) ? [...child.type].sort().join('|') : child.type || 'any'));
        collect(spec,child,field,set,ancestors,directional);
    }
    if (schema.items) {
        set.add(prefix + '[]:' + (resolveLocal(spec,schema.items)?.type || 'any'));
        collect(spec,schema.items,prefix + '[]',set,ancestors,directional);
    }
    ancestors.delete(schema);
}

// Only the offline comparator opts in. Persisted audit baselines keep their format.
function requestRequirements(spec, raw, set) {
    const body = resolveLocal(spec, raw);
    const record = x => x && typeof x === 'object' && !Array.isArray(x);
    if (!record(body) || !record(body.content) || !Object.keys(body.content).length ||
        ('required' in body && typeof body.required !== 'boolean')) throw Error('Invalid request body');
    if (body.required) set.add('required:body');
    const ancestors = new Set();
    let budget = 50000;
    function visit(node, path) {
        const schema = resolveLocal(spec, node);
        if (!record(schema) || --budget < 0 || ancestors.size > 48) throw Error('Unsupported request schema');
        if (ancestors.has(schema)) return;
        ancestors.add(schema);
        const required = schema.required ?? [];
        if (schema.required === null || !Array.isArray(required) || required.some(k => typeof k !== 'string') ||
            new Set(required).size !== required.length) throw Error('Invalid required fields');
        const props = schema.properties === undefined ? {} : schema.properties;
        if (!record(props)) throw Error('Invalid properties');
        for (const key of required) {
            if (--budget < 0) throw Error('Request exceeds analysis budget');
            if (Object.hasOwn(props, key) && resolveLocal(spec, props[key])?.readOnly === true) continue;
            set.add('required:body:' + JSON.stringify([...path, key]));
        }
        for (const [key, child] of Object.entries(props)) {
            if (resolveLocal(spec, child)?.readOnly !== true) visit(child, [...path, key]);
        }
        if ('items' in schema) visit(schema.items, [...path, null]);
        ancestors.delete(schema);
    }
    for (const [media, value] of Object.entries(body.content)) {
        if (!record(value)) throw Error('Invalid media type');
        if ('schema' in value) visit(value.schema, [media]);
    }
}

function fingerprint(spec, options = {}) {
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
                collect(spec,schema,prefix,set,new Set(),options.directional);
            }
            if (options.requestRequirements && 'requestBody' in op)
                requestRequirements(spec, op.requestBody, set);
            const responses = op.responses || {};
            for (const code of Object.keys(responses)) {
                set.add(`status:${code}`);
                const content = (resolveLocal(spec,responses[code]) || {}).content || {};
                for (const ct of Object.keys(content)) {
                    const schema = resolveLocal(spec,content[ct]?.schema);
                    if (schema?.type) set.add(code + ':root=' + schema.type);
                    collect(spec,schema,code,set,new Set(),options.directional);
                }
            }
            out[`${method.toUpperCase()} ${p}`] = Array.from(set).sort();
        }
    }
    return out;
}

function diff(baseline, current) {
    const breaking = [];
    const additive = [];
    const base = baseline || {};
    const cur = current || {};

    for (const key of Object.keys(base)) {
        if (!(key in cur)) {
            breaking.push(`removed endpoint: ${key}`);
            continue;
        }
        const now = new Set(cur[key]);
        for (const f of base[key]) {
            if (!now.has(f) && !f.startsWith("required:param:") && !f.startsWith("required:body")) breaking.push(`${key}: removed or retyped ${f}`);
        }
        const was = new Set(base[key]);
        for (const f of cur[key]) {
            if (was.has(f)) continue;
            if (f.startsWith("required:body") || f.startsWith("required:param:") || f.endsWith(":nullable") || f.includes(":enum=")) {
                breaking.push(key + ": review constraint " + f);
            } else additive.push(`${key}: new ${f}`);
        }
    }
    for (const key of Object.keys(cur)) {
        if (!(key in base)) additive.push(`new endpoint: ${key}`);
    }
    return { breaking, additive };
}

export { fingerprint, diff, resolveLocal };
export default { fingerprint, diff };
