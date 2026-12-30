import {describe,it,expect} from "vitest";
import {createFluidSimulationChunkKey,createFluidVoxelVolume,createFluidBoundaryField,extractSmoothFluidSurface,packSmoothFluidSurfaceConfig,getSmoothFluidSurfaceDispatch} from "../src/index.js";
const opts={chunkKey:createFluidSimulationChunkKey("test",0,0,0),sizeX:8,sizeY:8,sizeZ:8,voxelSize:.25};
describe("continuous voxel fill mesh",()=>{
 it("respects solid boundary clipping, exact-threshold degeneracy and explicit origins",()=>{
  const v=createFluidVoxelVolume({...opts,initialVolumeFraction:(x,y,z)=>x===3&&y===3&&z===3?.2:(x>=4&&y>=2&&y<6&&z>=2&&z<6?1:0)});
  const b=createFluidBoundaryField({...opts,solid:(x,y,z)=>x===5&&y>=2&&y<6&&z>=2&&z<6});
  expect(extractSmoothFluidSurface(v,b,{threshold:.2,smoothingPasses:0,originMetres:[10,0,0]}).triangles).toBeGreaterThan(0);
  const planar=createFluidVoxelVolume({...opts,initialVolumeFraction:(x)=>x<4?1:0});
  const wall=createFluidBoundaryField({...opts,solid:(x)=>x>=4});
  const clipped=extractSmoothFluidSurface(planar,wall,{threshold:.15,smoothingPasses:2});
  for(let i=0;i<clipped.positions.length;i+=3)expect(clipped.positions[i]).toBeLessThanOrEqual(1.000001);
  const single=createFluidVoxelVolume({...opts,initialVolumeFraction:(x,y,z)=>x===3&&y===3&&z===3?.25:0});
  expect(extractSmoothFluidSurface(single,null,{threshold:.25,smoothingPasses:0}).triangles).toBe(0);
  expect(()=>extractSmoothFluidSurface(single,null,{originMetres:[Infinity,0,0]})).toThrow();
  b.solid[0]=2;expect(()=>extractSmoothFluidSurface(v,b)).toThrow();
  expect(()=>packSmoothFluidSurfaceConfig({...single,voxelSize:1e-100})).toThrow();
 });
 it("adjacent ownership over shared samples joins with exact geometry and normals",()=>{
  const v=createFluidVoxelVolume({...opts,initialVolumeFraction:(x,y,z)=>x>=1&&x<7&&y>=2&&y<6&&z>=2&&z<6?1:0});
  const whole=extractSmoothFluidSurface(v,null);
  const left=extractSmoothFluidSurface(v,null,{cellBounds:{min:[-1,-1,-1],max:[4,8,8]}});
  const right=extractSmoothFluidSurface(v,null,{cellBounds:{min:[4,-1,-1],max:[8,8,8]}});
  function triangles(m:typeof whole){const out:string[]=[];for(let i=0;i<m.positions.length;i+=9)out.push(JSON.stringify([...m.positions.slice(i,i+9),...m.normals.slice(i,i+9)]));return out.sort()}
  expect([...triangles(left),...triangles(right)].sort()).toEqual(triangles(whole));
  expect(left.triangles+right.triangles).toBe(whole.triangles);
  expect(getSmoothFluidSurfaceDispatch(v,{cellBounds:{min:[-1,-1,-1],max:[4,8,8]}})).toBe(Math.ceil(5*9*9/64));
  expect(()=>extractSmoothFluidSurface(v,null,{cellBounds:{min:[0,0,0],max:[9,8,8]}})).toThrow();
 });
 it("packs the shared shader fields with bounded options",()=>{
  const v=createFluidVoxelVolume(opts),b=packSmoothFluidSurfaceConfig(v,{threshold:.25,maxVertices:120,minimumYCell:0});
  expect(Array.from(new Uint32Array(b).slice(0,5))).toEqual([8,8,8,120,0]);
  expect(new Float32Array(b)[5]).toBe(.25);
  expect(()=>packSmoothFluidSurfaceConfig(v,{threshold:2})).toThrow();
  expect(()=>packSmoothFluidSurfaceConfig(v,{threshold:1e-100})).toThrow();
  expect(()=>packSmoothFluidSurfaceConfig(v,{threshold:.99999999})).toThrow();
  expect(()=>extractSmoothFluidSurface(v,null,{threshold:1e-100})).toThrow();
  expect(()=>extractSmoothFluidSurface({...v,voxelSize:1e-100},null)).toThrow();
  expect(()=>getSmoothFluidSurfaceDispatch({...v,sizeX:129})).toThrow();
 });
 it("smooths measured fill into finite deterministic triangles and does not mutate input",()=>{
  const v=createFluidVoxelVolume({...opts,initialVolumeFraction:(x,y,z)=>x>=2&&x<=5&&y>=2&&y<=5&&z>=2&&z<=5?1:0});
  const before=v.volumeFraction.slice();
  const a=extractSmoothFluidSurface(v,null,{smoothingPasses:2});
  expect(a.triangles).toBeGreaterThan(0);expect(a.positions.length).toBe(a.normals.length);
  expect(a.positions.every(Number.isFinite)).toBe(true);
  for(let i=0;i<a.normals.length;i+=3)expect(Math.hypot(...a.normals.slice(i,i+3))).toBeCloseTo(1,4);
  expect(extractSmoothFluidSurface(v,null,{smoothingPasses:2})).toEqual(a);
  expect(v.volumeFraction).toEqual(before);
  expect(()=>extractSmoothFluidSurface(v,null,{maxVertices:3})).toThrow("surface-vertex-budget");
 });
 it("empty volume remains empty and all-solid boundary excludes occupied samples",()=>{
  const empty=createFluidVoxelVolume(opts);expect(extractSmoothFluidSurface(empty,null).triangles).toBe(0);
  const full=createFluidVoxelVolume({...opts,initialVolumeFraction:1});
  const solid=createFluidBoundaryField({...opts,solid:()=>true});
  expect(extractSmoothFluidSurface(full,solid).triangles).toBe(0);
  expect(()=>extractSmoothFluidSurface(full,solid,{threshold:0})).toThrow();
  expect(()=>extractSmoothFluidSurface(full,{...solid,sizeX:4})).toThrow();
  full.volumeFraction[0]=NaN;expect(()=>extractSmoothFluidSurface(full,solid)).toThrow();
 });
});
