import { fluidMaterialKinds, type FluidBoundaryField, type FluidSimulationChunkKey, type FluidVoxelVolume } from "./types.js";

type BoundaryBit = 0 | 1;
type Vec3 = readonly [number,number,number];
interface FluidGridV1 {
  readonly chunkKey: Readonly<FluidSimulationChunkKey>;
  readonly sizeX: number;
  readonly sizeY: number;
  readonly sizeZ: number;
  readonly voxelSize: number;
}

/** Bounded provenance from the trusted host's verified PVOX collision projection.
 * This is not a catalog asset, a PVOX decoder or an authorization decision.
 */
export interface FluidBoundaryPlacementSourceV1 {
  readonly placementId: string;
  readonly baseContentHash: string;
  readonly gridVersion: string;
  readonly operationId: string;
}
export interface FluidBoundaryCellChangeV1 {
  readonly index: number;
  readonly expectedSolid: BoundaryBit;
  readonly resultingSolid: BoundaryBit;
  /** Explicitly move an entire wet cell to a six-neighbour currently dry open cell. */
  readonly relocateTo?: number;
}
export interface FluidBoundaryDeltaV1 extends FluidGridV1 {
  readonly schemaVersion: 1;
  readonly source: FluidBoundaryPlacementSourceV1;
  /** Aggregate authoritative collision revision, not a placement's journal revision. */
  readonly expectedRevision: number;
  readonly resultingRevision: number;
  /** Strictly increasing cell indices; empty is a valid unchanged aggregate projection. */
  readonly cells: readonly FluidBoundaryCellChangeV1[];
}
export interface FluidBoundarySnapshotV1 {
  readonly revision: number;
  readonly boundary: FluidBoundaryField;
}
export interface FluidBoundaryVolumeSnapshotV1 {
  readonly revision: number;
  readonly volume: FluidVoxelVolume;
}
export interface FluidBoundaryTransitionResultV1 {
  readonly status: "applied" | "replayed";
  /** Safe correlation fields only; no provider or asset bytes. */
  readonly source: FluidBoundaryPlacementSourceV1;
  readonly snapshot: FluidBoundarySnapshotV1;
  readonly fluid: FluidBoundaryVolumeSnapshotV1;
  /** Grid coordinates, inclusive minimum and exclusive maximum including relocation targets. */
  readonly dirtyBounds: Readonly<{min:Vec3;max:Vec3}> | null;
  readonly displacedCells: number;
  /** Exact: each wet source fraction is copied bit-for-bit, not summed/rounded. */
  readonly volumeFractionDelta: 0;
}
export type FluidBoundaryTransitionErrorCode =
  | "invalid-input" | "identity-mismatch" | "stale-revision" | "occupancy-conflict"
  | "conflicting-operation" | "blocked-placement" | "limit-exceeded" | "aborted";
export class FluidBoundaryTransitionError extends Error {
  constructor(public readonly code: FluidBoundaryTransitionErrorCode) {
    super(`Fluid boundary transition rejected: ${code}`);
    this.name = "FluidBoundaryTransitionError";
  }
}
export interface FluidBoundaryEditorV1 {
  getSnapshot():FluidBoundarySnapshotV1;
  apply(delta:FluidBoundaryDeltaV1,fluid:FluidBoundaryVolumeSnapshotV1,options?:{readonly signal?:AbortSignal}):FluidBoundaryTransitionResultV1;
}

