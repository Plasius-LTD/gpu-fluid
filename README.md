# @plasius/gpu-fluid

[![npm version](https://img.shields.io/npm/v/@plasius/gpu-fluid.svg)](https://www.npmjs.com/package/@plasius/gpu-fluid)
[![Build Status](https://img.shields.io/github/actions/workflow/status/Plasius-LTD/gpu-fluid/ci.yml?branch=main&label=build&style=flat)](https://github.com/Plasius-LTD/gpu-fluid/actions/workflows/ci.yml)
[![coverage](https://img.shields.io/codecov/c/github/Plasius-LTD/gpu-fluid)](https://codecov.io/gh/Plasius-LTD/gpu-fluid)
[![License](https://img.shields.io/github/license/Plasius-LTD/gpu-fluid)](./LICENSE)
[![Code of Conduct](https://img.shields.io/badge/code%20of%20conduct-yes-blue.svg)](./CODE_OF_CONDUCT.md)
[![Security Policy](https://img.shields.io/badge/security%20policy-yes-orange.svg)](./SECURITY.md)
[![Changelog](https://img.shields.io/badge/changelog-md-blue.svg)](./CHANGELOG.md)

Continuity-aware fluid simulation and rendering contracts for Plasius WebGPU
stacks.

Apache-2.0. ESM + CJS builds. TypeScript types included.

## Install

```bash
npm install @plasius/gpu-fluid
```

## Browser Demo

```bash
npm run demo
```

Then open `http://localhost:8000/gpu-fluid/demo/`.

`npm run demo` now serves a browser-based 3D harbor validation scene focused on
fluid continuity. The existing console example remains available via
`npm run demo:example`.

The demo now validates:

- directional wave continuity rather than in-place standing oscillation
- ship wakes and hull pressure on the near-field surface
- collision ripple propagation when rigid bodies interact
- continuity retention as the representation band shifts by distance

## What It Solves

- Provides chunked voxel-volume fluid state for near-field water, lava, and
  sludge simulation.
- Provides deterministic V1 solver helpers for advection, pressure projection,
  solid boundary coupling, sources/sinks, foam masks, and free-surface
  extraction.
- Ships WGSL kernels for the V1 GPU stage path: `volume_advection`,
  `pressure_projection`, `boundary_coupling`, `free_surface_extraction`,
  `surface_band_update`, and `foam_spray_mask`.
- Defines near, mid, far, and horizon fluid representation bands.
- Preserves wave and foam continuity so distant fluid does not visibly pop when
  band selection changes.
- Separates stable physics snapshot inputs from derived visual fluid state.
- Emits worker-manifest DAGs compatible with `@plasius/gpu-worker`.
- Emits performance metadata compatible with `@plasius/gpu-performance`.
- Keeps representation bands as render outputs derived from simulation state,
  rather than the source of truth for fluid behavior.

## Usage

```ts
import {
  createFluidBoundaryField,
  createFluidSimulationChunkKey,
  createFluidSimulationRenderSnapshot,
  createFluidVoxelVolume,
  createFluidWavefrontSceneSourceAdapter,
  createFluidRepresentationPlan,
  createFluidSimulationPlan,
  getFluidWorkerManifest,
  selectFluidRepresentationBand,
  stepFluidSimulation,
} from "@plasius/gpu-fluid";

const chunkKey = createFluidSimulationChunkKey("harbour-ocean", 0, 0, 0);
const boundary = createFluidBoundaryField({
  chunkKey,
  sizeX: 32,
  sizeY: 16,
  sizeZ: 32,
  solid: (_x, y) => y === 0,
});
const volume = createFluidVoxelVolume({
  chunkKey,
  sizeX: 32,
  sizeY: 16,
  sizeZ: 32,
  material: "water",
  initialVolumeFraction: (_x, y) => (y < 4 ? 0.8 : 0),
});
const stepped = stepFluidSimulation(volume, { boundary, dt: 1 / 30 });
const renderSnapshot = createFluidSimulationRenderSnapshot(
  stepped.volume,
  stepped.step
);

const representationPlan = createFluidRepresentationPlan({
  fluidBodyId: "harbour-ocean",
  kind: "ocean",
  profile: "interactive",
  supportsRayTracing: true,
  nearFieldMaxMeters: 45,
  midFieldMaxMeters: 160,
  farFieldMaxMeters: 700,
});

const activeBand = selectFluidRepresentationBand(72, representationPlan.thresholds);
const activeRepresentation = representationPlan.representations.find(
  (entry) => entry.band === activeBand
);

console.log(activeBand, activeRepresentation?.material.ior);

const simulationPlan = createFluidSimulationPlan("interactive");
const workerManifest = getFluidWorkerManifest("interactive");

const adapter = createFluidWavefrontSceneSourceAdapter({
  fluidBodyId: "harbour-ocean",
  representation: activeRepresentation!,
  mesh: {
    positions: [-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1],
    indices: [0, 1, 2, 0, 2, 3],
  },
});

console.log(
  simulationPlan.snapshotSource.stage,
  workerManifest.jobs.length,
  adapter.mesh.materialId,
  renderSnapshot.freeSurface.indices.length
);
```

## Voxel Fluid Solver

The V1 solver is chunk-oriented and designed for terrain-coupled gameplay:

- `FluidVoxelVolume` owns volume fraction, pressure, velocity, temperature, and
  foam buffers for one material in one simulation chunk.
- `FluidBoundaryField` marks solid voxel terrain and collider cells that block
  flow.
- `FluidSourceSink` events add or drain volume for mining, waterfalls,
  sinkholes, lava vents, and gameplay tools.
- `stepFluidSimulation(...)` provides the deterministic CPU/reference step used
  by tests and non-WebGPU fallbacks.
- `src/fluid-solver.wgsl` provides the matching GPU stage entry points for
  worker integration and renderer pipelines.

The package prioritizes water and lava. Sludge shares the same solver with
different material and viscosity defaults.

## Continuity Model

Fluid bands are expected to share a common continuity group and wave-field
identity. Each band retains a non-zero amplitude and frequency floor from the
same shared source so large-form motion continues to read consistently when the
view changes:

- `near`: full live surface, highest mesh density, highest update rate
- `mid`: simplified live surface, reduced cost, same shared wave identity
- `far`: merged or tiled proxy surface, lower update cadence, same low-frequency
  wave presence
- `horizon`: horizon shell or distant proxy with retained directional motion

The continuity model is designed so the visual answer changes in fidelity, not
in whether waves exist at all.

## Worker and Performance Integration

The package emits multi-root DAG manifests rather than flat FIFO job lists.

Typical roots:

- `snapshot-ingest`
- `spectrum-advance`

Typical downstream joins:

- `volume-advection` depends on the stable snapshot
- `pressure-projection` depends on volume advection
- `boundary-coupling` consumes projected volume and solid constraints
- `free-surface-extraction` emits renderable fluid surfaces
- `surface-band-update` joins the extracted surface with the shared spectrum
- `foam-spray-mask` joins extracted surfaces and band updates
- `near-surface`, `mid-surface`, `far-proxy`, and `horizon-shell` consume the
  simulation-derived surface state

Each job carries:

- worker queue metadata for `@plasius/gpu-worker`
- performance levels and ray-tracing-first metadata for
  `@plasius/gpu-performance`
- debug metadata suitable for future `@plasius/gpu-debug` adoption

## Wavefront Material Contract

Each representation now also carries deterministic water-material and
water-medium defaults so fluid surfaces can describe more than motion:

- `material.ior`, `material.transmission`, `material.roughness`
- `material.foam`, `material.foamAmount`, and `material.caustics`
- `medium.absorption`, `medium.scattering`, and attenuation settings

`createFluidWavefrontSceneSourceAdapter(...)` bundles those descriptors with
positions, normals, tangents or tangent-generation hints, UV or derivable-UV
metadata, indices, representation band, and RT participation so the renderer
can ingest a fluid surface as a stable scene-source payload.

## Package Scope

`@plasius/gpu-fluid` currently provides:

- chunked voxel-volume fluid state
- deterministic V1 CPU/reference fluid stepping
- V1 WGSL solver kernels and exported shader asset
- free-surface extraction and render-snapshot helpers
- fluid representation-band planning
- continuity envelope generation
- stable snapshot and scene-preparation planning
- worker-manifest and budget-contract generation

Renderer pass execution, debug transport, analytics delivery, and full
engine-side scheduling remain integration responsibilities.

## Development

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

<!-- BEGIN PLASIUS RELEASE INTEGRITY -->
## Release integrity

CI keeps the administrative contributor registry outside Git and npm package
artifacts using exact, case-normalised path checks. CI runs on approved
self-hosted runners for same-repository pull requests and `main`; fork PR code
is denied. Publication uses the GitHub-hosted `production` job with Node 24 and
npm 11.5.1 or newer. It is token-free and proceeds only while the prepared SHA
is the exact `main` head after successful push-triggered CI. Do not dispatch CD
until the npm trusted-publisher binding is verified.
<!-- END PLASIUS RELEASE INTEGRITY -->

## Automatic npm releases

Run `.github/workflows/cd.yml` on `main` with `phase=prepare` and the intended
version bump. The schema-template pipeline prepares release metadata through a
pull request, waits for CI on that exact main commit, then publishes the sealed
package through npm trusted publishing in the `production` environment.
Normal privacy, audit, tests, coverage and artifact checks run automatically.
No separate release-owner or dependency-coordination admission is required.

`npm run privacy:check` checks repository path metadata. `npm run test:privacy`
tests the policy and release contract. `npm run pack:check` checks the package
against the reviewed inventory in `scripts/package-artifacts.json`; update that
inventory deliberately when public package files change. Add real notes under
`Unreleased`; only the release pipeline promotes them to a versioned section.

## Tokenless release guards

Publication uses the owning repository main `cd.yml` and protected production
environment with GitHub OIDC. The pinned client, final main check and isolated npm
configuration are covered by executable release-boundary tests. See
[the release design](docs/design/tokenless-release-guards.md) (Task #46).

### Waterfall validation primitives

`collectFluidImpactSeeds` derives bounded visual spray seeds from V1 downward
velocity, foam and a supported receiver (solid or near-full water). This
occupancy/approach evidence is not a solved physical impulse. For emission,
prefer `collectFluidArrivalImpactSeeds(previous, current, boundary)` to require
measured fill increase and exclude stationary downward estimates. The
`fluidImpactSprayWgsl` secondary kernel integrates visual, non-mass-bearing
particles with gravity, lifetime, and a coarse heightfield contact. Hosts own
buffer admission, dispatch, timing and readback. Keep substeps small; it is not
a continuous swept-volume or exact voxel collision solver.

`stepFluidTransportSweep` and `fluidTransportSweepWgsl` provide an independent
conservative disjoint-pair relaxation primitive. Schedule both checkerboard
parities and desired spatial axes in ordered dispatches. Vertical sweeps fill
available cells below, lateral sweeps equalize paired fill. Solid pairs are
excluded. The source-free reference preserves total fill to floating-point
roundoff. This is actual volume transfer, but is **not** a full pressure,
free-surface velocity or Navier–Stokes solution and does not replace V1.

### Smooth, fine water surfaces

`extractSmoothFluidSurface` reconstructs a continuous 3D visual isosurface
from the actual 3D fraction field, including descending and side surfaces.
Optional one/two visual box smoothing passes and interpolated scalar-gradient
normals produce a continuous silhouette without changing authoritative fluid
fractions. Solid sample centers remain empty; crossings toward solids are
clamped to the halfway plane; nearest solid boundary classification extends through exterior ghost samples for clipping (outside scalar still zero). It is not exact collision geometry and does not
assert that isosurface enclosed volume equals the original cell-fill integral.

For actual WebGPU compute meshing, pack options with
`packSmoothFluidSurfaceConfig`, run `fluidSmoothFieldWgsl` as distinct ping-pong
passes, then `fluidIsoSurfaceWgsl` on the smoothed field. Use
`getSmoothFluidSurfaceDispatch` for bounds-aware dispatch. Each output vertex
has two vec4s (position, normal). Clear the 8-byte atomic attempt/overflow
counter before dispatch; read overflow first and reject truncated output.
GPU append order is not game-state authority. For empty geometry accept count
zero; never allocate or read beyond the capacity. For two-pass smoothing use
consistent padded scalar samples across tile ownership; adjacent ranges use
exclusive max cube-base indices and the same field/origin, retaining unchanged
tile buffers. Across chunk boundaries the caller needs a shared halo at least
four samples deep for two passes plus gradient/interpolation. This primitive
does not fetch other chunks or reconcile authoritative edits.

`fluidTransportSourceWgsl` adds fill in an explicit bounded cell box. Match its
CPU reference `applyFluidTransportSource` and inspect source-free mass after
ordered sweeps. `fluidTransportArrivalSweepWgsl` records transferred downward
fill into the actual receiving cells; clear the arrival ledger before each
observation interval. `collectTransportArrivalSeeds` derives visual spray from
this ledger at supported receivers and explicitly labels flux-derived approach
speed a visual proxy, not a solved velocity. Keep source injection, transport,
mesh, packing, rendering and particle readback performance measurements
separate. No direct GPU-to-native-raster mesh adoption is claimed: current
consumer uses bounded readback and host repacking.

### Occupancy optics and dense secondary spray

`estimateWaterOpticalPath` and `waterOpticalPathWgsl` estimate a bounded
straight path through the current water volume; `waterBeerLambertTransmission`
returns linear RGB transmission for an explicit per-metre absorption profile.
The optical path includes partial fill and stops at dry/solid exit. It is not
refraction or scattering, nor a replacement for a conserved volume solver.

`packDenseImpactSeeds`, `packDenseSprayConfig`, `denseImpactSprayWgsl`,
`packDenseSpriteConfig` and `denseImpactSpriteWgsl` support up to 100,000 GPU
visual slots with a separately bounded compact soft-sprite output. The input
must come from measured transport/contact arrivals, not a decorative emitter.
Visual mist and drops do not add water mass. Coarse heightfield contacts,
lifetimes, spawn limits, and sprite caps are explicit. The four GPU counters
are attempted dead-slot reservations (not successful spawns), contact events,
settled droplets, and actual living slots. `createWaterImpactRipple`
and `evaluateImpactRippleNormal` provide bounded visual normal variation
from those same measured arrivals, not a solved fluid wave.


### Authoritative collision boundary transactions

`createFluidBoundaryEditorV1(boundary, revision)` admits small, ordered
**already-projected aggregate solid-occupancy** changes into an exact existing
fluid grid. The host must authorize the edit, verify immutable PVOX collision
and world placement state, project the union of actual collision occupancy
(including overlapping placements and terrain) and supply expected/new cell
bits. A shell-only or visual LOD mesh is not valid authoritative collision.
The editor does not load or authorize PVOX assets and cannot verify a host's
projection. Its revision is the chunk's aggregate collision revision, not a
placement's individual journal revision.

```ts
const editor = createFluidBoundaryEditorV1(boundary, 0);
const staged = editor.apply({
  schemaVersion: 1,
  chunkKey: boundary.chunkKey,
  sizeX: boundary.sizeX,
  sizeY: boundary.sizeY,
  sizeZ: boundary.sizeZ,
  voxelSize: boundary.voxelSize,
  expectedRevision: 0,
  resultingRevision: 1,
  source: {
    placementId: "example-block",
    baseContentHash: "a".repeat(64), // example only: verified base content digest from host
    gridVersion: "grid-v1",
    operationId: "place-block-1",
  },
  cells: [{ index: 1, expectedSolid: 0, resultingSolid: 1 }],
}, { revision: 0, volume });
const nextBoundary = staged.snapshot.boundary;
const nextVolume = staged.fluid.volume;
// Submit nextVolume + nextBoundary together to the existing solver / transport.
```

A wet placement requires an explicit `relocateTo` six-neighbour index which
is currently open, remains open, is exactly dry and is not claimed by another
source in the same delta. The entire source fluid cell is transferred bit for
bit (fill, pressure, velocity, temperature, foam), then the solid source
is cleared of fluid and dynamic state. No fractional arithmetic or implicit
sink is used during the edit. Unsafe displacement rejects the whole edit;
no water is concealed inside a new solid. Removing a solid opens capacity
without creating fluid. Dirty cell bounds include relocation destinations.

Only the matching chunk/grid and current revision can advance; an exact
immediately preceding operation can replay without another displacement when
the caller supplies the current volume revision. Conflicting recent operation
IDs, old revisions, missing/invalid fields, non-canonical cell order, occupancy
mismatch, unsafe relocation and precommit abort reject without changing
editor state or input arrays. Operation IDs are unique per host chunk; a host
owns durable idempotency/authorization/audit state for earlier operations.
The returned pair and safe source correlation fields belong to the successful
in-memory transaction; the host must persist/upload the pair together and
must not reuse stale volume data. This does not couple porosity, heat transfer,
phase, contamination or material wetness; those and upstream projection remain
tracked separately. See [ADR-0011](docs/adrs/adr-0011-revisioned-fluid-boundary-transitions.md).

### Checked finite liquid/solid-phase preparation

`prepareFluidPhaseSettlementV1` prepares a detached integer liquid/solid-phase
ledger, collision boundary and liquid volume under one expected/resulting
revision. A trusted host supplies the reviewed **signed integer conversion**
and canonical per-cell deltas; the package does not decide effects, ownership,
thermal thresholds, density or permission. The cell capacity is host-supplied
(1–1,000,000 exact integer units to keep Float32 projection unambiguous). The
ledger covers the exact current fluid grid and carries a separate non-phase
terrain solid mask. A non-phase solid cell cannot carry liquid or phase units.

Native fluid index order is `x + sizeX*(y + sizeY*z)`. Do not reinterpret
world-generator VoxelChunk arrays, which use `x + sizeX*(z + sizeZ*y)`.
`worldVoxelIndexToFluidIndexV1(worldIndex, grid)` maps a validated index
between the two orders; transpose every scalar and velocity tuple, not just
the occupancy mask. The host owns this geometry and its placement evidence.

```ts
const next = prepareFluidPhaseSettlementV1(current, {
  schemaVersion: 1,
  source: verifiedHostSource,
  expectedRevision: current.ledger.revision,
  resultingRevision: current.ledger.revision + 1,
  phaseDeltaUnits: approvedSignedTotal,
  cells: approvedSortedConversions,
}, { signal });
// Atomically CAS next.ledger, next.snapshot and next.fluid, plus the admitted
// effect/caster and operation receipt, using the existing authoritative host.
```

Each conversion preserves local integer liquid + phase units exactly. Full
phase capacity alone creates a binary phase blocker: liquid is converted
before the existing editor closes that now-dry cell, and melting opens the
blocker before adding released liquid. Partial phase remains an explicit
non-solid residual, never an implicit full collider. Actual liquid fractions
must be the exact Float32 projection of the ledger; no water relocation or
replacement-water brush source is synthesized. Affected cells must have zero
velocity and foam. Temperature is preserved and derived pressure cleared for
host recomputation. Latent heat, density expansion and partial-solid geometry
are not modeled here.

The current binary transport kernel cannot respect fractional phase capacity
or untracked cross-chunk flux. `assertFluidPhaseTransportReadyV1` rejects
partial phase and open boundaries before dispatch. After a trusted, scoped
conservative transport executes, `reconcileFluidPhaseTransportV1(current,
transportedVolumeAtCurrentRevision, request, {signal})` prepares a new
revision only when each resulting Float32 fraction uniquely reconstructs an
integer quantity, no solid contains liquid, and total liquid units are exactly
unchanged. It does not validate the provenance or locality of the trusted
transport computation, admit external sources/sinks, or round drift into mass.
Reject an unsupported result rather than commit it. Full phase blockers
remain fixed through reconciliation.

The returned preparations are detached and pure, including sorted dirty
quantity-cell indices. Reprepare an identical operation on the exact base for
deterministic replay; after commit, stale revisions reject. The host must
deduplicate durable operation IDs before revision CAS, and update the
non-phase terrain mask and all three snapshots together when external
placements change. Never treat these helpers as authorization or durable
storage. See [ADR-0012](docs/adrs/adr-0012-finite-phase-settlement.md).

Independent packed consumer: install the candidate archive in a fresh folder
alongside published `@plasius/spellcraft@0.5.0`, `@plasius/gpu-world-generator@0.2.0`,
`@plasius/gpu-physics@0.2.0` and `@plasius/gpu-model-renderer@0.9.0`, copy
`demo/phase-ledger-native-consumer.mjs` and run it with Node 24+. The optional
physical WebGPU transport probe uses an already-installed Playwright:
`npm run build && PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node tests/browser/phase-transport-physical-probe.mjs`.
