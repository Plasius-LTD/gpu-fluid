import { describe, expect, it } from "vitest";
import {
  createFluidBoundaryEditorV1, createFluidBoundaryField, createFluidVoxelVolume,
  stepFluidTransportSweep, FluidBoundaryTransitionError,
  type FluidBoundaryDeltaV1, type FluidBoundaryVolumeSnapshotV1,
} from "../src/index.js";

const grid = {chunkKey:{fluidBodyId:"river",cx:0,cy:0,cz:0},sizeX:3,sizeY:2,sizeZ:1,voxelSize:.5};
const source = {placementId:"block-1",baseContentHash:"a".repeat(64),gridVersion:"grid-v1",operationId:"place-1"};
const delta = (expectedRevision:number,cells:FluidBoundaryDeltaV1["cells"],operationId="place-1"):FluidBoundaryDeltaV1 => ({
  schemaVersion:1,...grid,source:{...source,operationId},expectedRevision,resultingRevision:expectedRevision+1,cells,
});
const setup = (fractions:readonly number[]=[0,0,0,0,1,0],solid = new Uint8Array(6))=>{
  const boundary=createFluidBoundaryField({...grid,solid});
  const volume=createFluidVoxelVolume(grid);
  volume.volumeFraction.set(fractions);
  return {boundary,volume,editor:createFluidBoundaryEditorV1(boundary,0)};
};
const step = (snapshot:FluidBoundaryVolumeSnapshotV1,solid:Uint8Array) => stepFluidTransportSweep(snapshot.volume.volumeFraction,solid,{...grid,axis:1,parity:0,rate:1});
const expectCode = (fn:()=>unknown,code:FluidBoundaryTransitionError["code"]) => {
  try {fn();throw new Error("expected rejection");}
  catch(e){expect(e).toBeInstanceOf(FluidBoundaryTransitionError);expect((e as FluidBoundaryTransitionError).code).toBe(code);}
};

