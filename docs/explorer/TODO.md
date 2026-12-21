# Explorer backlog

## Deferred — iteration 3, architecture changes

The existing Changes panel, CLI diff, version swap and impact drill-down shipped in
`3d94077`. Keep them available. Defer the following work until a comparison
workflow is prioritized.

- Design a combined Before/After diagram with accessible change labels, stable
  placement, removed nodes and links, and a changes-only filter.
- Include unchanged contracts and edges in Show unchanged (currently entities only).
- Keep deleted declarations inspectable in Before and added ones in After.
  Link individual changed operations and fields to Impact for the appropriate version.
- Verify large diffs, source-only moves, partial catalogs and CLI parity before rollout.
