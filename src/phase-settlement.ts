import {
  createFluidBoundaryEditorV1, FluidBoundaryTransitionError,
  type FluidBoundaryCellChangeV1, type FluidBoundaryDeltaV1,
  type FluidBoundaryPlacementSourceV1, type FluidBoundarySnapshotV1,
  type FluidBoundaryVolumeSnapshotV1,
} from "./boundary-transition.js";
import { fluidMaterialKinds, type FluidBoundaryField, type FluidSimulationChunkKey, type FluidVoxelVolume } from "./types.js";

interface PhaseGrid {
  readonly chunkKey: Readonly<FluidSimulationChunkKey>;
  readonly sizeX: number;
  readonly sizeY: number;
  readonly sizeZ: number;
  readonly voxelSize: number;
}
/** Host-owned integer quantities in native fluid order x + sx*(y + sy*z).
 * The terrain mask excludes the solid phase owned by this ledger. */
export interface FluidPhaseLedgerV1 extends PhaseGrid {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly unitsPerCell: number;
  readonly liquidUnits: Uint32Array;
  readonly phaseUnits: Uint32Array;
  readonly terrainSolid: Uint8Array;
}
export interface FluidPhaseSnapshotV1 {
  readonly ledger: FluidPhaseLedgerV1;
  readonly snapshot: FluidBoundarySnapshotV1;
  readonly fluid: FluidBoundaryVolumeSnapshotV1;
}
/** Signed host-reviewed conversion, not a spell, rate or permission. Positive
 * turns local liquid into solid phase; negative returns phase to liquid. */
export interface FluidPhaseCellConversionV1 {
  readonly index: number;
  readonly phaseDeltaUnits: number;
}
export interface FluidPhaseTransportRequestV1 {
  readonly schemaVersion: 1;
  readonly source: FluidBoundaryPlacementSourceV1;
  readonly expectedRevision: number;
  readonly resultingRevision: number;
}
export interface FluidPhaseSettlementRequestV1 extends FluidPhaseTransportRequestV1 {
  readonly phaseDeltaUnits: number;
  /** Strictly ascending; all nonzero entries have the aggregate sign. */
  readonly cells: readonly FluidPhaseCellConversionV1[];
}
export interface FluidPhasePreparationV1 extends FluidPhaseSnapshotV1 {
  readonly source: FluidBoundaryPlacementSourceV1;
  readonly phaseDeltaUnits: number;
  /** Sorted cells whose integer phase or liquid quantity changed. */
  readonly dirtyCellIndices: readonly number[];
}
export type FluidPhasePreparationErrorCode = FluidBoundaryTransitionError["code"]
  | "ledger-mismatch" | "mass-conflict" | "moving-phase" | "partial-phase"
  | "noncanonical-transport" | "open-boundary";
export class FluidPhasePreparationError extends Error {
  constructor(public readonly code:FluidPhasePreparationErrorCode){
    super(`Fluid phase preparation rejected: ${code}`);
    this.name="FluidPhasePreparationError";
  }
}
const MAX_CELL_UNITS=1_000_000; // representable without ambiguous float32 integer reconstruction
const MAX_CONVERSIONS=4096;
const MAX_AXIS=128;
/** World-generator VoxelChunk x,z,y storage -> native fluid x,y,z storage.
 * Coordinates and grid are unchanged. Apply to every scalar (or vector tuple),
 * never reinterpret the raw world buffer as a fluid buffer. */
