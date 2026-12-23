# Royal Arena and Staunton library

## Regenerate

Back up previous outputs and hand edits first. The generator resets the scene. Use a new Blender process from the repository root. Local verification used Blender 5.2.5 with NumPy.

    npm ci
    npm run art:generate
    npm run art:validate

The generator saves assets/models/generated/royal-arena.blend with a 32-piece opening array, reusable masters, editable architecture and a separate Staunton | Studio comparison scene. The browser consumes apps/web/public/models/royal/manifest.json and fourteen self-contained GLBs. The board and hall are separate from the twelve color/type meshes. The dashboard preview is apps/web/public/court.webp. Refresh the preview separately after changing the art.

## Modeling conventions

One square spans one unit. Bases rest on the local ground plane, centered at the origin. Blender exports Z-up to glTF Y-up. The client rotates Black by half a turn. Keep square_a1 through square_h8 independently addressable. Match the same profile, mesh dimensions and orientation for both finishes. The gold cross and queen finial distinguish royal pieces.

| Piece | Approximate height | Recognition feature |
| --- | ---: | --- |
| Pawn | 0.778 | Spherical head and curved waist |
| Rook | 0.970 | Battlements |
| Knight | 1.116 | Horse muzzle, ears, mane and bent neck |
| Bishop | 1.191 | Diagonal cut through the mitre |
| Queen | 1.347 | Pointed crown |
| King | 1.511 | Raised cross |

The export batches gallery geometry by material while retaining editable source geometry. The browser supplies daylight, contact shading and warm light near the braziers. Verify the two armies from both seats and from an oblique angle. Inspect the bishop cut and knight profile in Studio.

## Acceptance

tests/validate-art.mjs verifies manifest sizes, GLB headers, embedded resources, grounded piece bounds, matching heights, relative heights and four king/rook paths at 2,001 positions each. The Playwright royal-art test checks actual model loads and moves a pawn. Set CI_ROYAL_REQUIRED=1 to require those models. The fallback case intercepts the manifest independently.

The fourteen runtime GLBs and their matching manifest are versioned together so a fresh checkout preserves the Royal appearance without Blender. The editable generated scene is still ignored by Git. CI regenerates and validates the exports and uploads royal-arena-preview. Keep the source scene out of the web root. Release the manifest and GLBs together.
