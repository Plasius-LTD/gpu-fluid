import type { FluidBoundaryField, FluidVoxelVolume } from "./types.js";
type Vec3 = [number,number,number];
export interface SmoothFluidSurfaceOptions {
  readonly threshold?: number;
  readonly smoothingPasses?: 0|1|2;
  readonly maxVertices?: number;
  /** Optional clipped extent by sample cell indices, for a near-field cascade. */
  readonly minimumYCell?: number;
  /** Disjoint ownership of cube bases over a shared sample/halo volume. */
  readonly cellBounds?: {readonly min:readonly [number,number,number];readonly max:readonly [number,number,number]};
  /** Coordinate origin of sample grid (including halo); defaults to chunk origin. */
  readonly originMetres?:readonly [number,number,number];
}
export interface SmoothFluidSurface {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly triangles: number;
}
function surfaceBounds(volume:FluidVoxelVolume,options:SmoothFluidSurfaceOptions){
 const {sizeX:sx,sizeY:sy,sizeZ:sz,voxelSize:s,chunkKey}=volume;
 const min=options.cellBounds?.min??[-1,Math.max(-1,(options.minimumYCell??0)-1),-1];
 const max=options.cellBounds?.max??[sx,sy,sz];
 const dims=[sx,sy,sz];
 if(dims.some(v=>!Number.isInteger(v)||v<2||v>128))throw new RangeError("invalid-surface-options");
 if(min.length!==3||max.length!==3||dims.some((d,i)=>!Number.isInteger(min[i])||!Number.isInteger(max[i])||min[i]!< -1||max[i]!>d||min[i]!>=max[i]!))throw new RangeError("invalid-surface-cell-bounds");
 const origin=options.originMetres??[chunkKey.cx*sx*s,chunkKey.cy*sy*s,chunkKey.cz*sz*s];
 if(origin.length!==3||!origin.every(v=>Number.isFinite(Math.fround(v))))throw new RangeError("invalid-surface-origin");
 return {min,max,origin:origin.map(Math.fround)};
}
/** Dispatch exactly one owned brick range; adjacent ranges share the same
 * padded scalar samples and must not overlap owned cells. */