const MAX_AXIS=128;
const MAX_CHANGES=4096;
const identifier = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const hash = /^[0-9a-f]{64}$/u;
function fail(code:FluidBoundaryTransitionErrorCode):never {throw new FluidBoundaryTransitionError(code);}
function isRecord(value:unknown):value is Record<string,unknown> {
  return typeof value==="object" && value!==null && !Array.isArray(value);
}
function validIdentifier(value:unknown):value is string {
  return typeof value==="string" && identifier.test(value);
}
function validRevision(value:unknown):value is number {
  return typeof value==="number" && Number.isSafeInteger(value) && value>=0;
}
function bit(value:unknown):value is BoundaryBit {return value===0 || value===1;}
function cellIndex(value:unknown,count:number):value is number {
  return typeof value==="number" && Number.isSafeInteger(value) && value>=0 && value<count;
}
function validateGrid(grid:FluidGridV1):number {
  if(!isRecord(grid)||!isRecord(grid.chunkKey)||!validIdentifier(grid.chunkKey.fluidBodyId)||
    ![grid.chunkKey.cx,grid.chunkKey.cy,grid.chunkKey.cz].every(Number.isSafeInteger)||
    ![grid.sizeX,grid.sizeY,grid.sizeZ].every(v=>Number.isSafeInteger(v)&&v>0)||
    !Number.isFinite(grid.voxelSize)||grid.voxelSize<=0) fail("invalid-input");
  if([grid.sizeX,grid.sizeY,grid.sizeZ].some(v=>v>MAX_AXIS)) fail("limit-exceeded");
  return grid.sizeX*grid.sizeY*grid.sizeZ;
}
function assertSameGrid(a:FluidGridV1,b:FluidGridV1):void {
  validateGrid(a);
  if(a.sizeX!==b.sizeX||a.sizeY!==b.sizeY||a.sizeZ!==b.sizeZ||a.voxelSize!==b.voxelSize||
    a.chunkKey.fluidBodyId!==b.chunkKey.fluidBodyId||a.chunkKey.cx!==b.chunkKey.cx||
    a.chunkKey.cy!==b.chunkKey.cy||a.chunkKey.cz!==b.chunkKey.cz) fail("identity-mismatch");
}
function gridCopy(g:FluidGridV1):FluidGridV1 {
  const {fluidBodyId,cx,cy,cz}=g.chunkKey;
  return {chunkKey:{fluidBodyId,cx,cy,cz},sizeX:g.sizeX,sizeY:g.sizeY,sizeZ:g.sizeZ,voxelSize:g.voxelSize};
}
function copyBoundary(b:FluidBoundaryField):FluidBoundaryField {
  return {schemaVersion:1,owner:"fluid",...gridCopy(b),solid:new Uint8Array(b.solid),openBoundaryMask:b.openBoundaryMask};
}
function copyVolume(v:FluidVoxelVolume):FluidVoxelVolume {
  return {schemaVersion:1,owner:"fluid",...gridCopy(v),material:v.material,
    volumeFraction:v.volumeFraction.slice(),pressure:v.pressure.slice(),velocity:v.velocity.slice(),
    temperatureKelvin:v.temperatureKelvin.slice(),foam:v.foam.slice()};
}
function validateVolume(v:FluidVoxelVolume,b:FluidBoundaryField,count:number):void {
  assertSameGrid(v,b);
  if(v.schemaVersion!==1||v.owner!=="fluid"||!fluidMaterialKinds.includes(v.material)) fail("invalid-input");
  const channels = [
    [v.volumeFraction,count],[v.pressure,count],[v.velocity,count*3],
    [v.temperatureKelvin,count],[v.foam,count],
  ] as const;
  for(const [array,length] of channels)
    if(!(array instanceof Float32Array)||!(array.buffer instanceof ArrayBuffer)||array.length!==length||
      !array.every(Number.isFinite)) fail("invalid-input");
  for(let i=0;i<count;i++){
    const f=v.volumeFraction[i]!,foam=v.foam[i]!;
    if(f<0||f>1||foam<0||foam>1||v.temperatureKelvin[i]!<=0||(b.solid[i]===1&&f!==0)) fail("invalid-input");
  }
}
function exactDataKeys(value:Record<string,unknown>,keys:readonly string[],optional?:string):boolean {
  const own=Reflect.ownKeys(value);
  if(own.length<keys.length||own.length>keys.length+(optional?1:0)) return false;
  return keys.every(k=>Object.hasOwn(value,k))&&own.every(k=>
    typeof k==="string"&&(keys.includes(k)||k===optional)&&
    Object.hasOwn(Object.getOwnPropertyDescriptor(value,k)??{},"value"));
}
function validateDelta(delta:FluidBoundaryDeltaV1,b:FluidBoundaryField,count:number):
  {receipt:string;source:FluidBoundaryPlacementSourceV1;expectedRevision:number;resultingRevision:number;cells:FluidBoundaryCellChangeV1[]} {
  if(!isRecord(delta)||!exactDataKeys(delta,["schemaVersion","chunkKey","sizeX","sizeY","sizeZ","voxelSize","source","expectedRevision","resultingRevision","cells"]))
    fail("invalid-input");
  assertSameGrid(delta,b);
  if(delta.schemaVersion!==1||!validRevision(delta.expectedRevision)||!validRevision(delta.resultingRevision)||
    delta.resultingRevision!==delta.expectedRevision+1||!isRecord(delta.source)||
    !exactDataKeys(delta.source,["placementId","baseContentHash","gridVersion","operationId"])||
    !validIdentifier(delta.source.placementId)||!validIdentifier(delta.source.operationId)||
    !validIdentifier(delta.source.gridVersion)||typeof delta.source.baseContentHash!=="string"||
    !hash.test(delta.source.baseContentHash)||!Array.isArray(delta.cells)) fail("invalid-input");
  if(delta.cells.length>MAX_CHANGES) fail("limit-exceeded");
  let previous=-1;
  const records:number[][]=[];
  const cells:FluidBoundaryCellChangeV1[]=[];
  for(const change of delta.cells){
    if(!isRecord(change)||!exactDataKeys(change,["index","expectedSolid","resultingSolid"],"relocateTo")||!cellIndex(change.index,count)||change.index<=previous||
      !bit(change.expectedSolid)||!bit(change.resultingSolid)||change.expectedSolid===change.resultingSolid||
      (change.relocateTo!==undefined&&(!cellIndex(change.relocateTo,count)||change.resultingSolid!==1))) fail("invalid-input");
    previous=change.index;
    const {index,expectedSolid,resultingSolid,relocateTo}=change;
    records.push([index,expectedSolid,resultingSolid,relocateTo??-1]);
    cells.push({index,expectedSolid,resultingSolid,relocateTo});
  }
  // Canonical bounded receipt for one exact immediately preceding operation.
  // No provider/source bytes are read or retained here.
  const {placementId,baseContentHash,gridVersion,operationId}=delta.source;
  const {expectedRevision,resultingRevision}=delta;
  return {receipt:JSON.stringify([placementId,baseContentHash,gridVersion,operationId,
    expectedRevision,resultingRevision,records]),source:{placementId,baseContentHash,gridVersion,operationId},
    expectedRevision,resultingRevision,cells};
}
function point(i:number,g:FluidGridV1):[number,number,number] {
  return [i%g.sizeX,Math.floor(i/g.sizeX)%g.sizeY,Math.floor(i/(g.sizeX*g.sizeY))];
}
function neighbours(a:number,b:number,g:FluidGridV1):boolean {
  const p=point(a,g),q=point(b,g);
  return Math.abs(p[0]-q[0])+Math.abs(p[1]-q[1])+Math.abs(p[2]-q[2])===1;
}
function dirtyBounds(indices:readonly number[],g:FluidGridV1):FluidBoundaryTransitionResultV1["dirtyBounds"]{
  if(indices.length===0)return null;
  const min=point(indices[0]!,g),max=point(indices[0]!,g);
  for(const i of indices){
    const [x,y,z]=point(i,g);
    min[0]=Math.min(min[0],x);min[1]=Math.min(min[1],y);min[2]=Math.min(min[2],z);
    max[0]=Math.max(max[0],x);max[1]=Math.max(max[1],y);max[2]=Math.max(max[2],z);
  }
  return {min,max:[max[0]+1,max[1]+1,max[2]+1]};
}
function clearDynamic(v:FluidVoxelVolume,i:number):void {
  v.pressure[i]=0;v.velocity.fill(0,i*3,i*3+3);v.foam[i]=0;
}
function checkAbort(signal:AbortSignal|undefined):void {
  if(signal!==undefined&&(!signal||typeof signal.aborted!=="boolean"||
    typeof signal.addEventListener!=="function"||typeof signal.removeEventListener!=="function")) fail("invalid-input");
  if(signal?.aborted) fail("aborted");
}

