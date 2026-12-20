/** Trusted operator CLI. Never evaluate a candidate project or run its scripts. */
import {spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync,statSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {compareFiles} from '../bin/compare.js';

const limit=8*1024*1024;
const digest=x=>createHash('sha256').update(x).digest('hex');
function local(path){
    if (!statSync(path).isFile() || statSync(path).size>limit) throw Error('Invalid input size');
    return readFileSync(path);
}
async function observe(source){
    if (!source.includes('://')) return local(source);
    const url=new URL(source);
    if (url.protocol!=='https:' || url.username || url.password) throw Error('Trusted HTTPS source required');
    const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(15000),cache:'no-store'});
    if (!response.ok || Number(response.headers.get('content-length'))>limit)
        throw Error('Observation unavailable');
    const chunks=[];
    let bytes=0;
    for await (const part of response.body){
        bytes+=part.length;
        if (bytes>limit) throw Error('Observation too large');
        chunks.push(part);
    }
    return Buffer.concat(chunks);
}
const esc=k=>k.replaceAll('~','~0').replaceAll('/','~1');
export function propose(before,after){
    const patch=[];
    for(const [path,ops] of Object.entries(before.paths)){
        for(const [method,op] of Object.entries(ops)){
            if (!/^(post|put|patch|get|head|options|delete)$/.test(method)) continue;
            const a=op.requestBody,b=after.paths[path]?.[method]?.requestBody;
            if (!b || a?.$ref || b.$ref) continue;
            const root='/paths/'+esc(path)+'/'+method+'/requestBody';
            const replace=(path,value,next)=>patch.push({op:'test',path,value},{op:'replace',path,value:next});
            if (b.required && !a?.required) replace(root+'/required',true,false);
            for(const [media,m] of Object.entries(b.content||{})){
                const old=a?.content?.[media]?.schema, current=m.schema;
                if (!old || old.$ref || !current || current.$ref || !Array.isArray(current.required)) continue;
                const keep=current.required.filter(k=>old.required?.includes(k) || current.properties?.[k]?.readOnly);
                if(keep.length===current.required.length) continue;
                const key=root+'/content/'+esc(media)+'/schema/required';
                if(keep.length) replace(key,current.required,keep);
                else patch.push({op:'test',path:key,value:current.required},{op:'remove',path:key});
            }
        }
    }
    return patch;
}
export function checkConsumer(compiler,project){
    const r=spawnSync(process.execPath,[resolve(compiler),'--pretty','false','--noEmit','--strict','--incremental','false','--project',resolve(project)],
        {encoding:'utf8',timeout:60000,maxBuffer:1024*1024});
    if(r.error || r.signal || r.status===null || (r.status!==0 && !/error TS\d+:/.test(r.stdout)))
        throw Error('TypeScript compiler unavailable or failed');
    return {passed:r.status===0,diagnostics:[...new Set(r.stdout.match(/TS\d+:/g)||[])]};
}
async function main(){
    const [base,source,dir,compiler,project,...rest]=process.argv.slice(2);
    if (!dir || Boolean(compiler)!==Boolean(project) || rest.length)
        throw Error('Expected baseline, source, evidence directory and optional compiler/project pair');
    mkdirSync(dir,{recursive:true,mode:0o700});
    const temp=mkdtempSync(join(tmpdir(),'contract-check-'));
    const receipt={id:randomUUID(),observed:new Date().toISOString(),applied:false,consumer:'unverified'};
    try{
        const a=local(base),b=await observe(source);
        receipt.baseline=digest(a); receipt.candidate=digest(b);
        const paths=[join(temp,'before.json'),join(temp,'after.json')];
        [a,b].forEach((value,i)=>writeFileSync(paths[i],value,{mode:0o600}));
        receipt.report=compareFiles(...paths);
        if (compiler) receipt.consumer=checkConsumer(compiler,project);
        const blocked=receipt.report.breaking.length || receipt.consumer.passed===false;
        if(receipt.report.breaking.length){
            const parse=x=>JSON.parse(x.toString().replace(/^\uFEFF/,''));
            receipt.proposedPatch=propose(parse(a),parse(b));
        }
        receipt.status=blocked?'review':'no-covered-drift';
        process.exitCode=blocked?1:0;
    }catch{
        receipt.status='unverified';
        process.exitCode=2;
    }finally{
        rmSync(temp,{recursive:true,force:true});
        writeFileSync(join(dir,receipt.id+'.json'),JSON.stringify(receipt,null,2),{flag:'wx',mode:0o600});
        console.log(JSON.stringify({id:receipt.id,status:receipt.status,consumer:receipt.consumer}));
    }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
    main().catch(()=>{console.error('Monitor configuration or evidence write failed');process.exitCode=2;});
