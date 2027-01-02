import {describe,it,expect} from "vitest";
import {
  createFluidBoundaryField,createFluidVoxelVolume,stepFluidTransportSweep,
  prepareFluidPhaseSettlementV1,reconcileFluidPhaseTransportV1,assertFluidPhaseTransportReadyV1,
  FluidPhasePreparationError,worldVoxelIndexToFluidIndexV1,type FluidPhaseSnapshotV1,type FluidPhaseSettlementRequestV1,
  type FluidPhaseTransportRequestV1,
} from "../src/index.js";

const grid={chunkKey:{fluidBodyId:"sealed-water",cx:1,cy:2,cz:3},sizeX:2,sizeY:3,sizeZ:2,voxelSize:.25};
const source={placementId:"water-basin",baseContentHash:"1".repeat(64),gridVersion:"grid-v1",operationId:"phase-1"};
const capacity=1000,count=12;
function setup(liquid:Record<number,number>={4:1000,6:1000},phase:Record<number,number>={},base:readonly number[]=[]):FluidPhaseSnapshotV1{
 const liquidUnits=new Uint32Array(count),phaseUnits=new Uint32Array(count),terrainSolid=new Uint8Array(count);
 for(const [i,n] of Object.entries(liquid))liquidUnits[Number(i)]=n;
 for(const [i,n] of Object.entries(phase))phaseUnits[Number(i)]=n;
 for(const i of base)terrainSolid[i]=1;
 const solid=Uint8Array.from(terrainSolid,(v,i)=>v||Number(phaseUnits[i]===capacity));
 const boundary=createFluidBoundaryField({...grid,solid,openBoundaryMask:0});
 const volume=createFluidVoxelVolume(grid);
 volume.volumeFraction.set(Float32Array.from(liquidUnits,n=>n/capacity));
 return {ledger:{schemaVersion:1,...grid,revision:0,unitsPerCell:capacity,liquidUnits,phaseUnits,terrainSolid},
  snapshot:{revision:0,boundary},fluid:{revision:0,volume}};
}
function phase(snapshot:FluidPhaseSnapshotV1,cells:FluidPhaseSettlementRequestV1["cells"],units=cells.reduce((n,c)=>n+c.phaseDeltaUnits,0),id="phase-1"):FluidPhaseSettlementRequestV1{
 const r=snapshot.ledger.revision;
 return {schemaVersion:1,source:{...source,operationId:id},expectedRevision:r,resultingRevision:r+1,phaseDeltaUnits:units,cells};
}
function transport(snapshot:FluidPhaseSnapshotV1,id="transport-1"):FluidPhaseTransportRequestV1{
 const r=snapshot.ledger.revision;return {schemaVersion:1,source:{...source,operationId:id},expectedRevision:r,resultingRevision:r+1};
}
function rejects(fn:()=>unknown,code:FluidPhasePreparationError["code"]){
 expect(fn).toThrowError(FluidPhasePreparationError);try{fn()}catch(e){expect((e as FluidPhasePreparationError).code).toBe(code);}
}

