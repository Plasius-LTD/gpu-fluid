// Independent packed consumer proof. Install the candidate tarball with
// published spellcraft0.5.0, gpu-world-generator0.2.0, gpu-physics0.2.0,
// gpu-model-renderer0.9.0 in a clean folder, then run a copy of this script.
// No real player, provider, source-water journal, world registration or save.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import * as phase from "@plasius/gpu-fluid";
import * as spell from "@plasius/spellcraft";
import * as world from "@plasius/gpu-world-generator";
import {sweepSphereAabb} from "@plasius/gpu-physics/collision";
import {createNativeQueryScene,prepareNativeGeometry} from "@plasius/gpu-model-renderer";
const require=createRequire(import.meta.url);
const caster={actorId:"traveller",revision:0,focusEpoch:1,reserve:100,chaos:0,mastery:0,memory:1,power:1,concurrency:1,knownSpellIds:["thermal-mark"]};
const admission={featureFlagEnabled:true,capabilityAllowed:true,cancelled:false};
// Exact existing spellcraft0.5.0 water-phase test values; not product policy.
const declaration={type:"spellcraftDeclaration",version:"1.0.0",spellId:"thermal-mark",effectId:"cold",targetKind:"entity",
 reserve:{base:31,masteryDiscount:2,minimumCost:14,minimumReserve:-40,floor:-45},range:{base:9,memory:4,power:2,maximum:1000},
 duration:{base:3,concurrency:1,maximum:60},chaos:{overdrawFactor:.36,maximum:100},mastery:{gain:1,maximum:9},readiness:{memory:1,power:1,concurrency:1}};
const engine=spell.createSpellcraftEngine([declaration]);
const proposal=engine.evaluate({type:"spellcraftCast",version:"1.0.0",decisionId:"cold-1",...admission,spellId:declaration.spellId,targetId:"wet-plot",
 expectedRevision:0,expectedFocusEpoch:1,caster,targets:[{targetId:"wet-plot",kind:"entity",distance:2,visible:true}]});
const cast=engine.commit(proposal,caster,admission);assert.equal(cast.status,"committed");assert.equal(cast.caster.reserve,69);
const profile={freezeId:"cold",thawId:"warm",freezeUnitsPerMs:3,thawUnitsPerMs:2};
const wet={targetId:"wet-plot",atMs:0,sequence:0,liquidWaterUnits:9000,iceWaterUnits:0,freezeMs:0};
const cooling=spell.resolveSpellWaterImpact(profile,wet,{sequence:1,atMs:0,contact:"hit",cast}).state;
assert.equal(spell.resolveSpellWaterImpact(profile,cooling,{sequence:1,atMs:0,contact:"hit",cast}).outcome,"stale");

const spec={sizeX:5,sizeY:4,sizeZ:5,voxelSize:1};
const {sizeX:sx,sizeY:sy,sizeZ:sz}=spec,count=sx*sy*sz,unitsPerCell=1000;
const worldIndex=(x,y,z)=>x+sx*(z+sz*y);
const fluidIndex=(x,y,z)=>x+sx*(y+sy*z);
const worldToFluid=(values,stride=1)=>{
 const out=new values.constructor(count*stride);
 for(let y=0;y<sy;y++)for(let z=0;z<sz;z++)for(let x=0;x<sx;x++)for(let k=0;k<stride;k++)
  out[phase.worldVoxelIndexToFluidIndexV1(worldIndex(x,y,z),spec)*stride+k]=values[worldIndex(x,y,z)*stride+k];
 return out;
};
assert.notEqual(worldIndex(1,1,1),fluidIndex(1,1,1));
const wetCells=[];
const originalMaterials=new Uint16Array(count),density=new Float32Array(count).fill(-1);
for(let y=0;y<sy;y++)for(let z=0;z<sz;z++)for(let x=0;x<sx;x++){
 const i=worldIndex(x,y,z);
 if(y===0||(y===1&&(x===0||z===0||x===sx-1||z===sz-1))){originalMaterials[i]=world.VoxelMaterial.Rock;density[i]=1;}
 else if(y===1){originalMaterials[i]=world.VoxelMaterial.Water;density[i]=1;wetCells.push(fluidIndex(x,y,z));}
}
wetCells.sort((a,b)=>a-b);
const chunk={schemaVersion:1,key:{seed:0,cx:0,cy:0,cz:0},spec,climate:"temperate",biome:world.getWorldBiomeProfile("temperate"),density,
 materials:originalMaterials,fields:new Float32Array(count*world.VOXEL_FIELD_STRIDE),fieldStride:world.VOXEL_FIELD_STRIDE,resources:[],
 bounds:{min:[0,0,0],max:[sx,sy,sz]},coordinateConvention:world.WORLD_GENERATOR_COORDINATE_CONVENTION};
