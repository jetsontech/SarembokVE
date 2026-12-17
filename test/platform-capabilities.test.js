import test from 'node:test';
import assert from 'node:assert/strict';
import { getSarembokPlatformOverview } from '../frontend/js/platform-capabilities.js';

test('answers direct platform capability questions from verified product information', () => {
  const response = getSarembokPlatformOverview('What can this platform do?');

  assert.match(response, /OpenAPI 3\.1 and TypeScript/);
  assert.match(response, /`\/spec <target-url>`/);
  assert.match(response, /`\/audit <target-url>`/);
  assert.match(response, /requires a baseline/);
  assert.match(response, /compatible online workers/);
});

test('leaves unrelated prompts on the normal chat path', () => {
  assert.equal(getSarembokPlatformOverview('How do I configure a worker?'), null);
});
