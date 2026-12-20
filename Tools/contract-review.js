import { compareFiles } from '../bin/compare.js';

const [baseline,candidate,...extra]=process.argv.slice(2);
try {
    if (!baseline || !candidate || extra.length) throw Error('Expected baseline and candidate JSON paths');
    const report=compareFiles(baseline,candidate);
    const proposals=report.breaking.map(finding=>{
        let proposal='Check affected clients and retain the previous contract until consumer tests pass.';
        if (finding.endsWith('review constraint required:body'))
            proposal='Keep the request body optional during rollout. Test callers that omit it before enforcing it.';
        else if (finding.includes('review constraint required:body:'))
            proposal='Update callers to supply the required field. Review defaults with the API owner and test older payloads.';
        else if (finding.startsWith('removed endpoint:'))
            proposal='Keep a compatibility route while migrating callers and verify the replacement in consumer tests.';
        return {finding,proposal};
    });
    console.log(JSON.stringify({report,proposals,approvalRequired:proposals.length>0,applied:false},null,2));
    process.exitCode=proposals.length?1:0;
} catch (error) {
    console.error(JSON.stringify({error:error.message,applied:false}));
    process.exitCode=2;
}
