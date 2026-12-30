import {describe,it,expect} from "vitest";
import {packDenseImpactSeeds,packDenseSprayConfig,packDenseSpriteConfig} from "../src/index.js";
describe("dense GPU visual spray contracts",()=>{
 it("packs actual bounded contact seeds and explicit zero seed case",()=>{
  expect(packDenseImpactSeeds([])).toEqual(new Float32Array(4));
  expect(packDenseImpactSeeds([{position:[1,2,3],approachSpeed:2,foam:.5,receiver:"water"}])).toEqual(new Float32Array([1,2,3,2]));
  expect(()=>packDenseImpactSeeds([{position:[1,2,3],approachSpeed:13,foam:.5,receiver:"water"}])).toThrow();
 });
 it("packs bounded simulation and separate sprite cap",()=>{
  const o={count:50000,seedCount:12,spawnLimit:5000,tick:0,dt:1/120,cell:.25,originX:0,originZ:0,width:48,depth:48};
  expect(new Uint32Array(packDenseSprayConfig(o))[0]).toBe(50000);
  expect(()=>packDenseSprayConfig({...o,count:100001})).toThrow();
  expect(()=>packDenseSprayConfig({...o,spawnLimit:50001})).toThrow();
  expect(new Uint32Array(packDenseSpriteConfig(50000,4096,[1,0,0],[0,1,0]))[1]).toBe(4096);
  expect(()=>packDenseSpriteConfig(50000,0,[1,0,0],[0,1,0])).toThrow();
  expect(()=>packDenseSpriteConfig(50000,4096,[1,0,0],[1,0,0])).toThrow();
 });
});

it("rejects excessive seed count before packing",()=>{
 const s={position:[1,2,3] as const,approachSpeed:2,foam:.5,receiver:"water" as const};
 expect(()=>packDenseImpactSeeds(Array.from({length:257},()=>s))).toThrow("invalid-dense-spray-seeds");
});