export function worldVoxelIndexToFluidIndexV1(index:number,grid:Pick<PhaseGrid,"sizeX"|"sizeY"|"sizeZ">):number{
  if(!record(grid)||![grid.sizeX,grid.sizeY,grid.sizeZ].every(v=>Number.isSafeInteger(v)&&v>0))fail("invalid-input");
  const {sizeX:x,sizeY:y,sizeZ:z}=grid;
  if([x,y,z].some(v=>v>MAX_AXIS))fail("limit-exceeded");
  if(!Number.isSafeInteger(index)||index<0||index>=x*y*z)fail("invalid-input");
  return index%x+x*(Math.floor(index/(x*z))+y*(Math.floor(index/x)%z));
}
function fail(code:FluidPhasePreparationErrorCode):never {throw new FluidPhasePreparationError(code);}
function record(value:unknown):value is Record<string,unknown>{
  return value!==null&&typeof value==="object"&&!Array.isArray(value);
}
function exactKeys(value:unknown,keys:readonly string[]):boolean{
  if(!record(value))return false;
  return Reflect.ownKeys(value).length===keys.length&&keys.every(k=>{
    const field=Object.getOwnPropertyDescriptor(value,k);
    return field!==undefined&&Object.hasOwn(field,"value");
  });
}
function revision(n:unknown):n is number{return typeof n==="number"&&Number.isSafeInteger(n)&&n>=0;}
function checkAbort(signal:AbortSignal|undefined):void{
  if(signal!==undefined&&(!signal||typeof signal.aborted!=="boolean"||typeof signal.addEventListener!=="function"||
    typeof signal.removeEventListener!=="function"))fail("invalid-input");
  if(signal?.aborted)fail("aborted");
}
function sameGrid(a:PhaseGrid,b:PhaseGrid):void{
  if(!record(a)||!record(a.chunkKey))fail("invalid-input");
  if(a.sizeX!==b.sizeX||a.sizeY!==b.sizeY||a.sizeZ!==b.sizeZ||a.voxelSize!==b.voxelSize||
    a.chunkKey.fluidBodyId!==b.chunkKey.fluidBodyId||a.chunkKey.cx!==b.chunkKey.cx||
    a.chunkKey.cy!==b.chunkKey.cy||a.chunkKey.cz!==b.chunkKey.cz)fail("identity-mismatch");
}
function copyGrid(g:PhaseGrid):PhaseGrid{
  return {chunkKey:{fluidBodyId:g.chunkKey.fluidBodyId,cx:g.chunkKey.cx,cy:g.chunkKey.cy,cz:g.chunkKey.cz},
    sizeX:g.sizeX,sizeY:g.sizeY,sizeZ:g.sizeZ,voxelSize:g.voxelSize};
}
function editorCall<T>(call:()=>T):T{
  try{return call();}
  catch(e){
    if(!(e instanceof FluidBoundaryTransitionError))throw e;
    fail(e.code);
  }
}
function volumeFields(v:FluidVoxelVolume,b:FluidBoundaryField,count:number):void{
  sameGrid(v,b);
  if(v.schemaVersion!==1||v.owner!=="fluid"||!fluidMaterialKinds.includes(v.material))fail("invalid-input");
  const fields=[[v.volumeFraction,count],[v.pressure,count],[v.velocity,count*3],
    [v.temperatureKelvin,count],[v.foam,count]] as const;
  for(const [arr,len] of fields)
    if(!(arr instanceof Float32Array)||!(arr.buffer instanceof ArrayBuffer)||arr.length!==len||!arr.every(Number.isFinite))fail("invalid-input");
  for(let i=0;i<count;i++){
    if(v.volumeFraction[i]!<0||v.volumeFraction[i]!>1||v.temperatureKelvin[i]!<=0||v.foam[i]!<0||v.foam[i]!>1)fail("invalid-input");
  }
}
/** Existing boundary editor owns grid/occupancy input validation. Phase ledger
 * adds the stronger ownership invariant that an ice closure never erases an
 * unrelated collider, and the liquid fraction is the ledger's exact projection. */