export function getSmoothFluidSurfaceDispatch(volume:FluidVoxelVolume,options:SmoothFluidSurfaceOptions={}):number{
 const {min,max}=surfaceBounds(volume,options);
 return Math.ceil((max[0]!-min[0]!)*(max[1]!-min[1]!)*(max[2]!-min[2]!)/64);
}
const corners: Vec3[]=[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
const tetrahedra=[[0,5,1,6],[0,1,2,6],[0,2,3,6],[0,3,7,6],[0,7,4,6],[0,4,5,6]];
const cross=(a:Vec3,b:Vec3):Vec3=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const sub=(a:Vec3,b:Vec3):Vec3=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dot=(a:Vec3,b:Vec3)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const normalise=(a:Vec3):Vec3=>{const l=Math.hypot(...a);return l>1e-7?[a[0]/l,a[1]/l,a[2]/l]:[0,1,0]};
interface Point {p:Vec3;n:Vec3}
/**
 * Continuous visual isosurface from the actual fill samples. This is a
 * renderer-side reconstruction only: no mutation of fluid and no volume
 * authority. Samples on solid centers are empty; smoothing never fills
 * a solid sample. Mesh is bounded, explicit overflow instead of truncation.
 */
export function extractSmoothFluidSurface(volume: FluidVoxelVolume,boundary: FluidBoundaryField|null,options:SmoothFluidSurfaceOptions={}):SmoothFluidSurface {
 const {sizeX:sx,sizeY:sy,sizeZ:sz,voxelSize,chunkKey}=volume;
 const s=Math.fround(voxelSize),threshold=Math.fround(options.threshold??.2), passes=options.smoothingPasses??1, max=options.maxVertices??180000,minY=options.minimumYCell??0;
 const count=sx*sy*sz;
 if([sx,sy,sz].some(v=>!Number.isInteger(v)||v<2||v>128)||volume.volumeFraction.length!==count||
   !Number.isFinite(s)||s<=0||!Number.isFinite(threshold)||threshold<=0||threshold>=1||![0,1,2].includes(passes)||
   !Number.isSafeInteger(max)||max<3||max>600000||!Number.isInteger(minY)||minY<0||minY>=sy)throw new RangeError("invalid-surface-options");
 if(boundary&&(boundary.sizeX!==sx||boundary.sizeY!==sy||boundary.sizeZ!==sz||boundary.voxelSize!==voxelSize||boundary.solid.length!==count||
   boundary.chunkKey.fluidBodyId!==chunkKey.fluidBodyId||boundary.chunkKey.cx!==chunkKey.cx||boundary.chunkKey.cy!==chunkKey.cy||boundary.chunkKey.cz!==chunkKey.cz))throw new RangeError("invalid-surface-boundary");
 const index=(x:number,y:number,z:number)=>x+sx*(y+sy*z);
 const valid=(x:number,y:number,z:number)=>x>=0&&y>=0&&z>=0&&x<sx&&y<sy&&z<sz;
 // Extend the nearest boundary classification for exterior ghost endpoints.
 // The scalar outside remains empty; clipping cannot wrap around the edge of
 // a solid plane just because one tetra endpoint is outside this sample grid.
 const isSolid=(x:number,y:number,z:number)=>boundary?.solid[index(Math.min(sx-1,Math.max(0,x)),Math.min(sy-1,Math.max(0,y)),Math.min(sz-1,Math.max(0,z)))]===1;
 let field=new Float32Array(count);
 for(let i=0;i<count;i++){const f=volume.volumeFraction[i]!;if(!Number.isFinite(f)||f<0||f>1||((boundary?.solid[i]??0)!==0&&(boundary?.solid[i]??0)!==1))throw new TypeError("invalid-surface-input");field[i]=boundary?.solid[i]===1?0:f;}
 const sample=(x:number,y:number,z:number)=>valid(x,y,z)?field[index(x,y,z)]!:0;
 for(let pass=0;pass<passes;pass++){
  const next=new Float32Array(count);
  for(let z=0;z<sz;z++)for(let y=0;y<sy;y++)for(let x=0;x<sx;x++){
   if(isSolid(x,y,z))continue;
   next[index(x,y,z)]=(sample(x,y,z)*4+sample(x-1,y,z)+sample(x+1,y,z)+sample(x,y-1,z)+sample(x,y+1,z)+sample(x,y,z-1)+sample(x,y,z+1))/10;
  }field=next;
 }
 const gradient=(x:number,y:number,z:number):Vec3=>[sample(x-1,y,z)-sample(x+1,y,z),sample(x,y-1,z)-sample(x,y+1,z),sample(x,y,z-1)-sample(x,y,z+1)];
 const {origin,min:lower,max:upper}=surfaceBounds(volume,options);
 const positions:number[]=[],normals:number[]=[];
 const append=(a:Point,b:Point,c:Point)=>{
  const g=cross(sub(b.p,a.p),sub(c.p,a.p));
  if(Math.hypot(...g)<1e-8)return;
  if(dot(g,[a.n[0]+b.n[0]+c.n[0],a.n[1]+b.n[1]+c.n[1],a.n[2]+b.n[2]+c.n[2]])<0)[b,c]=[c,b];
  if(positions.length/3+3>max)throw new RangeError("surface-vertex-budget");
  for(const v of [a,b,c]){positions.push(...v.p);normals.push(...v.n);}
 };
 for(let z=lower[2]!;z<upper[2]!;z++)for(let y=lower[1]!;y<upper[1]!;y++)for(let x=lower[0]!;x<upper[0]!;x++){
  // Reject uniform cells with scalar reads before allocating point/edge objects.
  const v=[sample(x,y,z),sample(x+1,y,z),sample(x+1,y+1,z),sample(x,y+1,z),
    sample(x,y,z+1),sample(x+1,y,z+1),sample(x+1,y+1,z+1),sample(x,y+1,z+1)];
  let mask=0;
  for(let i=0;i<8;i++)if(v[i]!>=threshold)mask|=1<<i;
  if(mask===0||mask===255)continue;
  const p=corners.map(c=>[x+c[0],y+c[1],z+c[2]] as Vec3);
  const gs=p.map(q=>gradient(...q));
  const cached=new Map<number,Point>();
  const edge=(a:number,b:number):Point=>{
   const key=Math.min(a,b)*8+Math.max(a,b);
   const old=cached.get(key);if(old)return old;
   const u=p[a]!,w=p[b]!;let t=(threshold-v[a]!)/(v[b]!-v[a]!);
   if(isSolid(...u))t=Math.max(.5,t);if(isSolid(...w))t=Math.min(.5,t);
   const g=gs[a]!,h=gs[b]!;
   const point={p:[0,1,2].map(i=>origin[i]!+(u[i]!+(w[i]!-u[i]!)*t+.5)*s) as Vec3,n:normalise([0,1,2].map(i=>g[i]!+(h[i]!-g[i]!)*t) as Vec3)};
   cached.set(key,point);return point;
  };
  for(const tetra of tetrahedra){const inside=tetra.filter(i=>v[i]!>=threshold),outside=tetra.filter(i=>v[i]!<threshold);
   if(inside.length===1)append(edge(inside[0]!,outside[0]!),edge(inside[0]!,outside[1]!),edge(inside[0]!,outside[2]!));
   else if(inside.length===3)append(edge(outside[0]!,inside[0]!),edge(outside[0]!,inside[1]!),edge(outside[0]!,inside[2]!));
   else if(inside.length===2){const a=edge(inside[0]!,outside[0]!),b=edge(inside[0]!,outside[1]!),c=edge(inside[1]!,outside[0]!),d=edge(inside[1]!,outside[1]!);append(a,b,c);append(b,d,c);}
  }
 }
 return {positions:Float32Array.from(positions),normals:Float32Array.from(normals),triangles:positions.length/9};
}

/** Pack shared GPU smoothing / isosurface parameters, matching the WGSL ABI. */
export function packSmoothFluidSurfaceConfig(volume:FluidVoxelVolume,options:SmoothFluidSurfaceOptions={}):ArrayBuffer {
 const {sizeX,sizeY,sizeZ,voxelSize}=volume,threshold=Math.fround(options.threshold??.2),max=options.maxVertices??180000,minY=options.minimumYCell??0;
 if([sizeX,sizeY,sizeZ].some(v=>!Number.isInteger(v)||v<2||v>128)||!Number.isFinite(Math.fround(voxelSize))||Math.fround(voxelSize)<=0||
   !Number.isFinite(threshold)||threshold<=0||threshold>=1||!Number.isSafeInteger(max)||max<3||max>600000||!Number.isInteger(minY)||minY<0||minY>=sizeY)throw new RangeError("invalid-surface-options");
 const {min,max:upper,origin}=surfaceBounds(volume,options);
 const b=new ArrayBuffer(80); new Uint32Array(b).set([sizeX,sizeY,sizeZ,max,minY]);
 new Float32Array(b).set([threshold,voxelSize,0,...origin,0],5);
 new Int32Array(b).set([...min,0,...upper,0],12);return b;
}
const smoothCommon=/* wgsl */`
struct Config { sx:u32,sy:u32,sz:u32,max:u32,minY:u32,threshold:f32,cell:f32,pad:f32,origin:vec4f,lower:vec4i,upper:vec4i }
@group(0) @binding(0) var<storage,read> field:array<f32>;
@group(0) @binding(1) var<storage,read> solid:array<u32>;
@group(0) @binding(2) var<uniform> c:Config;
fn valid(p:vec3i)->bool{return all(p>=vec3i(0))&&all(p<vec3i(i32(c.sx),i32(c.sy),i32(c.sz)));}
fn idx(p:vec3i)->u32{return u32(p.x)+c.sx*(u32(p.y)+c.sy*u32(p.z));}
fn rock(p:vec3i)->bool{let q=clamp(p,vec3i(0),vec3i(i32(c.sx)-1,i32(c.sy)-1,i32(c.sz)-1));return solid[idx(q)]!=0u;}
fn fieldAt(p:vec3i)->f32{if(!valid(p)||rock(p)){return 0.;}return field[idx(p)];}
`;
/** One visual-only smoothing pass, ping-pong distinct input/output. */
export const fluidSmoothFieldWgsl=smoothCommon+/* wgsl */`
@group(0) @binding(3) var<storage,read_write> output:array<f32>;
@compute @workgroup_size(64) fn smooth_field(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=c.sx*c.sy*c.sz){return;}
 let p=vec3i(i32(i%c.sx),i32((i/c.sx)%c.sy),i32(i/(c.sx*c.sy)));
 if(rock(p)){output[i]=0.;return;}
 let sum=4.*fieldAt(p)+fieldAt(p+vec3i(1,0,0))+fieldAt(p-vec3i(1,0,0))+fieldAt(p+vec3i(0,1,0))+fieldAt(p-vec3i(0,1,0))+fieldAt(p+vec3i(0,0,1))+fieldAt(p-vec3i(0,0,1));
 output[i]=sum/10.;
}
`;
/** GPU marching tetrahedra, compact atomic reservation for bounded geometry.
 * Each vertex is two vec4s (position, normal); output order is intentionally
 * nondeterministic, geometry matches reference within float32 tolerance.
 * Counter is attempted vertices, overflow is explicit; never draw partial mesh.
 */
export const fluidIsoSurfaceWgsl=smoothCommon+/* wgsl */`
struct Point { p:vec4f,n:vec4f }
struct Count { vertices:atomic<u32>,overflow:atomic<u32> }
@group(0) @binding(3) var<storage,read_write> out:array<Point>;
@group(0) @binding(4) var<storage,read_write> count:Count;
const corners=array<vec3i,8>(vec3i(0,0,0),vec3i(1,0,0),vec3i(1,1,0),vec3i(0,1,0),vec3i(0,0,1),vec3i(1,0,1),vec3i(1,1,1),vec3i(0,1,1));
const tetra=array<vec4u,6>(vec4u(0,5,1,6),vec4u(0,1,2,6),vec4u(0,2,3,6),vec4u(0,3,7,6),vec4u(0,7,4,6),vec4u(0,4,5,6));
fn gradient(p:vec3i)->vec3f{return vec3f(fieldAt(p-vec3i(1,0,0))-fieldAt(p+vec3i(1,0,0)),fieldAt(p-vec3i(0,1,0))-fieldAt(p+vec3i(0,1,0)),fieldAt(p-vec3i(0,0,1))-fieldAt(p+vec3i(0,0,1)));}
fn edge(base:vec3i,a:u32,b:u32)->Point {
 let u=base+corners[a];let w=base+corners[b];let av=fieldAt(u);let bv=fieldAt(w);
 var t=(c.threshold-av)/(bv-av);
 if(rock(u)){t=max(.5,t);}if(rock(w)){t=min(.5,t);}
 let p=c.origin.xyz+(mix(vec3f(u),vec3f(w),t)+vec3f(.5))*c.cell;
 let grad=mix(gradient(u),gradient(w),t);var n=vec3f(0.,1.,0.);if(length(grad)>1e-7){n=normalize(grad);}
 return Point(vec4f(p,0.),vec4f(n,0.));
}
fn emit(a:Point,bb:Point,cc:Point){
 var b=bb;var d=cc;
 let g=cross(b.p.xyz-a.p.xyz,d.p.xyz-a.p.xyz);
 if(length(g)<1e-8){return;}
 if(dot(g,a.n.xyz+b.n.xyz+d.n.xyz)<0.){let old=b;b=d;d=old;}
 let index=atomicAdd(&count.vertices,3u);
 if(index+3u>c.max){atomicStore(&count.overflow,1u);return;}
 out[index]=a;out[index+1u]=b;out[index+2u]=d;
}
@compute @workgroup_size(64) fn mesh(@builtin(global_invocation_id) id:vec3u){
 let span=vec3u(c.upper.xyz-c.lower.xyz);let nx=span.x;let ny=span.y;let nz=span.z;let i=id.x;
 if(i>=nx*ny*nz){return;}
 let base=vec3i(i32(i%nx),i32((i/nx)%ny),i32(i/(nx*ny)))+c.lower.xyz;
 var mask=0u;for(var j=0u;j<8u;j++){if(fieldAt(base+corners[j])>=c.threshold){mask|=1u<<j;}}
 if(mask==0u||mask==255u){return;}
 for(var t=0u;t<6u;t++){
  var inside:array<u32,4>;var outside:array<u32,4>;var a=0u;var b=0u;
  for(var j=0u;j<4u;j++){let q=tetra[t][j];if((mask&(1u<<q))!=0u){inside[a]=q;a++;}else{outside[b]=q;b++;}}
  if(a==1u){emit(edge(base,inside[0],outside[0]),edge(base,inside[0],outside[1]),edge(base,inside[0],outside[2]));}
  if(a==3u){emit(edge(base,outside[0],inside[0]),edge(base,outside[0],inside[1]),edge(base,outside[0],inside[2]));}
  if(a==2u){
   let p=edge(base,inside[0],outside[0]);let q=edge(base,inside[0],outside[1]);let r=edge(base,inside[1],outside[0]);let s=edge(base,inside[1],outside[1]);
   emit(p,q,r);emit(q,s,r);
  }
 }
}
`;
