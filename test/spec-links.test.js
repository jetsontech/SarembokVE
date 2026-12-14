import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

for (const page of ['index','projects','docs']) {
  test(page + ' avoids literal spec templates and internal examples', () => {
    const html = readFileSync('frontend/' + page + '.html','utf8');
    assert.doesNotMatch(html, /staging\.internal|\/api\/spec(?:\/export)?\?target=\$\{/);
    if (page === 'docs') return;
    const source = html.match(/function buildSpecRequestUrl[^]*?\n        }/)[0];
    const build = vm.runInNewContext('(' + source + ')', { URL, location: {origin:'https://example.com'} });
    const target = "https://example.org/search?q=a+b&lang=ไทย&quote='";
    for (const format of [undefined,'typescript','openapi']) {
      const result = new URL(build(target,format));
      assert.equal(result.pathname, format ? '/api/spec/export' : '/api/spec');
      assert.equal(result.searchParams.get('target'),target);
      assert.equal(result.searchParams.get('format'),format || null);
      assert.doesNotMatch(result.href, /['"<>]/);
    }
  });
}
