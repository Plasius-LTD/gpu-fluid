import type { FluidBoundaryField, FluidVoxelVolume } from "./types.js";
import { fluidCellIndex } from "./solver.js";

export interface FluidImpactSeed {
  readonly position: readonly [number, number, number];
  readonly approachSpeed: number;
  readonly foam: number;
  readonly receiver: "solid" | "water";
}

/**
 * Secondary visual spray is derived from downward-moving water reaching a
 * supported near-full water cell or a solid cell, not a timed animation. V1
 * does not solve impact impulses: this is occupancy/approach evidence only.
 */
export function collectFluidImpactSeeds(volume: FluidVoxelVolume, boundary: FluidBoundaryField, limit = 256): FluidImpactSeed[] {
  return collectImpactSeeds(volume,boundary,limit);
}
function collectImpactSeeds(volume: FluidVoxelVolume, boundary: FluidBoundaryField, limit: number, previous?: FluidVoxelVolume): FluidImpactSeed[] {
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 256) throw new RangeError("invalid-impact-limit");
  if (volume.material !== "water") return [];
  const {sizeX, sizeY, sizeZ, voxelSize, chunkKey} = volume;
  if (boundary.sizeX !== sizeX || boundary.sizeY !== sizeY || boundary.sizeZ !== sizeZ || boundary.voxelSize !== voxelSize ||
    boundary.chunkKey.cx !== chunkKey.cx || boundary.chunkKey.cy !== chunkKey.cy || boundary.chunkKey.cz !== chunkKey.cz ||
    boundary.chunkKey.fluidBodyId !== chunkKey.fluidBodyId) throw new RangeError("invalid-impact-boundary");
  const cells = sizeX * sizeY * sizeZ;
  if ([sizeX,sizeY,sizeZ].some(v=>!Number.isInteger(v)||v<1||v>128) || volume.volumeFraction.length !== cells || volume.velocity.length !== cells * 3 || volume.foam.length !== cells ||
    boundary.solid.length !== cells || !Number.isFinite(voxelSize) || voxelSize <= 0) throw new RangeError("invalid-impact-volume");
  const out: FluidImpactSeed[] = [];
  for (let z = 0; z < sizeZ && out.length < limit; z++) for (let y = 1; y < sizeY && out.length < limit; y++) for(let x = 0; x < sizeX && out.length < limit; x++) {
    const i = fluidCellIndex(sizeX, sizeY, x, y, z);
    const below = fluidCellIndex(sizeX, sizeY, x, y - 1, z);
    const amount = volume.volumeFraction[i]!;
    const speed = -(volume.velocity[i * 3 + 1]!);
    const foam = volume.foam[i]!;
    const solid = boundary.solid[below] === 1;
    const receiverFill = volume.volumeFraction[below]!;
    if(previous) {
      const before=previous.volumeFraction[i];
      if(before===undefined || !Number.isFinite(before) || before<0 || before>1 || amount-before<=.001) continue;
    }
    if (boundary.solid[i] !== 0 || !Number.isFinite(amount) || !Number.isFinite(speed) || !Number.isFinite(foam) || amount < .04 || speed < .35 || foam < .04 || (!solid && (!Number.isFinite(receiverFill) || receiverFill < .7 || receiverFill > 1))) continue;
    out.push({
      position: [(chunkKey.cx * sizeX + x + .5) * voxelSize, (chunkKey.cy * sizeY + y) * voxelSize, (chunkKey.cz * sizeZ + z + .5) * voxelSize],
      approachSpeed: Math.min(12, speed), foam, receiver: solid ? "solid" : "water",
    });
  }
  return out;
}

/** 2 vec4 per particle: xyz + remaining lifetime, velocity xyz + live impact count.
 * GPU secondary motion takes one substep, gravity and inelastic heightfield
 * contact. A heightfield is a bounded visual approximation, not full PVOX collision.
 */
export const fluidImpactSprayWgsl = /* wgsl */ `
struct Particle { p: vec4f, v: vec4f }
struct Config { count: u32, width: u32, depth: u32, dt: f32, cell: f32, originX: f32, originZ: f32, pad: f32 }
@group(0) @binding(0) var<storage,read_write> particles: array<Particle>;
@group(0) @binding(1) var<storage,read> heightfield: array<f32>;
@group(0) @binding(2) var<uniform> c: Config;
@compute @workgroup_size(64)
fn step(@builtin(global_invocation_id) id: vec3u) {
 if (id.x >= c.count) {return;}
 var p = particles[id.x];
 if (p.p.w <= 0.) {return;}
 p.v.y -= 9.81*c.dt;
 var next = p.p.xyz + p.v.xyz*c.dt;
 let x = i32(floor((next.x-c.originX)/c.cell));
 let z = i32(floor((next.z-c.originZ)/c.cell));
 if (x<0 || z<0 || x>=i32(c.width) || z>=i32(c.depth)) {p.p.w=0.; particles[id.x]=p;return;}
 let h = heightfield[u32(z)*c.width+u32(x)];
 if(next.y<=h && p.v.y<0.) {
  p.v.w+=1.; next.y=h+.004;
  p.v.y=-p.v.y*.22; p.v.x*=.45; p.v.z*=.45;
  if(p.v.y<.18){p.p.w=0.;particles[id.x]=p;return;}
 }
 p.p=vec4f(next,max(0.,p.p.w-c.dt));
 particles[id.x]=p;
}
`;

