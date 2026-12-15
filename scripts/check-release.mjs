import {readFileSync as read} from 'node:fs';
import {execFileSync as run} from 'node:child_process';
import assert from 'node:assert/strict';
const pkg=JSON.parse(read('package.json')),lock=JSON.parse(read('package-lock.json'));
assert.equal(pkg.name,'sarembok');
assert.equal(pkg.publishConfig.access,'public');
assert.equal(pkg.license,'BUSL-1.1');
for(const x of [lock,lock.packages['']]){
  assert.equal(x.name,pkg.name);assert.equal(x.version,pkg.version);
}
if(process.argv.includes('--tag')) assert.equal(process.env.GITHUB_REF_NAME,'v'+pkg.version);
for(const f of ['robots.txt','sitemap.xml','llms.txt']) assert.deepEqual(read('frontend/'+f),read('public/'+f));
const [pack]=JSON.parse(run('npm',['pack','--dry-run','--json','--ignore-scripts']));
const files=new Set(pack.files.map(f=>f.path));
for(const entry of [...Object.values(pkg.bin),...Object.values(pkg.exports),'LICENSE','README.md','CHANGELOG.md'])
  assert(files.has(entry.replace(/^\.\//,'')),entry+' missing');
for(const path of files) assert(!/(^|\/)(Deployment|backend|\.env(\..*)?|\.npmrc)(\/|$)|\.(pem|key|zip|exe|db|ps1|sqlite)$/i.test(path),path);
console.log(pkg.name,pkg.version,files.size,'package entries checked');
