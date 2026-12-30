import type {FluidBoundaryField,FluidVoxelVolume} from "./types.js";
type V3=readonly [number,number,number];
export interface WaterOpticalPathOptions {readonly maxPathMetres?:number;readonly wetThreshold?:number;}
const f3=(v:V3)=>v.length===3&&v.every(x=>Number.isFinite(Math.fround(x)));
/** Validated straight-line optical path through occupied fractions; no bending
 * of rays, pressure, or scattering. Stop at the first dry/solid exit. A small
 * pre-entry allowance handles visual isosurface interpolation near raw cells.
 */
export function estimateWaterOpticalPath(volume:FluidVoxelVolume,boundary:FluidBoundaryField|null,position:V3,camera:V3,options:WaterOpticalPathOptions={}):number {
 const {sizeX:sx,sizeY:sy,sizeZ:sz,voxelSize,chunkKey}=volume;
 const cell=Math.fround(voxelSize),max=Math.fround(options.maxPathMetres??8),wet=Math.fround(options.wetThreshold??.04);
 if([sx,sy,sz].some(v=>!Number.isInteger(v)||v<1||v>128)||volume.volumeFraction.length!==sx*sy*sz||
 !Number.isFinite(cell)||cell<=0||!Number.isFinite(max)||max<=0||max>32||!Number.isFinite(wet)||wet<=0||wet>=1||!f3(position)||!f3(camera))throw new RangeError("invalid-water-path");
 if(boundary&&(boundary.sizeX!==sx||boundary.sizeY!==sy||boundary.sizeZ!==sz||boundary.voxelSize!==voxelSize||boundary.solid.length!==volume.volumeFraction.length||boundary.chunkKey.fluidBodyId!==chunkKey.fluidBodyId||boundary.chunkKey.cx!==chunkKey.cx||boundary.chunkKey.cy!==chunkKey.cy||boundary.chunkKey.cz!==chunkKey.cz))throw new RangeError("invalid-water-path-boundary");
 if(volume.material!=="water")return 0;
 const dx=position[0]-camera[0],dy=position[1]-camera[1],dz=position[2]-camera[2],len=Math.hypot(dx,dy,dz);
 if(len<1e-6)return 0;
 const dir=[dx/len,dy/len,dz/len],origin=[chunkKey.cx*sx*cell,chunkKey.cy*sy*cell,chunkKey.cz*sz*cell],dims=[sx,sy,sz];
 const start=position.map((p,i)=>p-origin[i]!),eps=cell*.0001;
 let t=0,depth=0,entered=false;
 for(let i=0;i<512&&t<max;i++){
  const q=start.map((p,a)=>Math.floor((p+dir[a]!*(t+eps))/cell));
  const inside=q.every((v,a)=>v>=0&&v<dims[a]!);
  let next=max;
  for(let a=0;a<3;a++)if(Math.abs(dir[a]!)>1e-7){
   const edge=(q[a]!+(dir[a]!>0?1:0))*cell;
   const cross=(edge-start[a]!)/dir[a]!;
   if(cross>t+eps*.1)next=Math.min(next,cross);
  }
  const segment=Math.max(0,next-t);
  if(inside){
   const index=q[0]!+sx*(q[1]!+sy*q[2]!);
   if(boundary?.solid[index]===1)break;
   const fill=volume.volumeFraction[index]!;
   if(!Number.isFinite(fill)||fill<0||fill>1)throw new RangeError("invalid-water-fill");
   if(fill>=wet){entered=true;depth+=segment*fill;}
   else if(entered||t>2*cell)break;
  }else if(entered||t>2*cell)break;
  if(segment<=0)break;
  t=next;
 }
 return depth;
}
/** Linear per-channel Beer–Lambert transmission for physical path metres. */
export function waterBeerLambertTransmission(pathMetres:number,absorptionPerMetre:V3):V3 {
 if(!Number.isFinite(pathMetres)||pathMetres<0||pathMetres>32||!f3(absorptionPerMetre)||absorptionPerMetre.some(v=>v<0||v>16))throw new RangeError("invalid-water-absorption");
 return [Math.exp(-absorptionPerMetre[0]*pathMetres),Math.exp(-absorptionPerMetre[1]*pathMetres),Math.exp(-absorptionPerMetre[2]*pathMetres)];
}
/** GPU path packing; one query per compact surface vertex (position vec4 + normal vec4). */
export function packWaterOpticalPathConfig(volume:FluidVoxelVolume,queryCount:number,camera:V3,options:WaterOpticalPathOptions={}):ArrayBuffer {
 const {sizeX:sx,sizeY:sy,sizeZ:sz,voxelSize,chunkKey}=volume;
 const cell=Math.fround(voxelSize),max=Math.fround(options.maxPathMetres??8),wet=Math.fround(options.wetThreshold??.04);
 const origin:[number,number,number]=[chunkKey.cx*sx*cell,chunkKey.cy*sy*cell,chunkKey.cz*sz*cell];
 if([sx,sy,sz].some(v=>!Number.isInteger(v)||v<1||v>128)||volume.volumeFraction.length!==sx*sy*sz||volume.material!=="water"||!Number.isSafeInteger(queryCount)||queryCount<0||queryCount>600000||
 !Number.isFinite(cell)||cell<=0||!Number.isFinite(max)||max<=0||max>32||!Number.isFinite(wet)||wet<=0||wet>=1||!f3(camera)||!f3(origin))throw new RangeError("invalid-water-path-config");
 const b=new ArrayBuffer(64);new Uint32Array(b).set([sx,sy,sz,queryCount]);new Float32Array(b).set([cell,max,wet,0,...origin,0,...camera,0],4);return b;
}
export const waterOpticalPathWgsl=/* wgsl */`
struct Config { dims:vec4u,settings:vec4f,origin:vec4f,camera:vec4f }
struct Point { position:vec4f, normal:vec4f }
@group(0) @binding(0) var<storage,read> field:array<f32>;
@group(0) @binding(1) var<storage,read> solid:array<u32>;
@group(0) @binding(2) var<storage,read> queries:array<Point>;
@group(0) @binding(3) var<storage,read_write> paths:array<f32>;
@group(0) @binding(4) var<uniform> c:Config;
@compute @workgroup_size(64)
fn trace_optical_path(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=c.dims.w){return;}
 let p=queries[i].position.xyz;let d=p-c.camera.xyz;
 if(length(d)<1e-6){paths[i]=0.;return;}
 let ray=normalize(d);let start=p-c.origin.xyz;let cell=c.settings.x;let maxDist=c.settings.y;let wet=c.settings.z;let eps=cell*.0001;
 var t=0.;var depth=0.;var entered=false;
 for(var step=0u;step<512u&&t<maxDist;step++){
  let q=vec3i(floor((start+ray*(t+eps))/cell));
  let inside=all(q>=vec3i(0))&&all(q<vec3i(c.dims.xyz));
  var next=maxDist;
  for(var a=0u;a<3u;a++){if(abs(ray[a])>1e-7){let edge=f32(q[a]+select(0,1,ray[a]>0.))*cell;let crossing=(edge-start[a])/ray[a];if(crossing>t+eps*.1){next=min(next,crossing);}}}
  let segment=max(0.,next-t);
  if(inside){
   let index=u32(q.x)+c.dims.x*(u32(q.y)+c.dims.y*u32(q.z));
   if(solid[index]!=0u){break;}
   let fill=field[index];
   if(fill>=wet){entered=true;depth+=segment*fill;}else if(entered||t>2.*cell){break;}
  }else if(entered||t>2.*cell){break;}
  if(segment<=0.){break;}t=next;
 }
 paths[i]=depth;
}
`;
