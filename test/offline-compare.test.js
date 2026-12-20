import {compareFiles} from '../bin/compare.js';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, copyFileSync, writeFileSync, rmSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'sarembok-compare-'));
test.after(() => rmSync(dir,{recursive:true,force:true}));
for (const name of ['sarembok-cli.js','compare.js','contract-diff.js'])
    copyFileSync(new URL('../bin/'+name,import.meta.url),join(dir,name));
writeFileSync(join(dir,'package.json'),'{"type":"module"}');
writeFileSync(join(dir,'deny.cjs'),`
function deny(){process.exit(91)}
globalThis.fetch=deny
for (const name of ['node:http','node:https','node:net','node:tls','node:dns','node:child_process']) {
    const lib=require(name)
    for (const key of ['connect','request','get','createConnection','lookup','resolve','spawn','exec','execFile'])
        if (typeof lib[key]==='function') lib[key]=deny
}
require('node:module').syncBuiltinESMExports()
`);
function spec(type='integer'){
    return {openapi:'3.1.0',info:{title:'Orders',version:'1'},paths:{
        '/orders':{get:{responses:{200:{description:'ok',content:{'application/json':{
            schema:{type:'object',properties:{id:{type}}}
        }}}}}}
    }};
}
function run(after,code,args=['old.json','new.json','--json'],before=spec()){
    for(const [name,data] of [['old',before],['new',after]])
        writeFileSync(join(dir,name+'.json'),typeof data==='string'?data:JSON.stringify(data));
    const files=readdirSync(dir);
    const r=spawnSync(process.execPath,['--require','./deny.cjs','sarembok-cli.js','compare',...args],
        {cwd:dir,encoding:'utf8',timeout:5000,env:{...process.env,SAREMBOK_HOST:'https://invalid.invalid'}});
    assert.equal(r.status,code,r.stderr+r.stdout);
    assert.deepEqual(readdirSync(dir),files);
    return JSON.parse(r.stdout);
}
test('runs without runtime modules, processes or HTTP',()=>assert.deepEqual(run(spec(),0).breaking,[]));
test('retyping is breaking',()=>assert.match(run(spec('string'),1).breaking[0],/id:integer/));
test('additional operation is advisory',()=>{
    const s=spec();s.paths['/other']=s.paths['/orders'];
    assert.deepEqual(run(s,0).additive,['new endpoint: GET /other']);
    assert.deepEqual(run(spec(),1,undefined,s).breaking,['removed endpoint: GET /other']);
});
test('constraint changes require review',()=>{
    const s=spec();s.paths['/orders'].get.parameters=[{in:'query',name:'q',required:true,schema:{type:'string'}}];
    assert.ok(run(s,1).breaking.length);
});
test('references resolve locally',()=>{
    const s=spec();const media=s.paths['/orders'].get.responses[200].content['application/json'];
    s.components={schemas:{Order:media.schema}};media.schema={$ref:'#/components/schemas/Order'};
    run(s,0);
    for (const ref of ['#/missing','https://invalid.invalid/spec']) {media.schema.$ref=ref;run(s,2);}
});
test('invalid inputs never count as clean',()=>{
    for(const bad of ['{','{}',{openapi:'3.0.2',paths:{}},null,{openapi:'3.1.0',paths:{'/x':{get:{}}}}])
        assert.ok(run(bad,2).error);
    run(spec(),2,['old.json','missing','--json']);
    run(spec(),2,['old.json','https://invalid.invalid','--json']);
    run(spec(),2,['old.json','new.json','--no-fail','--json']);
});
test('stable output for different operation order',()=>{
    const s=spec();s.paths['/z']=s.paths['/a']=s.paths['/orders'];
    const first=run(s,0);s.paths=Object.fromEntries(Object.entries(s.paths).reverse());
    assert.deepEqual(first,run(s,0));
});

test('unsupported schemas and misspelled methods fail closed',()=>{
    const s=spec();
    s.paths['/orders'].get.responses[200].content['application/json'].schema={oneOf:[{type:'string'}]};
    run(s,2);
    const bad=spec();bad.paths['/orders'].poot={};run(bad,2);
});
test('cosmetic metadata changes do not trigger drift',()=>{
    const s=spec();s.info.version='2';s.paths['/orders'].get.responses[200].description='new wording';
    const result=run(s,0);assert.deepEqual([result.breaking,result.additive],[[],[]]);
});

function request(schema, required=false) {
    const s=spec();
    const op=s.paths['/orders'].get;
    s.paths['/orders']={post:{...op,requestBody:{required,content:{'application/json':{schema}}}}};
    return s;
}
const input={type:'object',properties:{id:{type:'integer'}}};
const mandatory={...input,required:['id']};
const compareInput=(before,after,code)=>run(after,code,['old.json','new.json','--json'],before);

test('mandatory body gates and relaxation passes',()=>{
    const r=compareInput(request(input),request(input,true),1);
    assert.equal(r.fingerprintVersion,3);
    assert.match(r.breaking[0],/required:body$/);
    compareInput(request(input,true),request(input),0);
});
test('mandatory input fields and local body references',()=>{
    const s=request(mandatory);
    const op=s.paths['/orders'].post;
    s.components={requestBodies:{Order:op.requestBody}};
    op.requestBody={$ref:'#/components/requestBodies/Order'};
    assert.match(compareInput(request(input),s,1).breaking[0],/application\/json.*id/);
    compareInput(s,request(input),0);
});
test('arrays, readonly and invalid requirements',()=>{
    const items=x=>request({type:'array',items:x});
    assert.match(compareInput(items(input),items(mandatory),1).breaking[0],/null,"id"/);
    compareInput(request(input),request({...mandatory,properties:{id:{readOnly:true}}}),0);
    compareInput(request(input),request({...input,required:'id'}),2);
    compareInput(request(input),request(input,'yes'),2);
});

