import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { enrichStatusWithMetrics, formatProviderStatusTable, formatDuration } from "../dist/index.js";

const moduleURL=pathToFileURL(join(process.cwd(),"dist","index.js")).href;

function withHelper(body:string, space:boolean, run:(home:string,receipt:string)=>void) {
  const root=mkdtempSync(join(tmpdir(),"provider-status-test-"));
  try {
    const home=join(root,space?"synthetic home":"synthetic-home");
    mkdirSync(join(home,"bin"),{recursive:true});
    const receipt=join(home,"receipt");
    writeFileSync(join(home,"bin","provider-status"),`#!/bin/sh\nprintf 'ran' > "$HOME/receipt"\n${body}\n`,{mode:0o700});
    run(home,receipt);
  } finally {rmSync(root,{recursive:true,force:true});}
}
function execute(home:string, code:string) {
  const result=spawnSync(process.execPath,["--input-type=module","-e",
    `import plugin,{runProviderStatus} from ${JSON.stringify(moduleURL)};\n${code}`],
    {env:{PATH:process.env.PATH,HOME:home},encoding:"utf8",timeout:5000});
  assert.equal(result.status,0,result.stderr);
  return result.stdout.trim();
}

test("no fabricated per-provider latency or fastest provider when only total duration is known",()=>{
  const status=enrichStatusWithMetrics({fixture:{available:true,models:["fixture-model"]}},200);
  assert.equal(status.fixture.responseTimeMs,null);
  assert.equal(status.fixture.responseTime,"—");
  assert.equal(status._fastest_provider,null);
  const table=formatProviderStatusTable(status);
  assert.match(table,/Unknown/);
  assert.doesNotMatch(table,/Fastest active provider/);
});
test("only finite nonnegative reported latencies are valid",()=>{
  assert.equal(formatDuration(-1),"—");
  assert.equal(formatDuration(Infinity),"—");
  const status=enrichStatusWithMetrics({fixture:{available:true,metadata:{latency_ms:-2}},other:{available:true,responseTimeMs:50}},100);
  assert.equal(status.fixture.responseTimeMs,null);
  assert.equal(status._fastest_provider?.name,"other");
});
test("literal helper execution works with a synthetic HOME containing spaces",()=>{
  withHelper(`printf '%s\\n' '{"fixture":{"available":true,"models":["fixture-model"],"responseTimeMs":35}}'`,true,(home,receipt)=>{
    const output=JSON.parse(execute(home,'console.log(await runProviderStatus());'));
    assert.equal(output.fixture?.responseTimeMs,35);
    assert(existsSync(receipt));
  });
});
test("malformed helper output and stderr never returned verbatim",()=>{
  for(const body of [`printf '%s\\n' 'SYNTHETIC_DIAGNOSTIC_MARKER'`,`printf '%s\\n' 'SYNTHETIC_DIAGNOSTIC_MARKER' >&2; exit 7`]){
    withHelper(body,false,(home,receipt)=>{
      const output=execute(home,'console.log(await runProviderStatus());');
      assert(existsSync(receipt));
      assert(!output.includes("SYNTHETIC_DIAGNOSTIC_MARKER"));
      assert(JSON.parse(output).error);
    });
  }
});
test("actual plugin's default tool does not run the unknown helper automatically",()=>{
  withHelper(`printf '%s\\n' '{"fixture":{"available":true}}'`,false,(home,receipt)=>{
    const output=JSON.parse(execute(home,'const hooks=await plugin({}); console.log(await hooks.tool.check_providers.execute({}));'));
    assert.equal(output._probe_attempted,false);
    assert(!existsSync(receipt));
  });
});

test("invalid or conflicting fields cannot claim availability/quota or leak raw diagnostics",()=>{
  const raw={
    malformed:{available:"true",quota_pct:101,quota_left:-1,responseTimeMs:Infinity,
      metadata:{note:"SYNTHETIC_PRIVATE_DIAGNOSTIC",latency_ms:"12"},api_key:"SYNTHETIC_PRIVATE_DIAGNOSTIC"},
    conflicting:{available:true,error:"SYNTHETIC_PRIVATE_DIAGNOSTIC",models:["fixture",42],quota_pct:0},
    valid:{available:true,models:["fixture"],quota_pct:0,responseTimeMs:25},
    _fastest_provider:{name:"SYNTHETIC_PRIVATE_DIAGNOSTIC",responseTimeMs:1},
  };
  const status=enrichStatusWithMetrics(raw,40);
  assert.equal(status.malformed.available,null);
  assert.equal(status.malformed.quota_pct,null);
  assert.equal(status.malformed.quota_left,null);
  assert.equal(status.malformed.responseTimeMs,null);
  assert.equal(status.conflicting.available,null);
  assert.deepEqual(status.conflicting.models,["fixture"]);
  assert.equal(status.valid.quota_pct,0);
  assert.equal(status._fastest_provider?.name,"valid");
  assert.equal(status._fastest_provider?.metric_scope,"reported_probe_latency");
  assert.equal(status._billing_verified,false);
  assert.equal(status.valid.billing_verified,false);
  assert(!JSON.stringify(status).includes("SYNTHETIC_PRIVATE_DIAGNOSTIC"));
  const table=formatProviderStatusTable(status);
  assert.match(table,/0%/);
  assert.match(table,/UNKNOWN/);
  assert.match(table,/billing\/free access is not verified/);
  assert(!table.includes("SYNTHETIC_PRIVATE_DIAGNOSTIC"));
});

test("explicit tool probe invokes helper, but unsupported force never runs it",()=>{
  const body=`printf '%s\\n' '{"ollama":{"available":true,"models":["fixture-model"],"quota_pct":null,"metadata":{"latency_ms":22}}}'`;
  withHelper(body,false,(home,receipt)=>{
    const output=JSON.parse(execute(home,'const hooks=await plugin({}); console.log(await hooks.tool.check_providers.execute({probe:true,format:"json"}));'));
    assert.equal(output._probe_attempted,true);
    assert.equal(output._billing_verified,false);
    assert.equal(output.ollama.responseTimeMs,22);
    assert.deepEqual(output.ollama.models,["fixture-model"]);
    assert(existsSync(receipt));
  });
  withHelper(body,false,(home,receipt)=>{
    const output=JSON.parse(execute(home,'const hooks=await plugin({}); console.log(await hooks.tool.check_providers.execute({probe:true,force:true}));'));
    assert.equal(output._probe_attempted,false);
    assert(output.error);
    assert(!existsSync(receipt));
  });
});

test("non-object or empty helper payload cannot pretend a check returned provider records",()=>{
  for(const output of ["[]","null","{}","{\"error\":\"SYNTHETIC_DIAGNOSTIC_MARKER\"}"]){
    withHelper(`printf '%s\\n' '${output}'`,false,(home,receipt)=>{
      const result=execute(home,'console.log(await runProviderStatus());');
      assert(JSON.parse(result).error);
      assert(!result.includes("SYNTHETIC_DIAGNOSTIC_MARKER"));
      assert(existsSync(receipt));
    });
  }
});