const native=world.createVoxelFluidSimulationInputs(chunk);
const water=native.fluidVolumes.find(v=>v.material==="water");assert.ok(water);
assert.equal(native.sourceSinks.length,0);
const grid={chunkKey:native.boundary.chunkKey,...spec};
const boundary={...native.boundary,solid:worldToFluid(native.boundary.solid),openBoundaryMask:0};
const volume={...water,volumeFraction:worldToFluid(water.volumeFraction),pressure:worldToFluid(water.pressure),
 velocity:worldToFluid(water.velocity,3),temperatureKelvin:worldToFluid(water.temperatureKelvin),foam:worldToFluid(water.foam)};
const liquidUnits=Uint32Array.from(volume.volumeFraction,n=>Math.round(n*unitsPerCell));
assert.equal(liquidUnits.reduce((a,b)=>a+b),9000);
const initial={ledger:{schemaVersion:1,...grid,revision:0,unitsPerCell,liquidUnits,phaseUnits:new Uint32Array(count),terrainSolid:new Uint8Array(boundary.solid)},
 snapshot:{revision:0,boundary},fluid:{revision:0,volume}};
const matrix=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const nativeMaterial=(state)=>{
 const materials=new Uint16Array(originalMaterials);
 for(let y=0;y<sy;y++)for(let z=0;z<sz;z++)for(let x=0;x<sx;x++){
  const i=fluidIndex(x,y,z),j=worldIndex(x,y,z);
  if(state.ledger.terrainSolid[i])continue;
  materials[j]=state.ledger.phaseUnits[i]===unitsPerCell?world.VoxelMaterial.Ice:state.ledger.liquidUnits[i]?world.VoxelMaterial.Water:world.VoxelMaterial.Air;
 }
 const result={...chunk,materials,density:Float32Array.from(materials,m=>m===world.VoxelMaterial.Air?-1:1)};
 const derived=world.createVoxelFluidSimulationInputs(result);
 assert.deepEqual(worldToFluid(derived.boundary.solid),state.snapshot.boundary.solid);
 assert.equal(derived.sourceSinks.length,0);
 const mesh=world.buildVoxelCollisionMesh(result);
 const geometry=prepareNativeGeometry({positions:Float32Array.from(mesh.positions),normals:Float32Array.from(mesh.normals),indices:Uint32Array.from(mesh.indices)});
 const query=createNativeQueryScene([{instanceId:1,geometry,world:matrix,side:"both"}],10000);
 const support=wetCells.map(i=>{
  const x=i%sx,y=Math.floor(i/sx)%sy,z=Math.floor(i/(sx*sy)),origin=[x+.5,3.2,z+.5];
  const hit=query.firstHit({origin,direction:[0,-1,0],near:0,far:4});assert.ok(hit);
  const ground=Math.round(origin[1]-hit.distance);
  const sphere=sweepSphereAabb({center:origin,radius:.2},[0,-3,0],{min:[x,ground-1,z],max:[x+1,ground,z+1]});
  assert.ok(sphere);assert.ok(Math.abs(sphere.position[1]-(ground+.2))<1e-6);
  assert.equal(ground,y+(state.ledger.phaseUnits[i]===unitsPerCell?1:0));
  return ground;
 });
 return {solidCells:mesh.solidVoxelCount,support,defaultWater:worldToFluid(derived.fluidVolumes.find(v=>v.material==="water").volumeFraction)};
};
const source={placementId:"wet-plot",baseContentHash:"1".repeat(64),gridVersion:"fixture-v1",operationId:"phase"};
const request=(state,desired,id)=>{
 let residual=desired;const cells=[];
 for(const index of wetCells){const target=Math.min(unitsPerCell,residual);residual-=target;const phaseDeltaUnits=target-state.ledger.phaseUnits[index];if(phaseDeltaUnits)cells.push({index,phaseDeltaUnits});}
 assert.equal(residual,0);
 return {schemaVersion:1,source:{...source,operationId:id},expectedRevision:state.ledger.revision,resultingRevision:state.ledger.revision+1,
 phaseDeltaUnits:cells.reduce((a,c)=>a+c.phaseDeltaUnits,0),cells};
};
for(const [entry,api] of [["esm",phase],["cjs",require("@plasius/gpu-fluid")]]){
 assert.equal(api.worldVoxelIndexToFluidIndexV1(worldIndex(1,1,1),spec),fluidIndex(1,1,1));
 let current=initial;const evidence=[];
 for(const time of [1000,1300,4000,8500]){
  const timed=spell.advanceSpellWaterPhase(profile,cooling,time);
  const delta=request(current,timed.iceWaterUnits,"phase-"+time);
  const candidate=api.prepareFluidPhaseSettlementV1(current,delta);
  assert.deepEqual(api.prepareFluidPhaseSettlementV1(current,delta),candidate); // pure replay
  assert.throws(()=>api.prepareFluidPhaseSettlementV1(candidate,delta),e=>e.code==="stale-revision");
  const native=nativeMaterial(candidate);
  assert.equal(candidate.ledger.phaseUnits.reduce((a,b)=>a+b),timed.iceWaterUnits);
  assert.equal(candidate.ledger.liquidUnits.reduce((a,b)=>a+b),timed.liquidWaterUnits);
  assert.equal(native.solidCells,41+Math.floor(timed.iceWaterUnits/unitsPerCell));
  if(time===1300){
   const i=wetCells[3];assert.equal(candidate.ledger.phaseUnits[i],900);assert.equal(candidate.ledger.liquidUnits[i],100);
   assert.equal(candidate.fluid.volume.volumeFraction[i],Math.fround(.1));assert.equal(native.defaultWater[i],1); // why raw native water cannot be used
   assert.throws(()=>api.assertFluidPhaseTransportReadyV1(candidate),e=>e.code==="partial-phase");
  }else api.assertFluidPhaseTransportReadyV1(candidate);
  evidence.push({time,ice:timed.iceWaterUnits,liquid:timed.liquidWaterUnits,solids:native.solidCells,support:native.support});
  // Host admits exact prepared revision once. A rejected or discarded
  // preparation cannot change current or input typed arrays.
  current=candidate;
 }
 assert.deepEqual(current.ledger.liquidUnits,initial.ledger.liquidUnits);
 assert.deepEqual(current.snapshot.boundary.solid,initial.snapshot.boundary.solid);
 // Independent true mobile-fluid vertical test: full ice blocks flow above,
 // melting opens the cell but released water must first drain downward.
 const g={chunkKey:{fluidBodyId:"vertical-water",cx:0,cy:0,cz:0},sizeX:2,sizeY:3,sizeZ:2,voxelSize:.5},n=12;
 const b=api.createFluidBoundaryField({...g,openBoundaryMask:0}),v=api.createFluidVoxelVolume(g);
 v.volumeFraction[8]=1;v.volumeFraction[10]=1; // x0,z1,y1 and y2; nontrivial z
 const state={ledger:{schemaVersion:1,...g,revision:0,unitsPerCell,liquidUnits:Uint32Array.from(v.volumeFraction,x=>x*unitsPerCell),phaseUnits:new Uint32Array(n),terrainSolid:new Uint8Array(n)},snapshot:{revision:0,boundary:b},fluid:{revision:0,volume:v}};
 const phaseReq=(s,d,id)=>({schemaVersion:1,source:{...source,operationId:id},expectedRevision:s.ledger.revision,resultingRevision:s.ledger.revision+1,phaseDeltaUnits:d,cells:[{index:8,phaseDeltaUnits:d}]});
 const transport=(s,parity,id)=>{
  api.assertFluidPhaseTransportReadyV1(s);
  const f=api.stepFluidTransportSweep(s.fluid.volume.volumeFraction,s.snapshot.boundary.solid,{...g,axis:1,parity,rate:1});
  return api.reconcileFluidPhaseTransportV1(s,{revision:s.fluid.revision,volume:{...s.fluid.volume,volumeFraction:f}},
   {schemaVersion:1,source:{...source,operationId:id},expectedRevision:s.ledger.revision,resultingRevision:s.ledger.revision+1});
 };
 const frozen=api.prepareFluidPhaseSettlementV1(state,phaseReq(state,1000,"solid"));
 const blocked=transport(frozen,1,"blocked");assert.equal(blocked.ledger.liquidUnits[10],1000);assert.equal(blocked.ledger.liquidUnits[8],0);
 const melted=api.prepareFluidPhaseSettlementV1(blocked,phaseReq(blocked,-1000,"melt"));
 const drained=transport(melted,0,"drain");assert.equal(drained.ledger.liquidUnits[6],1000);assert.equal(drained.ledger.liquidUnits[8],0);
 const reopened=transport(drained,1,"reopened");assert.equal(reopened.ledger.liquidUnits[8],1000);assert.equal(reopened.ledger.liquidUnits[10],0);
 assert.equal(reopened.ledger.liquidUnits.reduce((a,b)=>a+b),2000);
 console.log(JSON.stringify({entry,casterReserve:cast.caster.reserve,indexExample:{world:worldIndex(1,1,1),fluid:fluidIndex(1,1,1)},evidence,
  transport:{blocked:blocked.ledger.liquidUnits[10],drained:drained.ledger.liquidUnits[6],reopened:reopened.ledger.liquidUnits[8]},coldReplay:"stale",purePreparation:"deterministic"},null,2));
}