describe("revisioned authoritative fluid collision edits",()=>{
  it("actually blocks water flow when placing a dry barrier, then opens the path when removed",()=>{
    const {boundary,volume,editor}=setup();
    const original=step({revision:0,volume},boundary.solid);
    expect(original).toEqual(new Float32Array([0,1,0,0,0,0]));
    const placed=editor.apply(delta(0,[{index:1,expectedSolid:0,resultingSolid:1}]),{revision:0,volume});
    expect(placed.status).toBe("applied");
    expect(placed.dirtyBounds).toEqual({min:[1,0,0],max:[2,1,1]});
    expect(placed.snapshot.boundary.solid).toEqual(new Uint8Array([0,1,0,0,0,0]));
    expect(placed.fluid.volume.volumeFraction).toEqual(volume.volumeFraction);
    expect(step(placed.fluid,placed.snapshot.boundary.solid)).toEqual(volume.volumeFraction);
    expect(boundary.solid).toEqual(new Uint8Array(6));
    const removed=editor.apply(delta(1,[{index:1,expectedSolid:1,resultingSolid:0}],"remove-1"),placed.fluid);
    expect(step(removed.fluid,removed.snapshot.boundary.solid)).toEqual(original);
    expect(removed.snapshot.revision).toBe(2);
  });
  it("relocates an intact wet cell only to an adjacent open dry cell, conserving every fraction bit",()=>{
    const {volume,editor}=setup([.125,0,0,0,.7,0]);
    volume.pressure[4]=.23;volume.velocity.set([1,2,3],12);volume.temperatureKelvin[4]=310;volume.foam[4]=.42;
    const moved=editor.apply(delta(0,[{index:4,expectedSolid:0,resultingSolid:1,relocateTo:5}]),{revision:0,volume});
    expect(moved.dirtyBounds).toEqual({min:[1,1,0],max:[3,2,1]});
    expect(moved.displacedCells).toBe(1);
    const after=moved.fluid.volume;
    expect(new Uint32Array(after.volumeFraction.buffer)[5]).toBe(new Uint32Array(volume.volumeFraction.buffer)[4]);
    expect(after.volumeFraction[4]).toBe(0);
    expect(after.volumeFraction.reduce((a,b)=>a+b,0)).toBe(volume.volumeFraction.reduce((a,b)=>a+b,0));
    expect(after.pressure[5]).toBe(volume.pressure[4]);
    expect(after.velocity.slice(15,18)).toEqual(volume.velocity.slice(12,15));
    expect(after.temperatureKelvin[5]).toBe(310);expect(after.foam[5]).toBe(volume.foam[4]);
    expect(after.pressure[4]).toBe(0);expect(after.velocity.slice(12,15)).toEqual(new Float32Array(3));expect(after.foam[4]).toBe(0);
    expect(moved.snapshot.boundary.solid[4]).toBe(1);
    expect(volume.volumeFraction[4]).toBeGreaterThan(0);
  });
  it("refuses unsafe placement atomically and keeps all fields and revision unchanged",()=>{
    const {volume,editor}=setup([0,.5,0,0,1,.25]);
    const before=editor.getSnapshot();
    const invalid:FluidBoundaryDeltaV1["cells"][]=[
      [{index:4,expectedSolid:0,resultingSolid:1}], // wet without relocation
      [{index:4,expectedSolid:0,resultingSolid:1,relocateTo:5}], // occupied destination
      [{index:4,expectedSolid:0,resultingSolid:1,relocateTo:0}], // diagonal
      [{index:1,expectedSolid:0,resultingSolid:1,relocateTo:2},{index:2,expectedSolid:0,resultingSolid:1}], // destination becomes solid
      [{index:1,expectedSolid:0,resultingSolid:1,relocateTo:0},{index:4,expectedSolid:0,resultingSolid:1,relocateTo:0}], // no teleport
    ];
    for(const cells of invalid) expectCode(()=>editor.apply(delta(0,cells),{revision:0,volume}),"blocked-placement");
    expect(editor.getSnapshot()).toEqual(before);expect(volume.volumeFraction).toEqual(new Float32Array([0,.5,0,0,1,.25]));
    // With two neighbouring wet cells, both cannot claim the same dry cell.
    const second=setup([0,.5,0,0,0,.25]);
    expectCode(()=>second.editor.apply(delta(0,[
      {index:1,expectedSolid:0,resultingSolid:1,relocateTo:4},
      {index:5,expectedSolid:0,resultingSolid:1,relocateTo:4},
    ]),{revision:0,volume:second.volume}),"blocked-placement");
  });
  it("exact replay is idempotent, conflicting operation or stale volume/revision cannot mutate state",()=>{
    const {editor,volume}=setup();
    const request=delta(0,[{index:1,expectedSolid:0,resultingSolid:1}]);
    const result=editor.apply(request,{revision:0,volume});
    expectCode(()=>editor.apply(request,{revision:0,volume}),"stale-revision");
    const replay=editor.apply(request,result.fluid);
    expect(replay.status).toBe("replayed");expect(replay.dirtyBounds).toBeNull();expect(replay.displacedCells).toBe(0);
    expect(replay.snapshot).toEqual(result.snapshot);
    expectCode(()=>editor.apply({...request,cells:[{index:2,expectedSolid:0,resultingSolid:1}]},result.fluid),"conflicting-operation");
    expectCode(()=>editor.apply(delta(1,[]),result.fluid),"conflicting-operation");
    const noChange=editor.apply(delta(1,[],"overlap-2"),result.fluid);
    expect(noChange.snapshot.revision).toBe(2);expect(noChange.dirtyBounds).toBeNull();
    expect(noChange.snapshot.boundary.solid).toEqual(result.snapshot.boundary.solid);
    expectCode(()=>editor.apply(request,noChange.fluid),"stale-revision");
    // Returned arrays and input arrays cannot mutate editor-owned occupancy.
    noChange.snapshot.boundary.solid[0]=1;result.snapshot.boundary.solid[2]=1;
    expect(editor.getSnapshot().boundary.solid).toEqual(new Uint8Array([0,1,0,0,0,0]));
  });
  it("rejects invalid/missing/noncanonical inputs, mismatched grids, prior wet solid and cancellation",()=>{
    const {volume,editor}=setup();
    const apply=(d:FluidBoundaryDeltaV1,v=volume)=>editor.apply(d,{revision:0,volume:v});
    const a=delta(0,[]);
    const invalid=[
      {...a,schemaVersion:2},
      {...a,resultingRevision:2},
      {...a,expectedRevision:-1},
      {...a,source:{...source,baseContentHash:"A".repeat(64)}},
      {...a,source:{...source,operationId:"http://private"}},
      {...a,cells:undefined},
      {...a,cells:[{index:0,expectedSolid:0,resultingSolid:2}]},
      {...a,cells:[{index:0,expectedSolid:0,resultingSolid:0}]},
      {...a,cells:[{index:6,expectedSolid:0,resultingSolid:1}]},
      {...a,cells:[{index:1,expectedSolid:0,resultingSolid:1},{index:1,expectedSolid:0,resultingSolid:1}]},
      {...a,cells:[{index:2,expectedSolid:0,resultingSolid:1},{index:1,expectedSolid:0,resultingSolid:1}]},
      {...a,cells:[{index:1,expectedSolid:0,resultingSolid:1,relocateTo:8}]},
    ];
    for(const d of invalid) expectCode(()=>apply(d as FluidBoundaryDeltaV1),"invalid-input");
    expectCode(()=>apply({...a,chunkKey:{...grid.chunkKey,cx:1}}),"identity-mismatch");
    expectCode(()=>apply({...a,voxelSize:1}),"identity-mismatch");
    expectCode(()=>apply(delta(0,[{index:0,expectedSolid:1,resultingSolid:0}])),"occupancy-conflict");
    expectCode(()=>apply(a,{...volume,foam:new Float32Array(1)}),"invalid-input");
    expectCode(()=>apply(a,{...volume,pressure:new Float32Array(6).fill(NaN)}),"invalid-input");
    expectCode(()=>apply(a,{...volume,chunkKey:{...volume.chunkKey,cy:2}}),"identity-mismatch");
    const wet=setup([0,0,0,0,1,0],new Uint8Array([0,0,0,0,1,0]));
    expectCode(()=>wet.editor.apply(a,{revision:0,volume:wet.volume}),"invalid-input");
    const signal=new AbortController();signal.abort();
    expectCode(()=>editor.apply(a,{revision:0,volume},{signal:signal.signal}),"aborted");
    expect(editor.getSnapshot().revision).toBe(0);
  });
});

