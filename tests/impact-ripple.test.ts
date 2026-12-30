import {describe,it,expect} from "vitest";
import {createWaterImpactRipple,evaluateImpactRippleNormal} from "../src/index.js";
describe("impact-driven visual ripple",()=>{
 it("zero arrival leaves normals unchanged, radial front is bounded",()=>{
  const n=[0,1,0] as const,p=[1,0,0] as const;
  expect(evaluateImpactRippleNormal(n,p,createWaterImpactRipple([]),1)).toEqual(n);
  const r=createWaterImpactRipple([{position:[0,0,0],approachSpeed:2,foam:.8,receiver:"water"}]);
  expect(evaluateImpactRippleNormal(n,[5,0,0],r,1)).toEqual(n);
  const q=evaluateImpactRippleNormal(n,p,r,1);
  expect(q).not.toEqual(n);expect(Math.hypot(...q)).toBeCloseTo(1);
  expect(()=>evaluateImpactRippleNormal(n,p,r,-1)).toThrow();
  expect(()=>createWaterImpactRipple([{position:[0,0,0],approachSpeed:100,foam:.8,receiver:"water"}])).toThrow();
  expect(()=>createWaterImpactRipple([{position:[1e300,0,0],approachSpeed:2,foam:.8,receiver:"water"}])).toThrow();
  expect(()=>createWaterImpactRipple([{position:[1,0] as unknown as readonly [number,number,number],approachSpeed:2,foam:.8,receiver:"water"}])).toThrow();
  expect(()=>evaluateImpactRippleNormal(n,p,{center:[1e300,0],slope:.1},1)).toThrow();
 });
});

it("rejects excessive seeds before evaluating weighted center",()=>{
 const s={position:[0,0,0] as const,approachSpeed:2,foam:.8,receiver:"water" as const};
 expect(()=>createWaterImpactRipple(Array.from({length:257},()=>s))).toThrow("invalid-ripple-seeds");
});
