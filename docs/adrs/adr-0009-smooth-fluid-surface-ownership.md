# Fine smooth fluid surface ownership
Issue #51 adds actual GPU volume input, downward transfer ledger, visual
surface smoothing and CPU/GPU marching tetra extraction. Occupancy remains
authoritative; mesh is display-only. Smoothing and gradients sample a shared
padded field; neighboring ownership ranges partition cube bases exactly.
Two smoothing passes require four samples of shared halo across a brick seam
for consistent neighboring gradients and interpolation. No local out-of-grid
seam closure should be published as a true cross-chunk surface. The caller
owns invalidation, caching, dirty ranges, and merging/retention of buffers.
GPU extraction reserves compact triangle vertices with atomic overflow checks;
never present incomplete output. The position/normal geometry is equivalent
to CPU within float precision, not serialized order. Visual bounded source box,
arrival ledger, approximate contact droplets, and surface appearance do not
claim pressure or Navier–Stokes behavior. A coarse reference / coarse smooth /
fine smooth comparison uses the same fine GPU field, conservative coarse block
averages, and actual measured render results. Use local fine bounds rather
than mandating global cubic detail.
