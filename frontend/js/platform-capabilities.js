export function getSarembokPlatformOverview(prompt) {
    const text = String(prompt || '').trim().toLowerCase().replace(/[?.!]+$/g, '');
    const asksAboutCapabilities =
        /^what can (?:this )?(?:platform|sarembok(?:ve)?) do$/.test(text) ||
        /^what does (?:this )?(?:platform|sarembok(?:ve)?) do$/.test(text) ||
        /^what can you do$/.test(text) ||
        /^what (?:are|is) (?:the )?(?:platform )?(?:capabilities|features)$/.test(text);

    if (!asksAboutCapabilities) return null;

    return [
        'SarembokVE helps teams verify APIs and govern execution:',
        '',
        '- Observe a reachable web app or API and generate OpenAPI 3.1 and TypeScript contracts with `/spec <target-url>`.',
        '- Compare live API behavior with a saved contract baseline and detect breaking changes with `/audit <target-url>`. Breaking-change detection requires a baseline.',
        '- Add contract-drift and zero-trust checks to CI/CD workflows.',
        '- Run sandboxed workloads with capability policies and audit trails; deployments can connect workers for distributed tasks.',
        '',
        'Live scans need a reachable target, and worker-backed tasks need compatible online workers.'
    ].join('\n');
}

globalThis.getSarembokPlatformOverview = getSarembokPlatformOverview;
