import type {FluidImpactSeed} from "./impact-spray.js";
const validVector=(v:readonly number[],size:number)=>v.length===size&&v.every(x=>Number.isFinite(Math.fround(x)));
export interface WaterImpactRipple {
 readonly center:readonly [number,number];
 readonly slope:number;
}
/** Visual wavefront driven by observed arrival/approach, not solved wave dynamics. */
export function createWaterImpactRipple(seeds:readonly FluidImpactSeed[]):WaterImpactRipple {
 if(seeds.length>256)throw new RangeError("invalid-ripple-seeds");
 let total=0,x=0,z=0;
 for(const s of seeds){
  if(!Number.isFinite(s.approachSpeed)||s.approachSpeed<0||s.approachSpeed>12||!Number.isFinite(s.foam)||s.foam<0||s.foam>1||!validVector(s.position,3))throw new RangeError("invalid-ripple-seeds");
  const w=s.approachSpeed*s.foam;total+=w;x+=s.position[0]*w;z+=s.position[2]*w;
 }
 return total<=0?{center:[0,0],slope:0}:{center:[x/total,z/total],slope:Math.min(.30,total*.035)};
}
/** Change only display normal within a bounded travelling radial envelope. */
export function evaluateImpactRippleNormal(n:readonly [number,number,number],position:readonly [number,number,number],ripple:WaterImpactRipple,ageSeconds:number):readonly [number,number,number] {
 if(!Number.isFinite(ageSeconds)||ageSeconds<0||ageSeconds>12||!validVector(n,3)||!validVector(position,3)||!validVector(ripple.center,2)||!Number.isFinite(ripple.slope)||ripple.slope<0||ripple.slope>.30)throw new RangeError("invalid-ripple");
 const dx=position[0]-ripple.center[0],dz=position[2]-ripple.center[1],distance=Math.hypot(dx,dz),front=2.2*ageSeconds;
 if(ripple.slope<=0||distance<1e-5||distance>=front||n[1]<.3)return n;
 const envelope=Math.min(1,(front-distance)/.23)*Math.exp(-distance*.65-ageSeconds*.4);
 const slope=Math.sin(distance*2*Math.PI/.42-ageSeconds*2*Math.PI*2.2/.42)*ripple.slope*envelope;
 const x=n[0]+dx/distance*slope,z=n[2]+dz/distance*slope,len=Math.hypot(x,n[1],z);
 return [x/len,n[1]/len,z/len];
}
