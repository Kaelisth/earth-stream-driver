# Asset credits

## Low-poly sports coupe

- Source: Kimi design asset library, asset ID `05-V1-0005` — Blue low-poly Skyline-style sports coupe.
- Included under `public/assets/coupe/` with its original module, geometry, packed textures, orientation metadata, receipt and `THREE-LICENSE.txt`.
- Integration changes: preserved the source hierarchy and loader transforms; added an outer 0.85-scale placement and a 180-degree yaw to match the vehicle's local -Z forward axis.
- Added independent wheel pivots, headlamp and brake-light state, a SpotLight, contact shadow and opaque high-gloss glass. Disabled transmission to avoid an extra full-scene transmission render pass.
- `public/assets/coupe/loader.mjs` accepts Base64 text payloads, gzip-encoded responses and payloads already decompressed by the HTTP server.
- The package includes Three.js's MIT license text. No separate CC0 or public-domain dedication is asserted for the asset itself; the original package metadata is retained for provenance.

All asphalt, normal, foliage and contact-shadow textures used by the application are generated locally in code. No external commercial map API, paid texture service or credit-card-required API is used.