function validate(input:FluidPhaseSnapshotV1){
  if(!record(input)||!record(input.ledger)||!record(input.snapshot)||!record(input.fluid))fail("invalid-input");
  const {ledger,snapshot,fluid}=input;
  const {boundary}=snapshot;
  if(!record(boundary))fail("invalid-input");
  if(!revision(ledger.revision)||!revision(snapshot.revision)||!revision(fluid.revision))fail("invalid-input");
  if(ledger.revision!==snapshot.revision||ledger.revision!==fluid.revision)fail("stale-revision");
  // Bound count before any array access/acquisition.
  if(![boundary.sizeX,boundary.sizeY,boundary.sizeZ].every(v=>Number.isSafeInteger(v)&&v>0))fail("invalid-input");
  if([boundary.sizeX,boundary.sizeY,boundary.sizeZ].some(v=>v>MAX_AXIS))fail("limit-exceeded");
  const count=boundary.sizeX*boundary.sizeY*boundary.sizeZ;
  const editor=editorCall(()=>createFluidBoundaryEditorV1(boundary,snapshot.revision));
  sameGrid(ledger,boundary);
  if(!exactKeys(ledger,["schemaVersion","revision","chunkKey","sizeX","sizeY","sizeZ","voxelSize","unitsPerCell","liquidUnits","phaseUnits","terrainSolid"])||
    ledger.schemaVersion!==1||!Number.isSafeInteger(ledger.unitsPerCell)||ledger.unitsPerCell<1||ledger.unitsPerCell>MAX_CELL_UNITS||
    !(ledger.liquidUnits instanceof Uint32Array)||!(ledger.phaseUnits instanceof Uint32Array)||!(ledger.terrainSolid instanceof Uint8Array)||
    ![ledger.liquidUnits,ledger.phaseUnits,ledger.terrainSolid].every(a=>a.buffer instanceof ArrayBuffer&&a.length===count))fail("invalid-input");
  volumeFields(fluid.volume,boundary,count);
  const capacity=ledger.unitsPerCell;
  for(let i=0;i<count;i++){
    const l=ledger.liquidUnits[i]!,p=ledger.phaseUnits[i]!,t=ledger.terrainSolid[i]!;
    if(t!==0&&t!==1)fail("invalid-input");
    if(l+p>capacity)fail("mass-conflict");
    if((t===1&&(l!==0||p!==0))||boundary.solid[i]!==Number(t===1||p===capacity))fail("occupancy-conflict");
    if(fluid.volume.volumeFraction[i]!==Math.fround(l/capacity))fail("ledger-mismatch");
  }
  return {count,capacity,editor};
}
function validRequest(request:FluidPhaseTransportRequestV1,current:number,conversion:boolean):void{
  const keys=["schemaVersion","source","expectedRevision","resultingRevision"];
  if(conversion)keys.push("phaseDeltaUnits","cells");
  if(!exactKeys(request,keys)||request.schemaVersion!==1||!revision(request.expectedRevision)||!revision(request.resultingRevision)||
    request.resultingRevision!==request.expectedRevision+1)fail("invalid-input");
  if(request.expectedRevision!==current)fail("stale-revision");
}
function boundaryDelta(input:FluidPhaseSnapshotV1,request:FluidPhaseTransportRequestV1,cells:readonly FluidBoundaryCellChangeV1[]):FluidBoundaryDeltaV1{
  return {schemaVersion:1,...copyGrid(input.snapshot.boundary),source:request.source,expectedRevision:request.expectedRevision,resultingRevision:request.resultingRevision,cells};
}
function copyVolume(v:FluidVoxelVolume):FluidVoxelVolume{
  return {schemaVersion:1,owner:"fluid",...copyGrid(v),material:v.material,
    volumeFraction:new Float32Array(v.volumeFraction),pressure:new Float32Array(v.pressure),velocity:new Float32Array(v.velocity),
    temperatureKelvin:new Float32Array(v.temperatureKelvin),foam:new Float32Array(v.foam)};
}
function nextLedger(input:FluidPhaseSnapshotV1,request:FluidPhaseTransportRequestV1,liquidUnits:Uint32Array,phaseUnits:Uint32Array):FluidPhaseLedgerV1{
  return {schemaVersion:1,...copyGrid(input.ledger),revision:request.resultingRevision,unitsPerCell:input.ledger.unitsPerCell,
    liquidUnits,phaseUnits,terrainSolid:new Uint8Array(input.ledger.terrainSolid)};
}
function requireClosedTransport(input:FluidPhaseSnapshotV1):void{
  if(input.snapshot.boundary.openBoundaryMask!==0)fail("open-boundary");
  const ledger=input.ledger;
  if(ledger.phaseUnits.some(n=>n!==0&&n!==ledger.unitsPerCell))fail("partial-phase");
}
/** Pure preparation: only a trusted host may decide conversion and commit the
 * returned ledger, native boundary and liquid volume atomically by revision.
 * No storage or idempotency store. Reprepare from same base for replay. */