test('review proposes a migration without editing inputs',()=>{
    const old=JSON.stringify(request(input)), next=JSON.stringify(request(mandatory));
    writeFileSync(join(dir,'old.json'),old);
    writeFileSync(join(dir,'new.json'),next);
    const tool=new URL('../Tools/contract-review.js',import.meta.url);
    const result=spawnSync(process.execPath,[fileURLToPath(tool),'old.json','new.json'],{cwd:dir,encoding:'utf8'});
    assert.equal(result.status,1,result.stderr);
    const review=JSON.parse(result.stdout);
    assert.equal(review.applied,false);
    assert.equal(review.approvalRequired,true);
    assert.match(review.proposals[0].proposal,/required field/);
    assert.equal(readFileSync(join(dir,'old.json'),'utf8'),old);
    assert.equal(readFileSync(join(dir,'new.json'),'utf8'),next);
});

function documentFor(schema, response = false, method = 'post', openapi = '3.1.0') {
    const body = {content:{'application/json':{schema}}};
    const operation = {responses:{200:{description:'OK'}}};
    if (response) Object.assign(operation.responses[200], body);
    else operation.requestBody = body;
    return {openapi, info:{title:'Matrix',version:'1'}, paths:{'/test':{[method]:operation}}};
}

function breaks(a,b) {
    const files = [a,b].map((value,i) => {
        const file = join(dir,'matrix-' + i + '.json');
        writeFileSync(file, JSON.stringify(value));
        return file;
    });
    return compareFiles(...files).breaking.length > 0;
}

test('576 directional constraint checks across versions, operations and message roles', () => {
    let count = 0;
    for (const version of ['3.0.3','3.1.0']) {
        const legacy = version === '3.0.3';
        const cases = [
            ['string','enum',['a'],['a','b']],
            ['array','uniqueItems',true,false],
            ['string','minLength',4,1], ['string','maxLength',1,4],
            ['object','minProperties',4,1], ['object','maxProperties',1,4],
            ['array','minItems',4,1], ['array','maxItems',1,4],
            ['number','minimum',4,1], ['number','maximum',1,4],
            ['number','exclusiveMinimum',legacy ? true : 4,legacy ? false : 1],
            ['number','exclusiveMaximum',legacy ? true : 1,legacy ? false : 4]
        ];
        for (const [type,key,tight,loose] of cases) {
            const base = {type};
            if (type === 'array') base.items = {type:'string'};
            if (legacy && key.startsWith('exclusive')) base[key.slice(9).toLowerCase()] = 0;
            for (const method of ['post','put','patch']) for (const response of [true,false]) {
                const doc = value => documentFor({...base,[key]:value},response,method,version);
                for (const other of [undefined,loose]) {
                    const label = [version,method,response,key,other].join(' ');
                    assert.equal(breaks(doc(other),doc(tight)), !response, label);
                    assert.equal(breaks(doc(tight),doc(other)), response, label);
                    count += 2;
                }
            }
        }
    }
    assert.equal(count,576);
});

test('security inheritance, alternatives, extra scopes and anonymous access', () => {
    const policy = (security,override) => {
        const doc = documentFor({type:'string'});
        doc.security = security;
        if (override) doc.paths['/test'].post.security = override;
        return doc;
    };
    const key = {key:[]}, read = {oauth:['read']};
    assert.ok(breaks(policy([]),policy([key])));
    assert.ok(breaks(policy([key,read]),policy([key])));
    assert.ok(breaks(policy([read]),policy([{oauth:['read','write']}])));
    assert.ok(breaks(policy([read]),policy([{...read,...key}])));
    assert.equal(breaks(policy([]),policy([key],[])),false);
    assert.equal(breaks(policy([]),policy([key,{}])),false);
    assert.equal(breaks(policy([key]),policy([read,key])),false);
});

test('branch ordering is stable and changed compositions block analysis', () => {
    for (const key of ['oneOf','anyOf','allOf']) {
        const doc = branches => documentFor({[key]:branches},true);
        const a = {type:'string'}, b = {type:'integer'};
        assert.equal(breaks(doc([a,b]),doc([b,a])),false);
        assert.throws(() => breaks(doc([a,b]),doc([a])),/composition/i);
    }
});

test('local references and parameter constraints are checked', () => {
    const doc = documentFor({$ref:'#/components/schemas/Input'});
    doc.components = {schemas:{Input:{type:'string',maxLength:10}}};
    const next = structuredClone(doc);
    next.components.schemas.Input.maxLength = 5;
    assert.ok(breaks(doc,next));
    const query = structuredClone(doc);
    query.paths['/test'].parameters = [{in:'query',name:'size',schema:{type:'integer'}}];
    const limited = structuredClone(query);
    limited.paths['/test'].parameters[0].schema.minimum = 1;
    assert.ok(breaks(query,limited));
});
