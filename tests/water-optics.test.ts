import {describe,it,expect} from "vitest";
import {createFluidSimulationChunkKey,createFluidVoxelVolume,createFluidBoundaryField,estimateWaterOpticalPath,waterBeerLambertTransmission,packWaterOpticalPathConfig} from "../src/index.js";
const o={chunkKey:createFluidSimulationChunkKey("optics",0,0,0),sizeX:4,sizeY:12,sizeZ:4,voxelSize:.25};
describe("occupancy path water optics",()=>{
 it("depth and oblique view come from actual water and stop at solid bed",()=>{
  const volume=createFluidVoxelVolume({...o,initialVolumeFraction:(_x,y)=>y<8?1:0});
  const b=createFluidBoundaryField({...o,solid:(_x,y)=>y===0});
  const path=estimateWaterOpticalPath(volume,b,[.5,2,.5],[.5,4,.5]);
  expect(path).toBeCloseTo(1.75,5);
  expect(estimateWaterOpticalPath(volume,b,[.5,2,.5],[.3,4,.5])).toBeGreaterThan(path);
  expect(estimateWaterOpticalPath(volume,b,[.5,3,.5],[.5,4,.5])).toBe(0);
  const shallow=createFluidVoxelVolume({...o,initialVolumeFraction:(_x,y)=>y<2?.5:0});
  expect(estimateWaterOpticalPath(shallow,b,[.5,.5,.5],[.5,4,.5])).toBeCloseTo(.125);
 });
 it("zero depth full transmission and monotonic channel attenuation",()=>{
  const sigma=[.6,.28,.16] as const;
  expect(waterBeerLambertTransmission(0,sigma)).toEqual([1,1,1]);
  const a=waterBeerLambertTransmission(1,sigma),b=waterBeerLambertTransmission(2,sigma);
  expect(a[0]).toBeLessThan(a[2]);expect(b.every((v,i)=>v<a[i]!)).toBe(true);
  expect(()=>waterBeerLambertTransmission(-1,sigma)).toThrow();
 });
 it("packs bounded GPU uniforms and rejects invalid fields",()=>{
  const v=createFluidVoxelVolume(o);const bytes=packWaterOpticalPathConfig(v,12,[.5,4,.5]);
  expect(Array.from(new Uint32Array(bytes).slice(0,4))).toEqual([4,12,4,12]);
  expect(()=>packWaterOpticalPathConfig(v,600001,[0,0,0])).toThrow();
  expect(()=>estimateWaterOpticalPath(v,null,[0,0,0],[0,0,0],{maxPathMetres:-1})).toThrow();
  expect(estimateWaterOpticalPath(v,null,[0,0,0],[0,0,0])).toBe(0);
 });
});

it("stops at domain exit, supports short pre-entry allowance, rejects invalid boundary and fill",()=>{
 const volume=createFluidVoxelVolume({...o,initialVolumeFraction:()=>1});
 expect(estimateWaterOpticalPath(volume,null,[.5,3,.5],[.5,4,.5])).toBeCloseTo(3);
 expect(estimateWaterOpticalPath(volume,null,[.5,3.05,.5],[.5,4,.5])).toBeCloseTo(3);
 expect(estimateWaterOpticalPath(volume,null,[.5,4,.5],[.5,5,.5])).toBe(0);
 expect(estimateWaterOpticalPath(volume,null,[.5,3,.5],[.5,4,.5],{maxPathMetres:.125})).toBeCloseTo(.125);
 const boundary=createFluidBoundaryField({...o,chunkKey:createFluidSimulationChunkKey("other",0,0,0)});
 expect(()=>estimateWaterOpticalPath(volume,boundary,[.5,3,.5],[.5,4,.5])).toThrow("invalid-water-path-boundary");
 const notWater=createFluidVoxelVolume({...o,material:"lava"});
 expect(estimateWaterOpticalPath(notWater,null,[.5,3,.5],[.5,4,.5])).toBe(0);
 volume.volumeFraction.fill(NaN);
 expect(()=>estimateWaterOpticalPath(volume,null,[.5,3,.5],[.5,4,.5])).toThrow("invalid-water-fill");
 expect(()=>packWaterOpticalPathConfig({...volume,volumeFraction:new Float32Array(1)},12,[.5,4,.5])).toThrow();
});