/**
 * Atomic, synchronous revisioned aggregate occupancy boundary. A trusted host
 * projects verified solid collision (never shell/render LOD) into this exact
 * grid before calling. All existing fluid data is copied; rejected operations
 * leave input and editor-owned state unchanged.
 */
export function createFluidBoundaryEditorV1(initial:FluidBoundaryField,initialRevision:number):FluidBoundaryEditorV1 {
  const count=validateGrid(initial);
  if(initial.schemaVersion!==1||initial.owner!=="fluid"||!validRevision(initialRevision)||
    !Number.isInteger(initial.openBoundaryMask)||initial.openBoundaryMask<0||initial.openBoundaryMask>63||
    !(initial.solid instanceof Uint8Array)||!(initial.solid.buffer instanceof ArrayBuffer)||
    initial.solid.length!==count||!initial.solid.every(bit)) fail("invalid-input");
  let boundary=copyBoundary(initial),revision=initialRevision;
  let previous:Readonly<{operationId:string;receipt:string}>|null=null;
  const snapshot=():FluidBoundarySnapshotV1=>({revision,boundary:copyBoundary(boundary)});
  return {
    getSnapshot:snapshot,
    apply(delta,fluid,{signal}={}){
      checkAbort(signal);
      const {receipt,source,expectedRevision,resultingRevision,cells}=validateDelta(delta,boundary,count);
      const {operationId}=source;
      if(!isRecord(fluid)||fluid.revision!==revision) fail("stale-revision");
      validateVolume(fluid.volume,boundary,count);
      if(previous?.operationId===operationId){
        if(previous.receipt!==receipt) fail("conflicting-operation");
        return {status:"replayed",source,snapshot:snapshot(),fluid:{revision,volume:copyVolume(fluid.volume)},
          dirtyBounds:null,displacedCells:0,volumeFractionDelta:0};
      }
      if(expectedRevision!==revision) fail("stale-revision");
      const finalBits=new Map<number,BoundaryBit>();
      for(const c of cells){
        if(boundary.solid[c.index]!==c.expectedSolid) fail("occupancy-conflict");
        finalBits.set(c.index,c.resultingSolid);
      }
      const used=new Set<number>();
      for(const c of cells){
        const wet=c.resultingSolid===1&&fluid.volume.volumeFraction[c.index]!==0;
        if(!wet){
          if(c.relocateTo!==undefined) fail("blocked-placement");
          continue;
        }
        const target=c.relocateTo;
        if(target===undefined||used.has(target)||!neighbours(c.index,target,boundary)||
          boundary.solid[target]!==0||finalBits.get(target)===1||fluid.volume.volumeFraction[target]!==0)
          fail("blocked-placement");
        used.add(target);
      }
      const nextBoundary=copyBoundary(boundary);
      const nextVolume=copyVolume(fluid.volume);
      const dirty:number[]=[];
      for(const c of cells){
        const i=c.index,target=c.relocateTo;
        if(target!==undefined){
          // Destination has exactly zero fill. Copy the complete source fluid
          // cell, without any floating-point fraction addition or subtraction.
          nextVolume.volumeFraction[target]=nextVolume.volumeFraction[i]!;
          nextVolume.pressure[target]=nextVolume.pressure[i]!;
          nextVolume.velocity.set(nextVolume.velocity.subarray(i*3,i*3+3),target*3);
          const ambient=nextVolume.temperatureKelvin[target]!;
          nextVolume.temperatureKelvin[target]=nextVolume.temperatureKelvin[i]!;
          nextVolume.temperatureKelvin[i]=ambient;
          nextVolume.foam[target]=nextVolume.foam[i]!;
          nextVolume.volumeFraction[i]=0;
          dirty.push(target);
        }
        nextBoundary.solid[i]=c.resultingSolid;
        clearDynamic(nextVolume,i);
        dirty.push(i);
      }
      checkAbort(signal);
      const bounds=dirtyBounds(dirty,boundary);
      // Commit only after all validation, allocations and precommit cancellation.
      const resultBoundary=copyBoundary(nextBoundary);
      previous={operationId,receipt};
      boundary=nextBoundary;
      revision=resultingRevision;
      return {status:"applied",source,snapshot:{revision,boundary:resultBoundary},fluid:{revision,volume:nextVolume},
        dirtyBounds:bounds,displacedCells:used.size,volumeFractionDelta:0};
    },
  };
}
