import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';

const dir=mkdtempSync(join(tmpdir(),'sarembok-bench-'));
const cli=fileURLToPath(new URL('../bin/sarembok-cli.js',import.meta.url));
try {
    const paths={};
    for(let i=0;i<1000;i++) paths['/orders/'+i]={get:{responses:{200:{description:'ok',
        content:{'application/json':{schema:{type:'object',properties:{id:{type:'integer'},name:{type:'string'}}}}}}}}};
    const spec={openapi:'3.0.3',info:{title:'fixture',version:'1'},paths};
    writeFileSync(join(dir,'old.json'),JSON.stringify(spec));
    delete paths['/orders/999'];
    writeFileSync(join(dir,'new.json'),JSON.stringify(spec));
    const ms=[];
    for(let i=0;i<20;i++){
        const start=performance.now();
        const r=spawnSync(process.execPath,[cli,'compare','old.json','new.json','--json'],{cwd:dir,encoding:'utf8',timeout:10000});
        ms.push(performance.now()-start);
        assert.equal(r.status,1,r.stderr);
        assert.deepEqual(JSON.parse(r.stdout).breaking,['removed endpoint: GET /orders/999']);
    }
    ms.sort((a,b)=>a-b);
    console.log(JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,
        runs:ms.length,operations:1000,p50Ms:+ms[9].toFixed(2),p95Ms:+ms[18].toFixed(2),maxMs:+ms[19].toFixed(2)}));
} finally { rmSync(dir,{recursive:true,force:true}); }
