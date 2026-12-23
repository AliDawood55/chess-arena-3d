# Royal cosmetic shop

## Scope

The website has a distinct, responsive Royal Shop alongside the existing XP-based board collection. All 20 original fantasy sets include 12 grounded white/black Blender piece masters, individually sculpted collars, insignia and upper crests, a matching board palette/finish, and a Blender-generated decorative apron. Previews are real Blender Workbench renders. The classic Royal hall, base board geometry, piece silhouettes, clocks, move targets, rules, AI and server match state are preserved. Two-dimensional play uses the selected palette and classic readable glyphs, not 3D geometry.

## Economy

This is a **non-cash, non-transferable cosmetic currency**, separate from existing ranked coins. Each account has a one-time deterministic 120-gem allowance; each existing eligible private-match cosmetic XP event contributes 20 gems. The existing cap is three eligible events daily (one per opponent per UTC day; at least 16 half-moves; authoritative completed games only). No new ranked rewards, withdrawals, real-money purchases, trading, loot boxes or competitive benefits are enabled. Prices range from 60 to 360 gems and are owned by the server catalog.

A user's balance is the allowance plus earned cosmetic gems minus actual recorded purchase prices. A unique purchase key and locked user/session transaction prevent duplicate charges, cross-account access, overspending and races with erasure. Equipping requires ownership and does not spend gems. Restoring the original design resumes the separately equipped collection board. Account erasure removes purchase and equipment records. No purchase details or account data are sent to external providers.

## Art source and pipeline

Canonical design data: assets/blender/shop_catalog.json. The API's typed catalog is checked against it by shop:validate. Each generated GLB and PNG is tracked under apps/web/public/models/shop; the original 14 Royal GLBs are unchanged.

With Blender 5.2 on PATH:

    npm run shop:generate
    npm run shop:validate
    blender --background --python-exit-code 1 --python assets/blender/build_shop_library.py

The editable, compressed library is saved locally to assets/models/generated/royal-shop.blend (20 showroom scenes). It is reproducible and ignored by Git. Runtime GLBs are under 3 MiB individually, fetched only for the equipped pack, decoded with the existing Three.js loader, and released when replaced. The catalog uses lightweight, lazy-loaded PNG previews. Missing/corrupt packs preserve playable original pieces. Source art remains separated from the live game state.

## API and migration

Migration 021_cosmetic_shop.sql adds shop_purchases and shop_equipment. Run npm run db:migrate before using the updated API. The standard web-cookie routes are:

- GET /api/v1/shop/catalog — public catalog
- GET /api/v1/me/shop — balance, ownership, equipment
- POST /api/v1/me/shop/buy — {packId}
- POST /api/v1/me/shop/equip — {packId}, or null to restore the original

Server verifies the web session, exact Origin, server-owned pack ID, price and ownership. No real-money provider integration exists. This first release is web/PWA only; native distributions deliberately keep the shop hidden until native authentication, asset packaging and physical-device acceptance are reviewed.

## Verification

Use a disposable local PostgreSQL database. Run npm run shop:validate, npm run art:validate, npm run check, npm test, npm run test:api, npm run build, and npm run test:browser -- tests/browser/cosmetic-shop.spec.js tests/browser/royal-art.spec.js tests/browser/board-collection.spec.js. The browser suite verifies real purchase, equipment persistence, actual 3D loading, legal moves, 2D palette and Arabic mobile layout. The asset validator checks all 20 files and previews, geometry bounds, names and catalog consistency. Native build checks protect the original offline bundle; APK integration remains out of scope.
