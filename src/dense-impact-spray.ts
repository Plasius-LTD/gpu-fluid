import type {FluidImpactSeed} from "./impact-spray.js";
/** Secondary aerated spray and mist, not heat or conserved water. */
export function packDenseImpactSeeds(seeds:readonly FluidImpactSeed[]):Float32Array {
 if(seeds.length>256)throw new RangeError("invalid-dense-spray-seeds");
 const data=new Float32Array(Math.max(1,seeds.length)*4);
 for(let i=0;i<seeds.length;i++){
  const s=seeds[i]!;
  if(s.position.length!==3||!s.position.every(v=>Number.isFinite(Math.fround(v)))||!Number.isFinite(s.approachSpeed)||s.approachSpeed<0||s.approachSpeed>12)throw new RangeError("invalid-dense-spray-seeds");
  data.set([...s.position,s.approachSpeed],i*4);
 }
 return data;
}
export interface DenseSprayConfig {count:number;seedCount:number;spawnLimit:number;tick:number;dt:number;cell:number;originX:number;originZ:number;width:number;depth:number;}
export function packDenseSprayConfig(c:DenseSprayConfig):ArrayBuffer{
 if(![c.count,c.seedCount,c.spawnLimit,c.tick,c.width,c.depth].every(Number.isSafeInteger)||c.count<1||c.count>100000||c.seedCount<0||c.seedCount>256||
 c.spawnLimit<0||c.spawnLimit>c.count||c.tick<0||c.tick>0xffffffff||c.width<1||c.width>128||c.depth<1||c.depth>128||![c.dt,c.cell,c.originX,c.originZ].every(v=>Number.isFinite(Math.fround(v)))||Math.fround(c.dt)<=0||c.dt>1/30||Math.fround(c.cell)<=0)throw new RangeError("invalid-dense-spray-config");
 const b=new ArrayBuffer(48),u=new Uint32Array(b),f=new Float32Array(b);u.set([c.count,c.seedCount,c.spawnLimit,c.tick]);f.set([c.dt,c.cell,c.originX,c.originZ],4);u.set([c.width,c.depth],8);return b;
}
type V3=readonly [number,number,number];
export function packDenseSpriteConfig(count:number,maxSprites:number,right:V3,up:V3):ArrayBuffer{
 const unit=(v:V3)=>v.length===3&&v.every(Number.isFinite)&&Math.abs(Math.hypot(...v)-1)<.001;
 if(!Number.isSafeInteger(count)||count<1||count>100000||!Number.isSafeInteger(maxSprites)||maxSprites<1||maxSprites>100000||!unit(right)||!unit(up)||Math.abs(right[0]*up[0]+right[1]*up[1]+right[2]*up[2])>.001)throw new RangeError("invalid-dense-sprite-config");
 const b=new ArrayBuffer(48);new Uint32Array(b).set([count,maxSprites]);new Float32Array(b).set([...right,0,...up,0],4);return b;
}
/** 3 vec4 per particle; p.w remaining life, v.w type (droplet0, mist1),
 * params.x initial life, params.y radius. Host clears counters per observation.
 * Four u32 counters: attempted dead-slot reservations (including cap and
 * heightfield rejection), contact events, settled droplets, actual living slots.
 */
