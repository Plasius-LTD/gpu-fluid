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
  await page.goto("http://localhost/tests/browser/boundary-transport-probe.html");
  await page.waitForFunction(()=>Boolean(globalThis.fluidBoundaryProbe));
  const result=await page.evaluate(()=>globalThis.fluidBoundaryProbe);
  const fraction=Math.fround(.7);
  for(const key of ["initial","blocked","reopened","displaced"]) {
    assert.deepEqual(result[key].gpu,result[key].cpu);
    assert.equal(result[key].gpu.reduce((a,b)=>a+b,0),fraction);
  }
  assert.deepEqual(result.initial.gpu,[0,fraction,0,0,0,0]);
  assert.deepEqual(result.blocked.gpu,[0,0,0,0,fraction,0]);
  assert.deepEqual(result.reopened.gpu,result.initial.gpu);
  assert.deepEqual(result.displaced.gpu,[0,0,fraction,0,0,0]);
  assert.equal(result.displaced.solid[4],1);
  assert.equal(result.revision,2);assert.equal(result.replay,"replayed");
  assert.equal(result.rejection,"blocked-placement");assert.equal(result.displacedCells,1);
  assert.deepEqual(result.errors,[]);
  console.log(JSON.stringify(result,null,2));
}finally{await browser.close();}