describe("boundary limits and isolation",()=>{
  it("rejects unsupported cells, missing grid state, oversized changes, shared or invalid arrays and malformed metadata",()=>{
    const {boundary,volume,editor}=setup();
    expectCode(()=>createFluidBoundaryEditorV1({...boundary,sizeX:129},0),"limit-exceeded");
    expectCode(()=>createFluidBoundaryEditorV1({...boundary,sizeX:0},0),"invalid-input");
    expectCode(()=>createFluidBoundaryEditorV1({...boundary,solid:new Uint8Array(6).fill(2)},0),"invalid-input");
    expectCode(()=>createFluidBoundaryEditorV1({...boundary,openBoundaryMask:64},0),"invalid-input");
    expectCode(()=>createFluidBoundaryEditorV1(boundary,-1),"invalid-input");
    expectCode(()=>createFluidBoundaryEditorV1({...boundary,solid:new Uint8Array(new SharedArrayBuffer(6))},0),"invalid-input");
    expectCode(()=>editor.apply(delta(0,Array(4097).fill({index:0,expectedSolid:0,resultingSolid:1})),{revision:0,volume}),"limit-exceeded");
    const a=delta(0,[]);
    const malicious={...a,get source():FluidBoundaryDeltaV1["source"]{throw new Error("not a data field");}};
    expectCode(()=>editor.apply(malicious,{revision:0,volume}),"invalid-input");
    expectCode(()=>editor.apply({...a,source:{...source,providerUrl:"https://private.invalid"}} as FluidBoundaryDeltaV1,{revision:0,volume}),"invalid-input");
    expectCode(()=>editor.apply({...a,chunkKey:{...grid.chunkKey,fluidBodyId:"other"}},{revision:0,volume}),"identity-mismatch");
    expectCode(()=>editor.apply(a,{revision:0,volume:{...volume,velocity:new Float32Array(new SharedArrayBuffer(18*4))}}),"invalid-input");
    expectCode(()=>editor.apply(a,{revision:0,volume:{...volume,volumeFraction:new Float32Array(6).fill(1.1)}}),"invalid-input");
    expectCode(()=>editor.apply(a,{revision:0,volume:{...volume,foam:new Float32Array(6).fill(-.1)}}),"invalid-input");
    expectCode(()=>editor.apply(a,{revision:0,volume:{...volume,temperatureKelvin:new Float32Array(6)}}),"invalid-input");
    expectCode(()=>editor.apply(a,{revision:0,volume},{signal:{} as AbortSignal}),"invalid-input");
    expect(editor.getSnapshot().revision).toBe(0);
  });
  it("removing an existing solid cell does not inject water; a dry neighbour already blocked by terrain cannot receive wet fluid",()=>{
    const {editor,volume}=setup([0,0,0,0,1,0],new Uint8Array([0,0,0,0,0,1]));
    expectCode(()=>editor.apply(delta(0,[{index:4,expectedSolid:0,resultingSolid:1,relocateTo:5}]),{revision:0,volume}),"blocked-placement");
    const result=editor.apply(delta(0,[{index:5,expectedSolid:1,resultingSolid:0}]),{revision:0,volume});
    expect(result.fluid.volume.volumeFraction).toEqual(volume.volumeFraction);
    expect(result.volumeFractionDelta).toBe(0);
    const originalState=result.fluid.volume.volumeFraction.slice();
    result.fluid.volume.volumeFraction[0]=.6;
    expect(volume.volumeFraction).toEqual(originalState);
  });
});

