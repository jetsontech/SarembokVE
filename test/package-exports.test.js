import test from 'node:test';
import assert from 'node:assert/strict';
import Client from 'sarembok';
import { SarembokClient } from 'sarembok/sdk';
import { generateVisualMatrixSvg } from 'sarembok/contract';
import 'sarembok/fabric';
import 'sarembok/openshell';
test('package imports and SDK can call the embedded status tool',async()=>{
  assert.equal(Client,SarembokClient);
  const result=await new Client().invokeMcpTool('openshell_status');
  assert.ok(result.content.length && !result.isError);
});
test('contract visualization export emits SVG',()=>{
  assert.match(generateVisualMatrixSvg(),/<svg\b/);
});
test('default capability keys are process-local unless explicitly shared',async()=>{
  const { execFileSync } = await import('node:child_process');
  const digest = key => execFileSync(process.execPath,['--input-type=module','-e',
    "import {CapabilityTokenFactory} from 'sarembok/sdk'; import {createHash} from 'node:crypto'; console.log(createHash('sha256').update(new CapabilityTokenFactory().signingSecret).digest('hex'))"],
    {encoding:'utf8',env:{...process.env,SAREMBOK_CAPABILITY_SECRET:key}});
  assert.notEqual(digest(''),digest(''));
  assert.equal(digest('fixture-only'),digest('fixture-only'));
});
