import { describe, it, expect } from "vitest";
import {createFluidSimulationChunkKey, createFluidBoundaryField, createFluidVoxelVolume, collectFluidImpactSeeds, collectFluidArrivalImpactSeeds, collectTransportArrivalSeeds, fluidCellIndex, packFluidImpactParticles, packFluidImpactConfig} from "../src/index.js";
describe("water impact evidence", () => {
 it("arrival selection applies the cap after rejecting stationary candidates",()=>{
   const chunkKey=createFluidSimulationChunkKey("crowded",0,0,0), sizeX=32,sizeY=2,sizeZ=16;
   const v=createFluidVoxelVolume({chunkKey,sizeX,sizeY,sizeZ,initialVolumeFraction:0});
   const b=createFluidBoundaryField({chunkKey,sizeX,sizeY,sizeZ,solid:(_x,y)=>y===0});
   for(let z=0;z<sizeZ;z++) for(let x=0;x<sizeX;x++){
     const i=fluidCellIndex(sizeX,sizeY,x,1,z);
     v.volumeFraction[i]=.4;v.velocity[i*3+1]=-1;v.foam[i]=.2;
   }
   const old={...v,volumeFraction:v.volumeFraction.slice()};
   const target=fluidCellIndex(sizeX,sizeY,31,1,15);old.volumeFraction[target]=.2;
   expect(collectFluidArrivalImpactSeeds(old,v,b,1)).toEqual([{position:[31.5,1,15.5],approachSpeed:1,foam:expect.closeTo(.2),receiver:"solid"}]);
   old.volumeFraction[target]=NaN;expect(collectFluidArrivalImpactSeeds(old,v,b,1)).toEqual([]);
 });
 it("packs bounded deterministic particles and checked uniform bytes",()=>{
   const seed={position:[0,1,2] as const,approachSpeed:1,foam:.2,receiver:"water" as const};
   const p=packFluidImpactParticles([seed],4);
   expect(p).toEqual(packFluidImpactParticles([seed],4));
   expect(p.length).toBe(32);expect(p[3]).toBeCloseTo(1.2);
   expect(()=>packFluidImpactParticles([seed],33)).toThrow();
   expect(()=>packFluidImpactParticles([{...seed,approachSpeed:NaN}],1)).toThrow();
   const bytes=packFluidImpactConfig(4,10,10,1/120,.5,0,0);
   expect(Array.from(new Uint32Array(bytes).slice(0,3))).toEqual([4,10,10]);
   expect(new Float32Array(bytes)[4]).toBe(.5);
   expect(()=>packFluidImpactConfig(4,10,10,1,.5,0,0)).toThrow();
   expect(()=>packFluidImpactConfig(4,10,10,1/120,1e-100,0,0)).toThrow();
   expect(()=>packFluidImpactConfig(4,10,10,1/120,.5,1e100,0)).toThrow();
   expect(()=>packFluidImpactParticles([{...seed,position:[1e100,0,0]}],1)).toThrow();
 });
 it("requires downward motion and an actual supported receiver", () => {
   const sizeX=2,sizeY=3,sizeZ=2,chunkKey=createFluidSimulationChunkKey("falls",0,0,0);
   const v=createFluidVoxelVolume({chunkKey,sizeX,sizeY,sizeZ,initialVolumeFraction:0});
   const b=createFluidBoundaryField({chunkKey,sizeX,sizeY,sizeZ,solid:(_x,y)=>y===0});
   const i=fluidCellIndex(sizeX,sizeY,0,1,0);
   v.volumeFraction[i]=.4;v.foam[i]=.2;
   expect(collectFluidImpactSeeds(v,b)).toEqual([]);
   v.velocity[i*3+1]=-1;
   expect(collectFluidImpactSeeds(v,b)).toEqual([{position:[.5,1,.5],approachSpeed:1,foam:expect.closeTo(.2),receiver:"solid"}]);
   expect(collectFluidImpactSeeds(v,b,0)).toEqual([]);
   expect(collectFluidArrivalImpactSeeds(v,v,b)).toEqual([]);
   const received=new Float32Array(v.volumeFraction.length);expect(collectTransportArrivalSeeds(v,b,received,.1)).toEqual([]);
   received[i]=.1;expect(collectTransportArrivalSeeds(v,b,received,.1)).toHaveLength(1);
   received[i]=-1;expect(()=>collectTransportArrivalSeeds(v,b,received,.1)).toThrow();
   expect(()=>collectTransportArrivalSeeds(v,b,new Float32Array(0),.1)).toThrow();
   const before={...v,volumeFraction:v.volumeFraction.slice()};
   before.volumeFraction[i]=.2;
   expect(collectFluidArrivalImpactSeeds(before,v,b)).toHaveLength(1);
   expect(collectFluidArrivalImpactSeeds(before,v,b,0)).toEqual([]);
   expect(()=>collectFluidArrivalImpactSeeds({...before,sizeX:3},v,b)).toThrow();
   expect(()=>collectFluidArrivalImpactSeeds(before,v,b,300)).toThrow();

   b.solid.fill(0);expect(collectFluidImpactSeeds(v,b)).toEqual([]);
   v.volumeFraction[fluidCellIndex(sizeX,sizeY,0,0,0)]=NaN;
   expect(collectFluidImpactSeeds(v,b)).toEqual([]);
   v.volumeFraction[fluidCellIndex(sizeX,sizeY,0,0,0)]=.95;
   expect(collectFluidImpactSeeds(v,b)[0]?.receiver).toBe("water");
   expect(()=>collectFluidImpactSeeds(v,b,257)).toThrow();
   expect(()=>collectFluidImpactSeeds(v,{...b,sizeX:4})).toThrow();
   expect(collectFluidImpactSeeds({...v,material:"lava"},b)).toEqual([]);
   expect(()=>collectFluidImpactSeeds({...v,foam:new Float32Array(0)},b)).toThrow("invalid-impact-volume");
   v.velocity[i*3+1]=NaN;expect(collectFluidImpactSeeds(v,b)).toEqual([]);
 });
});
