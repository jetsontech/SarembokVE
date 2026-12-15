import test from 'node:test';
import assert from 'node:assert/strict';
import {fingerprint,diff} from '../bin/contract-diff.js';

const make=(op={},path='/orders/{id}')=>({paths:{[path]:{post:{responses:{200:{}},...op}}}});
const body=schema=>make({requestBody:{content:{'application/json':{schema}}}});
const response=schema=>make({responses:{200:{content:{'application/json':{schema}}}}});
const header=(name,type)=>make({responses:{200:{headers:{[name]:{schema:{type}}}}}});
const field=type=>({properties:{id:{type}}});
const run=(a,b,opt)=>diff(fingerprint(a),fingerprint(b),opt).breaking.length;
const breaks=(a,b)=>assert.ok(run(a,b)>0);
test('request constraints and optional additions',()=>{
 breaks(body(field('string')),body(field('integer')));
 breaks(body(field('string')),body({...field('string'),required:['id']}));
 breaks(make(),make({requestBody:{required:true}}));
 assert.equal(run(body({}),body(field('string'))),0);
});
for(const k of ['oneOf','allOf','anyOf']) test(k+' branches and order',()=>{
 const a=field('integer'),b=field('string');
 breaks(response({[k]:[a,b]}),response({[k]:[a]}));
 breaks(body({[k]:[a]}),body({[k]:[b]}));
 assert.equal(run(response({[k]:[a,b]}),response({[k]:[b,a]})),0);
});
test('effective security, scopes, anonymous override',()=>{
 const a={...make(),security:[{oauth:['read','write']}]};
 breaks(make(),a);
 breaks(a,make({security:[{oauth:['read']}]}));
 assert.equal(run(a,make({security:[{oauth:['write','read']}]})),0);
 assert.equal(run(make(),{...make({security:[]}),security:a.security}),0);
});
test('header keys are case insensitive',()=>{
 breaks(header('X-ID','integer'),make());
 breaks(header('X-ID','integer'),header('x-id','string'));
 assert.equal(run(header('X-ID','integer'),header('x-id','integer')),0);
});
test('explicit observed paths mode preserves strict and ambiguous cases',()=>{
 const a=make(),b=make({},'/orders/1'),o={observedPaths:true};
 breaks(a,b);
 assert.equal(run(a,b,o),0);
 assert.ok(run(a,make({},'/orders/search'),o));
 assert.ok(run(a,{paths:{...b.paths,...make({},'/orders/2').paths}},o));
 assert.ok(run(make({responses:{201:{}}}),b,o));
});
