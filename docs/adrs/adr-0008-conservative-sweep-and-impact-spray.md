# Conservative test sweeps and secondary spray
Issue #49 introduces an independent ordered pair sweep, not a V1 rewrite or
full fluid PDE. Each dispatch has disjoint axis/parity write ownership. A
closed volume preserves mass to float roundoff; solid pairs never exchange.
CPU and WGSL use matching packing and arithmetic. Hosts supply valid fractions,
solid occupancy and checked uniforms and must sequence dispatches.
Spray seeds derive from actual V1 occupancy, velocity and foam. Secondary
particles carry no volume authority; a bounded heightfield provides approximate
gravity/contact/lifetime behavior. Renderer uses actual occupied lake extent,
while surface normals, materials and spray density remain artistic choices.
Prove CPU/GPU parity, conservation, disabled transfer, solid barrier, no-source
and no-contact controls on actual WebGPU before claiming GPU behavior.