export function prepareFluidPhaseSettlementV1(input:FluidPhaseSnapshotV1,request:FluidPhaseSettlementRequestV1,options:{readonly signal?:AbortSignal}={}):FluidPhasePreparationV1{
  checkAbort(options.signal);
  const {count,capacity,editor}=validate(input);
  validRequest(request,input.ledger.revision,true);
  if(!Number.isSafeInteger(request.phaseDeltaUnits)||!Array.isArray(request.cells))fail("invalid-input");
  if(request.cells.length>MAX_CONVERSIONS)fail("limit-exceeded");
  const liquid=new Uint32Array(input.ledger.liquidUnits),phase=new Uint32Array(input.ledger.phaseUnits),volume=copyVolume(input.fluid.volume);
  const boundaryCells:FluidBoundaryCellChangeV1[]=[],dirty:number[]=[];
  let prev=-1,sum=0;
  for(const cell of request.cells){
    if(!exactKeys(cell,["index","phaseDeltaUnits"])||!Number.isSafeInteger(cell.index)||cell.index<=prev||cell.index>=count||
      !Number.isSafeInteger(cell.phaseDeltaUnits)||cell.phaseDeltaUnits===0||Math.sign(cell.phaseDeltaUnits)!==Math.sign(request.phaseDeltaUnits))fail("invalid-input");
    const {index,phaseDeltaUnits:delta}=cell;
    prev=index;sum+=delta;
    if(input.ledger.terrainSolid[index]===1)fail("occupancy-conflict");
    // This module does not infer phase momentum, entrainment or latent heat.
    if(volume.velocity[index*3]!==0||volume.velocity[index*3+1]!==0||volume.velocity[index*3+2]!==0||volume.foam[index]!==0)fail("moving-phase");
    const oldPhase=phase[index]!,newPhase=oldPhase+delta,newLiquid=liquid[index]!-delta;
    if(newPhase<0||newPhase>capacity||newLiquid<0||newLiquid>capacity)fail("mass-conflict");
    const before=oldPhase===capacity?1:0,after=newPhase===capacity?1:0;
    if(before!==after)boundaryCells.push({index,expectedSolid:before,resultingSolid:after});
    phase[index]=newPhase;liquid[index]=newLiquid;
    // Convert liquid into ledger-owned solid phase before closing its collider.
    // Melt additions are deliberately deferred until AFTER opening.
    if(delta>0)volume.volumeFraction[index]=newLiquid/capacity;
    volume.pressure[index]=0; // derived pressure must be recomputed by host solver
    dirty.push(index);
  }
  if(sum!==request.phaseDeltaUnits)fail("mass-conflict");
  const result=editorCall(()=>editor.apply(boundaryDelta(input,request,boundaryCells),{revision:input.fluid.revision,volume},options));
  for(const index of dirty)result.fluid.volume.volumeFraction[index]=liquid[index]!/capacity;
  checkAbort(options.signal);
  return {source:result.source,phaseDeltaUnits:sum,dirtyCellIndices:dirty,
    ledger:nextLedger(input,request,liquid,phase),snapshot:result.snapshot,fluid:result.fluid};
}
/** The current transport kernel knows binary blockers, not partial-solid
 * capacity. Do not dispatch transport for this grid while such residual exists. */
export function assertFluidPhaseTransportReadyV1(input:FluidPhaseSnapshotV1):void{
  validate(input);requireClosedTransport(input);
}
/** Prepare a trusted, already-executed closed-grid transport result for host
 * CAS only if the integer ledger reconstructs exactly. No partial-solid flow,
 * no external sources/sinks, no teleport/transport algorithm or float rounding
 * to invent mass. Host must validate transport execution and scope separately. */
export function reconcileFluidPhaseTransportV1(input:FluidPhaseSnapshotV1,transported:FluidBoundaryVolumeSnapshotV1,request:FluidPhaseTransportRequestV1,options:{readonly signal?:AbortSignal}={}):FluidPhasePreparationV1{
  checkAbort(options.signal);
  const {count,capacity,editor}=validate(input);
  validRequest(request,input.ledger.revision,false);requireClosedTransport(input);
  if(!record(transported)||!revision(transported.revision))fail("invalid-input");
  if(transported.revision!==input.ledger.revision)fail("stale-revision");
  const volume=transported.volume,boundary=input.snapshot.boundary;
  volumeFields(volume,boundary,count);
  if(volume.material!==input.fluid.volume.material)fail("identity-mismatch");
  const next=new Uint32Array(count),dirty:number[]=[];
  let previousTotal=0,nextTotal=0;
  for(let i=0;i<count;i++){
    const fraction=volume.volumeFraction[i]!,units=Math.round(fraction*capacity);
    if(Math.fround(units/capacity)!==fraction)fail("noncanonical-transport");
    if(boundary.solid[i]===1&&units!==0)fail("occupancy-conflict");
    const prior=input.ledger.liquidUnits[i]!;
    previousTotal+=prior;nextTotal+=units;next[i]=units;
    if(prior!==units)dirty.push(i);
  }
  if(previousTotal!==nextTotal)fail("mass-conflict");
  const result=editorCall(()=>editor.apply(boundaryDelta(input,request,[]),transported,options));
  checkAbort(options.signal);
  return {source:result.source,phaseDeltaUnits:0,dirtyCellIndices:dirty,
    ledger:nextLedger(input,request,next,new Uint32Array(input.ledger.phaseUnits)),snapshot:result.snapshot,fluid:result.fluid};
}