describe("finite phase settlement",()=>{
 it("preserves residual, closes only dry whole ice, and opens before melt with no material relocation",()=>{
  const a=setup(),request=phase(a,[{index:4,phaseDeltaUnits:900}]);
  const partial=prepareFluidPhaseSettlementV1(a,request);
  expect(partial.ledger.phaseUnits[4]).toBe(900);expect(partial.ledger.liquidUnits[4]).toBe(100);
  expect(partial.fluid.volume.volumeFraction[4]).toBe(Math.fround(.1));expect(partial.snapshot.boundary.solid[4]).toBe(0);
  expect(partial.dirtyCellIndices).toEqual([4]);expect(partial.phaseDeltaUnits).toBe(900);
  rejects(()=>assertFluidPhaseTransportReadyV1(partial),"partial-phase");
  const whole=prepareFluidPhaseSettlementV1(partial,phase(partial,[{index:4,phaseDeltaUnits:100}],100,"full"));
  expect(whole.ledger.phaseUnits[4]).toBe(1000);expect(whole.fluid.volume.volumeFraction[4]).toBe(0);
  expect(whole.snapshot.boundary.solid[4]).toBe(1);
  expect(whole.fluid.volume.volumeFraction[6]).toBe(1);
  expect(whole.ledger.revision).toBe(2);
  const melt=prepareFluidPhaseSettlementV1(whole,phase(whole,[{index:4,phaseDeltaUnits:-1000}],-1000,"thaw"));
  expect(melt.ledger.phaseUnits).toEqual(a.ledger.phaseUnits);expect(melt.ledger.liquidUnits).toEqual(a.ledger.liquidUnits);
  expect(melt.snapshot.boundary.solid).toEqual(a.snapshot.boundary.solid);
  expect(melt.fluid.volume.volumeFraction).toEqual(a.fluid.volume.volumeFraction);
  expect(a.ledger.liquidUnits[4]).toBe(1000);expect(a.snapshot.boundary.solid[4]).toBe(0);
  expect(prepareFluidPhaseSettlementV1(a,request)).toEqual(partial);
  rejects(()=>prepareFluidPhaseSettlementV1(partial,request),"stale-revision");
  // Caller output changes never alias base arrays or other candidates.
  partial.ledger.liquidUnits[4]=0;partial.ledger.terrainSolid[3]=1;partial.snapshot.boundary.solid[2]=1;partial.fluid.volume.volumeFraction[6]=0;
  expect(a.ledger.liquidUnits[4]).toBe(1000);expect(a.ledger.terrainSolid[3]).toBe(0);expect(a.snapshot.boundary.solid[2]).toBe(0);expect(a.fluid.volume.volumeFraction[6]).toBe(1);
 });
 it("transports under a full ice blocker only, reconciles exact integer quantities, and rejects partial or noncanonical flow",()=>{
  // Cell index = x + sx*(y + sy*z); y1 index2 is below y2 index4.
  const a=setup({2:1000,4:1000});
  const frozen=prepareFluidPhaseSettlementV1(a,phase(a,[{index:2,phaseDeltaUnits:1000}]));
  assertFluidPhaseTransportReadyV1(frozen);
  const nativeStep=(x:FluidPhaseSnapshotV1)=>stepFluidTransportSweep(x.fluid.volume.volumeFraction,x.snapshot.boundary.solid,{...grid,axis:1,parity:1,rate:1});
  const blocked=nativeStep(frozen);expect(blocked[4]).toBe(1);expect(blocked[2]).toBe(0);
  const reconciled=reconcileFluidPhaseTransportV1(frozen,{...frozen.fluid,volume:{...frozen.fluid.volume,volumeFraction:blocked}},transport(frozen));
  expect(reconciled.ledger.liquidUnits[4]).toBe(1000);expect(reconciled.ledger.phaseUnits[2]).toBe(1000);
  const thawed=prepareFluidPhaseSettlementV1(reconciled,phase(reconciled,[{index:2,phaseDeltaUnits:-1000}],-1000,"thaw"));
  // Native transport has no capacity in the reopened wet cell until the water drains.
  const down=stepFluidTransportSweep(thawed.fluid.volume.volumeFraction,thawed.snapshot.boundary.solid,{...grid,axis:1,parity:0,rate:1});
  const drained=reconcileFluidPhaseTransportV1(thawed,{...thawed.fluid,volume:{...thawed.fluid.volume,volumeFraction:down}},transport(thawed,"drain"));
  expect(drained.ledger.liquidUnits[0]).toBe(1000);expect(drained.ledger.liquidUnits[2]).toBe(0);
  const opened=nativeStep(drained);expect(opened[2]).toBe(1);expect(opened[4]).toBe(0);
  const open=reconcileFluidPhaseTransportV1(drained,{...drained.fluid,volume:{...drained.fluid.volume,volumeFraction:opened}},transport(drained,"opened"));
  expect(open.ledger.liquidUnits.reduce((n,v)=>n+v,0)).toBe(2000);expect(open.ledger.phaseUnits.reduce((n,v)=>n+v,0)).toBe(0);
  const drift=open.fluid.volume.volumeFraction.slice();drift[2]=.9999;
  rejects(()=>reconcileFluidPhaseTransportV1(open,{...open.fluid,volume:{...open.fluid.volume,volumeFraction:drift}},transport(open)),"noncanonical-transport");
  const loss=open.fluid.volume.volumeFraction.slice();loss[2]=.9;
  rejects(()=>reconcileFluidPhaseTransportV1(open,{...open.fluid,volume:{...open.fluid.volume,volumeFraction:loss}},transport(open)),"mass-conflict");
  const partial=prepareFluidPhaseSettlementV1(a,phase(a,[{index:2,phaseDeltaUnits:1}]));
  rejects(()=>reconcileFluidPhaseTransportV1(partial,partial.fluid,transport(partial)),"partial-phase");
 });
 it("fails closed on unsupported movement, unverified mass, non-phase solid or stale/cancelled revision",()=>{
  const a=setup({4:1000}, {}, [0]);
  const request=phase(a,[{index:4,phaseDeltaUnits:100}]);
  const abort=new AbortController();abort.abort();
  rejects(()=>prepareFluidPhaseSettlementV1(a,request,{signal:abort.signal}),"aborted");
  const moving=setup({4:1000});moving.fluid.volume.velocity[4*3]=.5;
  rejects(()=>prepareFluidPhaseSettlementV1(moving,request),"moving-phase");
  const foamy=setup({4:1000});foamy.fluid.volume.foam[4]=.1;
  rejects(()=>prepareFluidPhaseSettlementV1(foamy,request),"moving-phase");
  const drift=setup({4:1000});drift.fluid.volume.volumeFraction[4]=.9;
  rejects(()=>prepareFluidPhaseSettlementV1(drift,request),"ledger-mismatch");
  const missing=setup({4:1000});missing.snapshot.boundary.solid[4]=1;
  rejects(()=>prepareFluidPhaseSettlementV1(missing,request),"occupancy-conflict");
  rejects(()=>prepareFluidPhaseSettlementV1(a,phase(a,[{index:0,phaseDeltaUnits:1}])),"occupancy-conflict");
  rejects(()=>prepareFluidPhaseSettlementV1(a,phase(a,[{index:4,phaseDeltaUnits:1001}])),"mass-conflict");
  rejects(()=>prepareFluidPhaseSettlementV1(a,phase(a,[{index:4,phaseDeltaUnits:-1}])),"mass-conflict");
  rejects(()=>prepareFluidPhaseSettlementV1(a,{...request,expectedRevision:9,resultingRevision:10}),"stale-revision");
  rejects(()=>prepareFluidPhaseSettlementV1({...a,fluid:{...a.fluid,revision:2}},request),"stale-revision");
  expect(a.ledger.revision).toBe(0);expect(a.fluid.volume.volumeFraction[4]).toBe(1);
 });
});

