import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {diff,fingerprint} from '../bin/contract-diff.js';
const page=fs.readFileSync(new URL('../frontend/index.html',import.meta.url),'utf8');
test('download matches observed diff engine output',()=>{
 const {before,after,report}=JSON.parse(page.match(/el\('Report'\).href=link\((.*)\);/)[1]);
 assert.deepEqual(diff(fingerprint(before),fingerprint(after)),report);
 assert.equal(report.breaking.length,1);
 assert.ok(page.includes(report.breaking[0]));
});
test('homepage avoids credential inputs and labels walkthroughs',()=>{
 assert.doesNotMatch(page,/quick-auth-token|quick-auth-cookies|Zero Mockups/);
 assert.equal(page.match(/Sample log · illustrative only/g).length,3);
 assert.match(page,/href="\/\?chat=1"/);
 assert.match(page,/credentials:'omit'/);
 assert.doesNotMatch(page.match(/id="svYaml">([\s\S]*?)<\/pre>/)[1],/--update-baseline|--no-fail/);
});
