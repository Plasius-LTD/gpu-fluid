# Opt-in occupancy optics and dense impact visuals

Depth attenuation must use a ray through occupied water fractions, stopping
at the first dry cell or physical solid boundary. The CPU and WGSL DDA
implement the same bounded, straight path. Beer–Lambert coefficients are
in inverse metres; optical path metres are independent of display LOD.
No pressure, ray bending, volumetric scattering, or new bulk water is implied.
A renderer should attenuate only the visible entry face, and keep reflected
surface light separate from transmission. A single chunk is not global
cross-chunk optical transport; callers must supply an appropriate domain.

Dense GPU secondary spray uses actual measured transport arrival and contact
seeds. GPU slots have explicit maximum counts, lifetimes and independent
spawn and sprite caps. Droplets bounce or settle against a coarse heightfield;
mist drifts, rises and dissipates. These are non-mass-bearing visual particles,
not thermal boiling, an SPH fluid, or complete continuous collision detection.
No measured impact means no new spray. Existing particles decay even after
the source stops. Heightfield and physical occupancy remain caller-owned,
and sprites are compact soft alpha geometry, not per-particle meshes. Ripple
normals are a bounded visual response to the measured arrival, not a solved
wave equation. These opt-in paths preserve the prior default renderer and
solver contracts.
