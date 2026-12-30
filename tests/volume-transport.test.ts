import { describe, expect, it } from "vitest";
import { stepFluidTransportSweep, packFluidTransportSweep, applyFluidTransportSource, packFluidTransportSource } from "../src/index.js";
const o={sizeX:1,sizeY:4,sizeZ:1,axis:1 as const,parity:0 as const,rate:1};
describe("conservative voxel sweeps",()=>{
 it("explicit bounded source respects remaining capacity and solids",()=>{
  const s={sizeX:2,sizeY:2,sizeZ:1,min:[0,1,0] as const,max:[2,2,1] as const,amount:.3};
  const v=new Float32Array([0,0,.9,.4]),solid=new Uint8Array([0,0,0,1]);
  const result=applyFluidTransportSource(v,solid,s);
  expect(result[2]).toBe(1);expect(result[3]).toBeCloseTo(.4);expect(v[2]).toBeCloseTo(.9);
  expect(new Float32Array(packFluidTransportSource(s))[11]).toBeCloseTo(.3);
  expect(()=>packFluidTransportSource({...s,max:[3,2,1]})).toThrow();
  expect(()=>applyFluidTransportSource(v,new Uint8Array(1),s)).toThrow();
 });
 it("packs exact reflected uniform values and rejects invalid parameters",()=>{
   const b=packFluidTransportSweep(o);
   expect(Array.from(new Uint32Array(b).slice(0,5))).toEqual([1,4,1,1,0]);
   expect(new Float32Array(b)[5]).toBe(1);
   expect(()=>packFluidTransportSweep({...o,rate:2})).toThrow();
 });
 it("transfers down only between pairs, preserves volume, and does not change input",()=>{
  const v=new Float32Array([0,.5,.7,.4]),b=new Uint8Array(4),out=stepFluidTransportSweep(v,b,o);
  expect(Array.from(out)).toEqual([.5,0,1,expect.closeTo(.1)]);
  expect(out.reduce((a,b)=>a+b,0)).toBeCloseTo(v.reduce((a,b)=>a+b,0));
  expect(v[0]).toBe(0);
  const blocked=stepFluidTransportSweep(v,new Uint8Array([1,0,0,0]),o);
  expect(blocked[0]).toBe(0);expect(blocked[1]).toBe(.5);
  expect(stepFluidTransportSweep(v,b,{...o,rate:0})).toEqual(v);
 });
 it("equalises lateral pairs, rejects malformed data and invalid configuration",()=>{
  const a=new Float32Array([.75,.25]);
  expect(stepFluidTransportSweep(a,new Uint8Array(2),{...o,sizeX:2,sizeY:1,axis:0})).toEqual(new Float32Array([.5,.5]));
  expect(()=>stepFluidTransportSweep(a,new Uint8Array(2),o)).toThrow();
  expect(()=>stepFluidTransportSweep(new Float32Array([NaN,0,0,0]),new Uint8Array(4),o)).toThrow();
  expect(()=>stepFluidTransportSweep(new Float32Array(4),new Uint8Array([2,0,0,0]),o)).toThrow();
  expect(stepFluidTransportSweep(a,new Uint8Array(2),{...o,sizeX:2,sizeY:1,axis:0,parity:1})).toEqual(a);
 });
});
