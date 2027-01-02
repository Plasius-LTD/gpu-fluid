# ADR-0012: Finite phase settlement at revisioned fluid boundaries

Status: Accepted for candidate package implementation (Task #60, downstream
host adoption and ordinary release evidence separate).

## Context

ADR-0011 intentionally preserves liquid volume through collision placement;
it cannot consume a wet cell to form a new solid phase and must not relocate
the entire liquid on freeze. The public native material solver supplies binary
solid boundaries and Float32 liquid fill, not integer liquid+solid-phase
authority or fractional-solid collision. Existing world-generator VoxelChunk
storage x,z,y differs from fluid x,y,z storage. An application must not turn a
phase change into a water-source brush or reinterpret the world buffer.

## Decision

A bounded pure preparation consumes a trusted host-owned revisioned ledger,
current aggregate collision mask, fluid snapshot and signed reviewed
per-cell conversions. Separate terrain occupancy prevents releasing a
non-phase collider. Each cell conserves exact integer total, and all three
snapshots must share exact grid/revision; the present liquid fraction must
exactly equal its integer projection. The aggregate conversion must match
the sum of strictly ordered, same-sign nonzero entries. Bound technical
capacity to 1–1,000,000 units per cell, grid axes 128, conversions 4096;
these are precision/allocation limits, not world values.

Prepare a detached copy, converting liquid before a full phase cell closes
and releasing melted liquid after the existing boundary editor opens it.
No displacement, hidden fill or additional source. Partial phase remains
non-solid; changed cells must be quiescent (no velocity or foam) because
momentum and latent heat are not solved by this package; clear derived pressure
and preserve temperature. The host reviews density and effect semantics
independently. The world-to-fluid index mapping is explicit and checked.

Use existing transport only on a closed grid with no partial-phase residual.
For trusted already-produced transport, reconcile exact unique integer
quantities from Float32 results (not arbitrary rounding), keep solid phase
fixed, require zero fill in blockers, same material and exact total liquid
conservation. Any unsupported transfer, drift, spatial/provenance uncertainty
or open flux must remain uncommitted; host owns actual execution proof.
Do not claim mobile partially frozen flow or general thermal physics.

The pure helper has no durable receipt store or authority; a host does CAS
of reviewed caster/material effects, ledger, boundary, fluid and operation
receipt together. A failed/aborted preparation has no input mutations.
Repreparing a base is deterministic; admission against an already-advanced
revision rejects. External terrain/placement edits must reconcile the
non-phase mask and all state at a new revision.

## Evidence and consequences

Requirement-first tests cover whole/fractional conversion, blocked transport,
drain and reopening, strict input/identity/revision/abort/motion/control
failures, unverified float/fraction/mass and copy isolation. Independent ESM/CJS
consumer composes existing spellcraft 0.5.0 finite phase fixture with actual
world-generator 0.2.0 VoxelChunk collision/occupancy, native model query and
published physics sweep. It explicitly transposes world index 31 to fluid
index 26 (same xyz), sees 0/3/9/0 Ice cells and actual support height change,
9000 exact water units, partial residual 900/100, and deterministic replay.
A separate non-zero-z native WGSL transport probe verifies CPU/GPU agreement
on physical hardware, partial-phase admission denied, whole Ice blocking
movement and melted liquid draining before incoming water enters. No new
spell, model provider, source water, host grants, deployment or sites.
