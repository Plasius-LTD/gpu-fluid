/**
 * Conservative checkerboard voxel transport relaxation, isolated from the V1
 * pressure model. Disjoint pairs own all mutations on an axis per dispatch.
 * Not Navier–Stokes: vertical fill and lateral equalisation transfer fractions.
 */
export interface FluidTransportSweep {
  readonly sizeX: number;
  readonly sizeY: number;
  readonly sizeZ: number;
  readonly axis: 0 | 1 | 2;
  readonly parity: 0 | 1;
  readonly rate: number;
}
export function stepFluidTransportSweep(fractions: Float32Array, solid: Uint8Array, o: FluidTransportSweep): Float32Array {
  const dims=[o.sizeX,o.sizeY,o.sizeZ];
  if (dims.some(v=>!Number.isSafeInteger(v)||v<1||v>128)||fractions.length!==dims.reduce((a,b)=>a*b,1)||solid.length!==fractions.length||
      ![0,1,2].includes(o.axis)||![0,1].includes(o.parity)||!Number.isFinite(o.rate)||o.rate<0||o.rate>1) throw new TypeError("invalid-transport-sweep");
  const output=new Float32Array(fractions);
  if (output.some(v=>!Number.isFinite(v)||v<0||v>1)||solid.some(v=>v!==0&&v!==1)) throw new TypeError("invalid-transport-data");
  const strides=[1,o.sizeX,o.sizeX*o.sizeY];
  const stride=strides[o.axis]!;
  for(let i=0;i<output.length;i++){
    const coordinate=Math.floor(i/stride)%dims[o.axis]!;
    if(coordinate%2!==o.parity||coordinate+1>=dims[o.axis]!) continue;
    const j=i+stride;
    if(solid[i]||solid[j])continue;
    const a=output[i]!,b=output[j]!;
    const amount=o.axis===1?Math.min(1-a,b)*o.rate:(b-a)*.5*o.rate;
    output[i]=a+amount;output[j]=b-amount;
  }
  return output;
}

/** Match CPU reference arithmetic. The host schedules parity/axis passes in order. */
export const fluidTransportSweepWgsl=/* wgsl */ `
struct Config { sx:u32, sy:u32, sz:u32, axis:u32, parity:u32, rate:f32, pad0:u32, pad1:u32 }
@group(0) @binding(0) var<storage,read_write> fraction:array<f32>;
@group(0) @binding(1) var<storage,read> solid:array<u32>;
@group(0) @binding(2) var<uniform> c:Config;
@compute @workgroup_size(64)
fn sweep(@builtin(global_invocation_id) id:vec3u){
 let i=id.x; if(i>=c.sx*c.sy*c.sz){return;}
 let strides=vec3u(1u,c.sx,c.sx*c.sy);let dims=vec3u(c.sx,c.sy,c.sz);
 let stride=strides[c.axis];let coordinate=(i/stride)%dims[c.axis];
 if(coordinate%2u!=c.parity||coordinate+1u>=dims[c.axis]){return;}
 let j=i+stride;if(solid[i]!=0u||solid[j]!=0u){return;}
 let a=fraction[i];let b=fraction[j];var amount=(b-a)*.5*c.rate;
 if(c.axis==1u){amount=min(1.-a,b)*c.rate;}
 fraction[i]=a+amount;fraction[j]=b-amount;
}
`;

/** Pack validated host dispatch parameters without assuming a GPU device. */
export function packFluidTransportSweep(o: FluidTransportSweep): ArrayBuffer {
  if ([o.sizeX,o.sizeY,o.sizeZ].some(v=>!Number.isSafeInteger(v)||v<1||v>128)|| ![0,1,2].includes(o.axis)||![0,1].includes(o.parity)||!Number.isFinite(o.rate)||o.rate<0||o.rate>1) throw new TypeError("invalid-transport-sweep");
  const b=new ArrayBuffer(32);new Uint32Array(b).set([o.sizeX,o.sizeY,o.sizeZ,o.axis,o.parity]);new Float32Array(b)[5]=o.rate;return b;
}
