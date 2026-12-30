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
 });
});