it("preserves subnormal and full fraction bits through multiple distinct wet-cell moves and returns audit-safe identity",()=>{
  const {editor,volume}=setup([0,1,0,0,0,Math.fround(2**-149)]);
  const request=delta(0,[
    {index:1,expectedSolid:0,resultingSolid:1,relocateTo:0},
    {index:5,expectedSolid:0,resultingSolid:1,relocateTo:4},
  ]);
  const result=editor.apply(request,{revision:0,volume});
  expect(result.displacedCells).toBe(2);
  expect(result.source).toEqual(request.source);
  expect(result.source).not.toBe(request.source);
  expect(result.dirtyBounds).toEqual({min:[0,0,0],max:[3,2,1]});
  const bits=new Uint32Array(result.fluid.volume.volumeFraction.buffer);
  expect([...bits]).toEqual([0x3f800000,0,0,0,1,0]);
  expect(result.volumeFractionDelta).toBe(0);
});

it("takes independent ownership of a Buffer-backed initial boundary mask",()=>{
  const {boundary}=setup();
  const callerMask=Buffer.from([0,1,0,0,0,0]);
  const editor=createFluidBoundaryEditorV1({...boundary,solid:callerMask},0);
  callerMask[1]=0;
  expect(editor.getSnapshot().boundary.solid).toEqual(new Uint8Array([0,1,0,0,0,0]));
});
it("returned masks from a Buffer-backed boundary cannot mutate editor or caller occupancy",()=>{
  const {boundary,volume}=setup();
  const callerMask=Buffer.from([0,1,0,0,0,0]);
  const editor=createFluidBoundaryEditorV1({...boundary,solid:callerMask},0);
  const escaped=editor.getSnapshot().boundary.solid;
  escaped[0]=1;
  expect([...editor.getSnapshot().boundary.solid]).toEqual([0,1,0,0,0,0]);
  expect([...callerMask]).toEqual([0,1,0,0,0,0]);
  const result=editor.apply(delta(0,[{index:1,expectedSolid:1,resultingSolid:0}]),{revision:0,volume});
  result.snapshot.boundary.solid[0]=1;
  expect([...editor.getSnapshot().boundary.solid]).toEqual([0,0,0,0,0,0]);
  expect([...callerMask]).toEqual([0,1,0,0,0,0]);
});
