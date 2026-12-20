import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=mkdtempSync(join(tmpdir(),'monitor-test-'));
test.after(()=>rmSync(root,{recursive:true,force:true}));
const tool=fileURLToPath(new URL('../Tools/contract-monitor.js',import.meta.url));
const spec=required=>JSON.stringify({openapi:'3.1.0',paths:{'/a~b':{post:{responses:{200:{description:'OK'}},
    requestBody:{required,content:{'application/json':{schema:{type:'object',required:required?['id']:[]}}}}}}}});
writeFileSync(join(root,'old'),spec(false));
writeFileSync(join(root,'new'),spec(true));
function run(source,status,...args){
    const r=spawnSync(process.execPath,[tool,'old',source,'out',...args],{cwd:root,encoding:'utf8'});
    assert.equal(r.status,status,r.stderr);
    return JSON.parse(readFileSync(join(root,'out',JSON.parse(r.stdout).id+'.json')));
}
test('guarded proposal does not edit either input',()=>{
    const r=run('new',1);
    assert.deepEqual(r.proposedPatch.map(x=>x.op),['test','replace','test','remove']);
    assert.equal(r.proposedPatch[2].path,'/paths/~1a~0b/post/requestBody/content/application~1json/schema/required');
    assert.equal(readFileSync(join(root,'new'),'utf8'),spec(true));
    assert.equal(r.applied,false);
});
test('unique evidence and failed retrieval',()=>{
    assert.notEqual(run('old',0).id,run('old',0).id);
    assert.equal(run('http://invalid.invalid/',2).status,'unverified');
    assert.equal(run('old',2,'missing.js','tsconfig.json').status,'unverified');
});
test('consumer diagnostics gate and redact paths',()=>{
    writeFileSync(join(root,'fixture.cjs'),"console.log('secret.ts error TS2322: mismatch');process.exit(1)");
    const r=run('old',1,'fixture.cjs','tsconfig.json');
    assert.equal(r.consumer.passed,false);
    assert.doesNotMatch(JSON.stringify(r),/secret.ts/);
});
