import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

test('offline CLI gate distinguishes setup, drift and pass',async t=>{
    const cwd=mkdtempSync(join(tmpdir(),'contract-'));
    let calls=0;
    let result={verified:true,cached:false,openApiSpec:{paths:{'/users':{get:{responses:{200:{}}}}}}};
    const server=createServer((req,res)=>{calls++;res.end(JSON.stringify(result));});
    await new Promise(done=>server.listen(0,'127.0.0.1',done));
    t.after(()=>{server.close();rmSync(cwd,{recursive:true,force:true});});
    async function run(...args){
        try {
            await promisify(execFile)(process.execPath,[resolve('bin/sarembok.js'),...args],{
                cwd,timeout:10000,env:{...process.env,SAREMBOK_HOST:'http://127.0.0.1:'+server.address().port}
            });
            return 0;
        } catch(e){return e.code;}
    }
    const url='https://example.org';
    for(const cmd of ['spec','audit']){
        assert.equal(await run(cmd,url,'--token','dummy'),2);
        assert.equal(await run(cmd,url+'?q=test'),2);
    }
    assert.equal(await run('audit',url),2);
    assert.equal(calls,0);
    assert.equal(await run('audit',url,'--update-baseline'),0);
    assert.equal(await run('audit',url,'--baseline','test.gz','--update-baseline'),0);
    assert.equal(await run('audit',url,'--baseline','test.gz'),0);
    assert.equal(await run('audit',url),0);
    assert.equal(await run('audit',url+'/other'),2);
    result.cached=true;
    assert.equal(await run('audit',url),2);
    result.cached=false;
    result.openApiSpec.paths={'/other':{get:{responses:{200:{}}}}};
    assert.equal(await run('audit',url),1);
    const html=readFileSync(join(cwd,'public/generated/visuals/audit_report.html'),'utf8');
    assert.match(html,/Breaking findings: 1/);
    assert.doesNotMatch(html,/entropy/i);
    result.openApiSpec.paths={};
    assert.equal(await run('audit',url),2);
});