export const denseImpactSprayWgsl=/* wgsl */`
struct Particle{p:vec4f,v:vec4f,params:vec4f}
struct Config{limits:vec4u,step:vec4f,grid:vec4u}
struct Counters{attempted:atomic<u32>,contacts:atomic<u32>,settled:atomic<u32>,living:atomic<u32>}
@group(0) @binding(0) var<storage,read_write> particles:array<Particle>;
@group(0) @binding(1) var<storage,read> seeds:array<vec4f>;
@group(0) @binding(2) var<storage,read> heights:array<f32>;
@group(0) @binding(3) var<uniform> c:Config;
@group(0) @binding(4) var<storage,read_write> counters:Counters;
fn hash(x:u32)->f32{var z=x;z=(z^(z>>16u))*2246822519u;z=(z^(z>>13u))*3266489917u;return f32(z^(z>>16u))/4294967295.;}
@compute @workgroup_size(64) fn spawn(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=c.limits.x||c.limits.y==0u||c.limits.z==0u||particles[i].p.w>0.){return;}
 let rank=atomicAdd(&counters.attempted,1u);if(rank>=c.limits.z){return;}
 let k=i+c.limits.w*673u;let s=seeds[i%c.limits.y];let a=hash(k)*6.2831853;let r=hash(k+1u)*.22;
 let mist=select(0.,1.,hash(k+2u)<.58);let life=mix(.45+hash(k+3u)*.95,1.15+hash(k+3u)*1.25,mist);
 let speed=max(.25,s.w);let lift=mix(.8+speed*.55,.65+speed*.22,mist);let spread=mix(.35+speed*.55,.23+speed*.28,mist);
 let radius=mix(.012+hash(k+4u)*.012,.035+hash(k+4u)*.06,mist);
 var pos=s.xyz+vec3f(cos(a)*r,.06,sin(a)*r);
 let gx=i32(floor((pos.x-c.step.z)/c.step.y));let gz=i32(floor((pos.z-c.step.w)/c.step.y));
 if(gx>=0&&gz>=0&&gx<i32(c.grid.x)&&gz<i32(c.grid.y)){let h=heights[u32(gz)*c.grid.x+u32(gx)];if(h>pos.y+.35){return;}pos.y=max(pos.y,h+.025);}
 particles[i]=Particle(vec4f(pos,life),vec4f(cos(a)*spread,lift,sin(a)*spread,mist),vec4f(life,radius,0.,0.));
}
@compute @workgroup_size(64) fn integrate(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=c.limits.x){return;}var p=particles[i];if(p.p.w<=0.){return;}
 let dt=c.step.x;let mist=p.v.w>0.5;
 if(mist){p.v.y+=.16*dt;p.v=vec4f(p.v.xyz*max(0.,1.-.7*dt),p.v.w);}else{p.v.y-=9.81*dt;}
 var next=p.p.xyz+p.v.xyz*dt;let x=i32(floor((next.x-c.step.z)/c.step.y));let z=i32(floor((next.z-c.step.w)/c.step.y));
 if(x<0||z<0||x>=i32(c.grid.x)||z>=i32(c.grid.y)){p.p.w=0.;particles[i]=p;return;}
 let h=heights[u32(z)*c.grid.x+u32(x)];
 if(mist&&next.y<h){next.y=h+.006;p.v.y=max(.05,p.v.y);}
 if(!mist&&next.y<=h&&p.v.y<0.){atomicAdd(&counters.contacts,1u);next.y=h+.003;p.v.y=-p.v.y*.23;p.v.x*=.42;p.v.z*=.42;
 if(p.v.y<.14){p.p.w=0.;atomicAdd(&counters.settled,1u);particles[i]=p;return;}}
 p.p=vec4f(next,max(0.,p.p.w-dt));particles[i]=p;
}
@compute @workgroup_size(64) fn tally(@builtin(global_invocation_id) id:vec3u){
 if(id.x<c.limits.x&&particles[id.x].p.w>0.){atomicAdd(&counters.living,1u);}
}
`;
/** One camera-facing soft-triangle per visible secondary particle. This emits
 * compact native 12-float vertices and separate UV; clipping outside UV disc
 * is renderer profile work. Overflow deliberately drops only visual sprites.
 */
export const denseImpactSpriteWgsl=/* wgsl */`
struct Particle{p:vec4f,v:vec4f,params:vec4f}
struct Config{limits:vec4u,right:vec4f,up:vec4f}
struct Count{attempted:atomic<u32>}
@group(0) @binding(0) var<storage,read> particles:array<Particle>;
@group(0) @binding(1) var<uniform> c:Config;
@group(0) @binding(2) var<storage,read_write> vertices:array<f32>;
@group(0) @binding(3) var<storage,read_write> texcoords:array<f32>;
@group(0) @binding(4) var<storage,read_write> counter:Count;
@compute @workgroup_size(64) fn sprites(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=c.limits.x){return;}let p=particles[i];if(p.p.w<=0.){return;}
 let j=atomicAdd(&counter.attempted,1u);if(j>=c.limits.y){return;}
 let mist=p.v.w>.5;let fraction=clamp(p.p.w/max(.001,p.params.x),0.,1.);let radius=p.params.y*select(1.,1.+(1.-fraction)*1.4,mist);
 let alpha=select(min(1.,fraction*2.),fraction*.5,mist);
 let offsets=array<vec2f,3>(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.));
 let uv=array<vec2f,3>(vec2f(0.,0.),vec2f(2.,0.),vec2f(0.,2.));
 let n=normalize(cross(c.right.xyz,c.up.xyz));
 for(var a=0u;a<3u;a++){
  let q=p.p.xyz+(c.right.xyz*offsets[a].x+c.up.xyz*offsets[a].y)*radius;let v=(j*3u+a)*12u;let u=(j*3u+a)*2u;
  vertices[v]=q.x;vertices[v+1u]=q.y;vertices[v+2u]=q.z;
  vertices[v+3u]=n.x;vertices[v+4u]=n.y;vertices[v+5u]=n.z;
  vertices[v+6u]=.83;vertices[v+7u]=.94;vertices[v+8u]=.98;
  vertices[v+9u]=1.;vertices[v+10u]=0.;vertices[v+11u]=alpha;
  texcoords[u]=uv[a].x;texcoords[u+1u]=uv[a].y;
 }
}
`;
