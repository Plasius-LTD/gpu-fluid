# ADR-0011: Revisioned aggregate collision boundary edits

Status: Accepted implementation candidate; protected release/host adoption pending.
Task gpu-fluid#57, first independent slice of #36; site Story #2013, Feature
#2012, Epic #902. Existing asset pipeline flags and capabilities unchanged.

## Context and decision

Released gpu-fluid 0.2.0 creates copied solid fields, but neither its near-field
solver nor its conservative CPU/WGSL transport has a placement-update transaction.
Setting a wet cell's solid bit directly leaves the existing positive fraction
trapped in that cell (and the smoothed surface hides it). Treat a placement delta
as an admission transaction over an exact current fluid chunk and volume, not a
new shader or visual effect.

Released asset-contracts 0.9.0 owns the canonical PVOX placement-edit journal,
including baseContentHash, placementId, gridVersion, operationId and placement
revision. The released gpu-model-voxel 0.2.0 decoded static output explicitly has
geometryMode "shell". This slice must not infer a complete physical interior
from shell/render occupancy. The authorized host projects its verified collision
union (terrain and all intersecting placements) into this grid and supplies
only the exact changed aggregate bits and bounded safe placement correlation
fields. Fluid owns the aggregate chunk collision revision, separate from the
placement journal revision. Existing packages remain owners of validation,
catalog identity, placement journals and spatial projection; no duplicate
decoder or new dependency is introduced. Host flags, grants and checks remain
unchanged. No model bytes, provider URLs, authentication data or raw asset
artifacts enter the API.

## Transaction contract

Editor copies its initial boundary; exactly matching chunk key, dimensions and
voxel size are required for each delta and matching current volume revision.
Strict sorted unique changed indices carry expected and resulting binary solid
bits. An empty projection may advance revision, e.g. removing one overlapping
placement leaves the union unchanged. Do not clear overlap by toggling
an unprojected placement bit. Revisions are safe nonnegative integers with
an exact +1 transition. Retain only the preceding canonical bounded operation
receipt. Its exact replay returns current volume/occupancy with no new transfer;
stale or conflicting input fails closed. Unique operation IDs and durable
history beyond that single receipt belong to the trusted host.

Dry placements and removals preserve fractions. A wet placement requires an
explicit six-connected adjacent receiving cell open before/after the edit,
exactly dry, not shared by another relocating source. Copy the full source
fluid cell (fill, pressure, velocity, temperature, foam); reset the newly
occupied source's fraction and dynamic channels; return its temperature to
the dry receiver's prior ambient sample. Reject rather than invent displacement
when no admissible destination exists. This is a conservative restricted
placement transfer, not a pressure impulse simulation or heat/phase conversion.
No fractional arithmetic is performed: the multiset of nonzero Float32
fraction bit patterns is identical before/after even for subnormal fractions.
Dirty bounds include all changed and relocated cell indices. The unchanged
CPU/WGSL sweep consumes returned occupancy and fraction state together.

Admission validates binary solid data, exact grid identity, revision, finite
typed volume channels and existing solid cells empty. Shared memory fields
are rejected to avoid concurrent modification of the synchronous transaction.
Bound axes 1..128 and changes 0..4096; worst-case grid 128³ cells. The
controller owns one copied occupancy array and one bounded receipt. Successful
transition creates one new complete volume (seven Float32 channels including
three velocity components), and bounded occupancy copies at the API boundary.
All validation, allocations and abort check precede the in-memory commit.
Failure leaves editor state and caller input intact; callers own durable save,
GPU upload of the returned revision pair, and reconciliation after process
failure. Abort is precommit only, not cancellation of already committed work;
no async work or timer is introduced.

## Evidence

The requirement tests originally failed because no revisioned boundary API
existed. Tests cover placement blocking actual downward transport, removal
restoring it, explicit adjacent wet relocation retaining exact fraction bits
and fluid channels, dry removal, multiple relocations including Float32
subnormal, occupied/solid/non-neighbour/duplicate destinations, stale and
conflicting replay, current volume requirement, incorrect grid and expected
occupancy, aborted/invalid/overbudget/malformed input, rejected shared memory,
and defensive ownership. CPU/GPU tests use existing transport rather than
a visual proxy. The optional local physical qualification in
`tests/browser/boundary-transport-physical-probe.mjs` uses the built ESM and
an existing Playwright installation. On Apple Metal-3 WebGPU, the original
downward flow, blocked dry placement, reopened flow and explicitly relocated
wet placement matched CPU output bit-identically (0.699999988079071 fraction
preserved in all four). No uncaptured GPU errors; unsafe wet placement failed
and recent replay was idempotent. This is physical compute readback evidence,
not hosted gameplay, complete PVOX projection or material/thermal coupling.

Remaining #36 includes verified occupancy projection from fully validated
solid collision assets, placement/deformation integration, environmental
wetness/permeability/porosity/temperature/phase/contamination coupling and
host adoption. No release or flag changes have been performed.
