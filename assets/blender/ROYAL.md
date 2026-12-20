# Royal Arena art pipeline

The daylight court combines warm porcelain and gunmetal armies, contrasting marble tiles, champagne gold, ivory columns, crimson standards and a sunlit gallery. The generator authors the geometry and packs the textures locally.

## Generate

Back up any existing generated outputs before running Blender in a separate headless process. Locally verified with 5.2.5.

    blender --background --python-exit-code 1 --python assets/blender/generate_royal_arena.py

Creates assets/models/generated/royal-arena.blend (editable scene with 32 arranged pieces and reusable masters), and apps/web/public/models/royal/ with 12 unique piece GLBs, board.glb, hall.glb and manifest.json. One square = one world unit, Blender Z up -> glTF Y up. Each piece base rests on y=0, at the square center; 64 board squares named square_a1 through square_h8. Dark pieces rotate by pi in the client. Asset generation is safe only in a separate background process.

GLBs and .blend are generated build outputs, not checked into Git. CI exports them before Vite build and publishes an artifact with the Blender scene, GLBs, and browser screenshots. To run locally without Blender, the original procedural renderer remains available as fallback. Do not serve the source .blend to browsers.

## Inspect and verify

Open the saved scene in camera view. The starting army links to the hidden masters. The hall has folded crown standards, an arched colonnade, satin marble paving and paired braziers. Three.js places warm lights above the exported bowls and redraws when the board, camera or viewport changes. Flames are static.

Run the database migrations against a disposable PostgreSQL database. With the API and web ports free, set CI_ROYAL_REQUIRED=1 and run npm run test:browser -- --workers=1. The royal test checks all 14 downloads, requires the validated GLB scene, plays e2–e4 and writes both views to test-results. The fallback test intercepts the manifest separately.