/** Deterministic, visual-only particles. The caller chooses bounded density. */
export function packFluidImpactParticles(seeds: readonly FluidImpactSeed[], perSeed: number): Float32Array {
  if (!Number.isSafeInteger(perSeed) || perSeed < 1 || perSeed > 32 || seeds.length > 256) throw new RangeError("invalid-spray-count");
  const packed = new Float32Array(seeds.length * perSeed * 8);
  for(let j=0;j<seeds.length*perSeed;j++){
    const seed=seeds[Math.floor(j/perSeed)]!;
    if (seed.position.length!==3 || !seed.position.every(v=>Number.isFinite(Math.fround(v))) || !Number.isFinite(seed.approachSpeed) || seed.approachSpeed<0 || seed.approachSpeed>12) throw new TypeError("invalid-impact-seed");
    const a=j*2.3999632297, r=.04+.009*(j%perSeed);
    const [x,y,z]=seed.position;
    packed.set([x+Math.cos(a)*r,y+.2,z+Math.sin(a)*r,1.2,Math.cos(a)*(.6+seed.approachSpeed*.45),.8+seed.approachSpeed*.5,Math.sin(a)*(.6+seed.approachSpeed*.45),0],j*8);
  }
  return packed;
}

/** Pack the documented shader uniform layout; heights are separate world metres. */
export function packFluidImpactConfig(count:number,width:number,depth:number,dt:number,cell:number,originX:number,originZ:number): ArrayBuffer {
  if (![count,width,depth].every(Number.isSafeInteger) || count<0 || count>8192 || width<1 || width>128 || depth<1 || depth>128 ||
      ![dt,cell,originX,originZ].every(v=>Number.isFinite(Math.fround(v)))||Math.fround(dt)<=0||dt>1/30||Math.fround(cell)<=0) throw new RangeError("invalid-spray-config");
  const buffer=new ArrayBuffer(32);new Uint32Array(buffer).set([count,width,depth]);new Float32Array(buffer).set([dt,cell,originX,originZ,0],3);return buffer;
}

/**
 * Stricter contact emission: an eligible receiving water cell must show actual
 * measured fill arrival over the supplied step interval. This excludes steady
 * supported cells whose V1 velocity estimate remains downward.
 */
export function collectFluidArrivalImpactSeeds(previous: FluidVoxelVolume, volume: FluidVoxelVolume, boundary: FluidBoundaryField, limit=256): FluidImpactSeed[] {
  if (!Number.isSafeInteger(limit)||limit<0||limit>256) throw new RangeError("invalid-impact-limit");
  if (previous.material!==volume.material || previous.sizeX!==volume.sizeX || previous.sizeY!==volume.sizeY || previous.sizeZ!==volume.sizeZ ||
    previous.voxelSize!==volume.voxelSize || previous.chunkKey.cx!==volume.chunkKey.cx || previous.chunkKey.cy!==volume.chunkKey.cy ||
    previous.chunkKey.cz!==volume.chunkKey.cz || previous.chunkKey.fluidBodyId!==volume.chunkKey.fluidBodyId ||
    previous.volumeFraction.length!==volume.volumeFraction.length) throw new RangeError("invalid-impact-previous");
  return collectImpactSeeds(volume,boundary,limit,previous);
}

/** Secondary spray from actual downward fill received in ordered GPU sweeps.
 * Converts the transferred fill per observation interval into a visual flux
 * speed proxy, not an independently solved velocity or pressure.
 */
export function collectTransportArrivalSeeds(volume:FluidVoxelVolume,boundary:FluidBoundaryField,arrival:Float32Array,dt:number,limit=256):FluidImpactSeed[]{
  if(arrival.length!==volume.volumeFraction.length||!Number.isFinite(dt)||dt<=0||dt>1)throw new RangeError("invalid-arrival-ledger");
  const proxy={...volume,velocity:new Float32Array(volume.velocity.length),foam:new Float32Array(volume.foam.length)};
  for(let i=0;i<arrival.length;i++){
    const transferred=arrival[i]!;
    if(!Number.isFinite(transferred)||transferred<0)throw new RangeError("invalid-arrival-ledger");
    if(transferred>.002){proxy.velocity[i*3+1]=-Math.min(12,transferred*volume.voxelSize/dt);proxy.foam[i]=Math.min(1,transferred*4);}
  }
  return collectFluidImpactSeeds(proxy,boundary,limit);
}
