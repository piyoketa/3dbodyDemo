# Z-Anatomy supplemental models

These five OBJ files are derived from Z-Anatomy by Gauthier Kervyn and contributors, based on BodyParts3D (The Database Center for Life Science). The extracted/modified assets are distributed under **Creative Commons Attribution-ShareAlike 4.0 International**.

- Source repository: https://github.com/LluisV/Z-Anatomy
- Pinned commit: `6c7f9016bd5899ac8edafd31b9900c151df42ed6`
- License: https://creativecommons.org/licenses/by-sa/4.0/
- Original attribution and included-source notices: [UPSTREAM-LICENSE.txt](UPSTREAM-LICENSE.txt)
- Exact file hashes, source object names, modifications and alignment residuals: [source.json](source.json)

Only the named abdominal muscle, linea alba, sacrotuberous ligament and posterior thoracolumbar fascial sheets were extracted. No kidney, inner-ear or other unrelated third-party object is included. Original notices are preserved, including the historical BodyParts3D notice used by the upstream project.

Modifications: isolated the required objects, triangulated, corrected winding, and applied one shared rotation, uniform scale and translation based on ten corresponding bones. No per-part deformation or invented anatomy was used. OBJ coordinates are millimetres in the existing BodyParts3D source frame (X left, Y posterior, Z superior). `catalog.json` uses ZA identifiers, not fabricated FMA or FJ identifiers. Fascia, ligament and aponeurosis are classified as connective tissue even though they share the application's musculofascial display category.

Alignment is approximate: reference-bone median surface distances are 1.8–4.6 mm, and some 95th-percentile distances reach about 12.3 mm. This is an educational model overlay, not a subject-specific anatomical reconstruction. The posterior thoracolumbar fascia is not renamed as an independent erector spinae aponeurosis.

To reproduce from the repository root:

1. Run `npm run fetch:z-anatomy` (downloads the pinned muscle, joint and reference-skeleton FBX files; verifies size and Git blob SHA-1).
2. Run Blender with `--background --factory-startup --python scripts/prepare-z-anatomy.py`.
3. The extraction settings are in `data/curation/z-anatomy.json`. Output geometry hashes are recorded in `source.json`.

The original large FBX files remain in `data/raw/z-anatomy/`, outside the public distribution. Blender or Python addons supplied with the source atlas are not executed or included.
