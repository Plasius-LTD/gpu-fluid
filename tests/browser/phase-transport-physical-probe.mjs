// Optional native GPU qualification with an existing Playwright installation.
// No network/provider, new package dependency, credentials or hosted state.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, sep } from "node:path";

const root=fileURLToPath(new URL("../../",import.meta.url));
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??"playwright");
const browser=await chromium.launch({headless:true,channel:"chrome",ignoreDefaultArgs:["--enable-unsafe-swiftshader"],
  args:["--enable-unsafe-webgpu","--enable-features=Metal"]});
try{
  const page=await browser.newPage();
  page.on("pageerror",error=>console.error(error.message));
  await page.route("**/*",async route=>{
    const url=new URL(route.request().url());
    const file=resolve(root,"."+url.pathname);
    if(url.origin!=="http://localhost"||!file.startsWith(resolve(root)+sep))return route.abort();
    return route.fulfill({body:await readFile(file),contentType:file.endsWith(".html")?"text/html":"text/javascript"});
  });
  await page.goto("http://localhost/tests/browser/phase-transport-probe.html");
  await page.waitForFunction(()=>Boolean(globalThis.fluidPhaseProbe));
  const result=await page.evaluate(()=>globalThis.fluidPhaseProbe);
  for(const key of ["blocked","drained","reopened"]){
    const row=result[key];
    assert.deepEqual(row.gpu,row.cpu);
    assert.equal(row.phase.reduce((a,b)=>a+b,0)+row.liquid.reduce((a,b)=>a+b,0),2000);
  }
  assert.equal(result.partialRejection,"partial-phase");
  assert.equal(result.partialLiquid,100);assert.equal(result.partialPhase,900);assert.equal(result.partialSolid,0);
  assert.equal(result.blocked.solid[8],1);assert.equal(result.blocked.liquid[10],1000);assert.equal(result.blocked.liquid[8],0);
  assert.equal(result.drained.solid[8],0);assert.equal(result.drained.liquid[6],1000);assert.equal(result.drained.liquid[8],0);
  assert.equal(result.reopened.liquid[8],1000);assert.equal(result.reopened.liquid[10],0);
  assert.equal(result.reopened.revision,6);
  assert.deepEqual(result.errors,[]);
  console.log(JSON.stringify(result,null,2));
}finally{await browser.close();}
