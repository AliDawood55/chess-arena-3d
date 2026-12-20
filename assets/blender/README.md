# Procedural Blender starter assets

Install Blender and run from the repository root:

~~~sh
blender --background --python assets/blender/generate_pieces.py
~~~

Run this only in a new background Blender process (the script resets the scene). It is designed to create a starter.blend scene and twelve GLB files (six types for each color) in assets/models/generated/. The generator creates simplified chess silhouettes, not finished artistic pieces. Verify exports visually, triangle count, base origin, 1-unit square scale, orientation and material rendering before integrating. The current web prototype does not load these files yet. Blender was not available in the authoring environment, so the script has only been syntax-checked.