describe("phase boundary admission and exact rollback",()=>{
 it("validates requests, ownership, sizes, revisions, ordinary typed arrays and canonical data properties",()=>{
  const a=setup(),request=phase(a,[{index:4,phaseDeltaUnits:50}]);
  const run=(x:unknown=a,r:unknown=request,signal?:unknown)=>prepareFluidPhaseSettlementV1(x as FluidPhaseSnapshotV1,r as FluidPhaseSettlementRequestV1,{signal:signal as AbortSignal});
  for(const input of [null,{...a,ledger:undefined},{...a,snapshot:{...a.snapshot,boundary:undefined}},
   {...a,ledger:{...a.ledger,revision:-1}},
   {...a,snapshot:{...a.snapshot,boundary:{...a.snapshot.boundary,sizeX:0}}},
   {...a,ledger:{...a.ledger,chunkKey:null}},
   {...a,ledger:{...a.ledger,schemaVersion:2}},
   {...a,ledger:{...a.ledger,unitsPerCell:1000001}},
   {...a,ledger:{...a.ledger,liquidUnits:new Uint32Array(1)}},
   {...a,ledger:{...a.ledger,phaseUnits:new Uint32Array(new SharedArrayBuffer(48))}},
   {...a,ledger:{...a.ledger,terrainSolid:new Uint8Array(count).fill(2)}},
   {...a,fluid:{...a.fluid,volume:{...a.fluid.volume,owner:"other"}}},
   {...a,fluid:{...a.fluid,volume:{...a.fluid.volume,pressure:new Float32Array(1)}}},
   {...a,fluid:{...a.fluid,volume:{...a.fluid.volume,temperatureKelvin:new Float32Array(count)}}},
   {...a,snapshot:{...a.snapshot,boundary:{...a.snapshot.boundary,openBoundaryMask:64}}},
   ])rejects(()=>run(input),"invalid-input");
  rejects(()=>run({...a,snapshot:{...a.snapshot,boundary:{...a.snapshot.boundary,sizeZ:129}}}),"limit-exceeded");
  rejects(()=>run({...a,ledger:{...a.ledger,sizeZ:1}}),"identity-mismatch");
  const badMass=setup({4:600},{4:500});rejects(()=>run(badMass),"mass-conflict");
  const terrainWet=setup({0:1000}, {},[0]);rejects(()=>run(terrainWet),"occupancy-conflict");
  const held=setup({4:1000},{},[0]);held.snapshot.boundary.solid[0]=0;rejects(()=>run(held),"occupancy-conflict");
  const badRequests=[null,{...request,source:undefined},{...request,extra:true},{...request,schemaVersion:0},
   {...request,resultingRevision:8},{...request,phaseDeltaUnits:NaN},{...request,cells:null},
   {...request,cells:[null]},{...request,cells:[{index:4,phaseDeltaUnits:0}]},
   {...request,cells:[{index:12,phaseDeltaUnits:50}]},{...request,cells:[{index:4,phaseDeltaUnits:-50}]},
   {...request,cells:[{index:4,phaseDeltaUnits:25},{index:4,phaseDeltaUnits:25}]},
   {...request,cells:[{index:6,phaseDeltaUnits:25},{index:4,phaseDeltaUnits:25}]},
   {...request,cells:[Object.defineProperty({index:4},"phaseDeltaUnits",{get:()=>50,enumerable:true})]},
   {...request,cells:[{unknown:1,phaseDeltaUnits:50}]},
  ];
  for(const r of badRequests)rejects(()=>run(a,r),"invalid-input");
  rejects(()=>run(a,{...request,cells:Array.from({length:4097},()=>request.cells[0])}),"limit-exceeded");
  rejects(()=>run(a,{...request,phaseDeltaUnits:51}),"mass-conflict");
  rejects(()=>run(a,request,{}),"invalid-input");
  const unexpected=new Error("unexpected boundary access");const broken={...a.snapshot.boundary};
  Object.defineProperty(broken,"solid",{get(){throw unexpected;}});
  expect(()=>run({...a,snapshot:{...a.snapshot,boundary:broken}})).toThrow(unexpected);
  expect(a.ledger.revision).toBe(0);expect(a.ledger.liquidUnits[4]).toBe(1000);
 });
 it("only reconciles a trusted exact closed-grid native transport candidate; all other inputs remain unchanged",()=>{
  const a=setup({4:1000},{2:1000},[0]),r=transport(a);
  const run=(v:unknown,request:unknown=r)=>reconcileFluidPhaseTransportV1(a,v as FluidPhaseSnapshotV1["fluid"],request as FluidPhaseTransportRequestV1);
  const opened={...a,snapshot:{...a.snapshot,boundary:{...a.snapshot.boundary,openBoundaryMask:1}}};
  rejects(()=>assertFluidPhaseTransportReadyV1(opened),"open-boundary");
  rejects(()=>reconcileFluidPhaseTransportV1(opened,opened.fluid,r),"open-boundary");
  rejects(()=>run(null),"invalid-input");rejects(()=>run({...a.fluid,revision:2}),"stale-revision");
  rejects(()=>run({...a.fluid,volume:{...a.fluid.volume,material:"lava"}}),"identity-mismatch");
  const wetSolid=a.fluid.volume.volumeFraction.slice();wetSolid[2]=1;wetSolid[4]=0;
  rejects(()=>run({...a.fluid,volume:{...a.fluid.volume,volumeFraction:wetSolid}}),"occupancy-conflict");
  rejects(()=>run({...a.fluid,volume:{...a.fluid.volume,chunkKey:{...a.fluid.volume.chunkKey,cz:10}}}),"identity-mismatch");
  const signal=new AbortController();signal.abort();
  rejects(()=>reconcileFluidPhaseTransportV1(a,a.fluid,r,{signal:signal.signal}),"aborted");
  const empty=prepareFluidPhaseSettlementV1(a,phase(a,[],0,"unchanged"));
  expect(empty.dirtyCellIndices).toEqual([]);expect(empty.ledger.revision).toBe(1);
  const same=run(a.fluid);expect(same.dirtyCellIndices).toEqual([]);
  same.ledger.terrainSolid[0]=0;same.ledger.phaseUnits[2]=0;same.fluid.volume.temperatureKelvin[4]=1;
  expect(a.ledger.terrainSolid[0]).toBe(1);expect(a.ledger.phaseUnits[2]).toBe(1000);expect(a.fluid.volume.temperatureKelvin[4]).not.toBe(1);
 });
});

it("maps every non-cubic world x,z,y cell to native fluid x,y,z without aliasing",()=>{
 const dims={sizeX:2,sizeY:3,sizeZ:4},all=[];
 for(let y=0;y<3;y++)for(let z=0;z<4;z++)for(let x=0;x<2;x++){
  const world=x+2*(z+4*y),fluid=x+2*(y+3*z);
  expect(worldVoxelIndexToFluidIndexV1(world,dims)).toBe(fluid);all.push(fluid);
 }
 expect(new Set(all).size).toBe(24);
 rejects(()=>worldVoxelIndexToFluidIndexV1(-1,dims),"invalid-input");
 rejects(()=>worldVoxelIndexToFluidIndexV1(24,dims),"invalid-input");
 rejects(()=>worldVoxelIndexToFluidIndexV1(0.5,dims),"invalid-input");
 rejects(()=>worldVoxelIndexToFluidIndexV1(0,{...dims,sizeX:0}),"invalid-input");
 rejects(()=>worldVoxelIndexToFluidIndexV1(0,{...dims,sizeX:129}),"limit-exceeded");
 rejects(()=>worldVoxelIndexToFluidIndexV1(0,null as unknown as typeof dims),"invalid-input");
});
