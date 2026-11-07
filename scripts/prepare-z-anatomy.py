"""Extract named parts with a single bone-calibrated similarity transform.
Run with background Blender and --factory-startup. Output: source OBJ frame/mm.
No per-part deformation, reflection, generated anatomy or source Python addons.
"""
import bpy
import hashlib
import json
import numpy as np
from pathlib import Path
from datetime import datetime, timezone
from mathutils import Vector, kdtree

root = Path.cwd()
source = root / 'data/raw/z-anatomy'
destination = root / 'public/models/z-anatomy'
config = json.loads((root / 'data/curation/z-anatomy.json').read_text(encoding='utf-8'))
receipt = json.loads((source / 'download.json').read_text(encoding='utf-8'))
catalog = json.loads((root / 'public/atlas/catalog.json').read_text(encoding='utf-8'))
targets = {p['objectName']: p for p in config['parts']}
reference_names = {r['name'] for r in config['alignmentReferences']}
meshes, references = {}, {}

def bounds(points):
    return np.concatenate([points.min(axis=0), points.max(axis=0)]).tolist()

def source_vertices(element_id):
    path = root / 'public' / catalog['elements'][element_id]['url']
    return np.array([[float(n) for n in line.split()[1:4]] for line in path.read_text(encoding='utf-8').splitlines() if line.startswith('v ')])

bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
for filename in ['MuscularSystem100.fbx', 'Joints100.fbx', 'SkeletalSystem100.fbx']:
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=str(source / filename), use_anim=False)
    for obj in set(bpy.data.objects) - before:
        if obj.type != 'MESH' or (obj.name not in targets and obj.name not in reference_names):
            continue
        points = np.array([tuple(obj.matrix_world @ v.co) for v in obj.data.vertices], dtype=np.float64) * 1000
        if obj.name in reference_names and filename == 'SkeletalSystem100.fbx':
            references[obj.name] = points
        if obj.name in targets and targets[obj.name]['file'] == filename:
            obj.data.calc_loop_triangles()
            meshes[obj.name] = (points, np.array([tuple(t.vertices) for t in obj.data.loop_triangles], dtype=np.int64))
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
if set(meshes) != set(targets) or set(references) != reference_names:
    raise RuntimeError('Missing objects: ' + str((set(targets) - set(meshes), reference_names - set(references))))

def fit_similarity(a, b):
    ac, bc = a.mean(0), b.mean(0)
    x, y = a - ac, b - bc
    u, s, vt = np.linalg.svd(x.T @ y)
    signs = np.ones(3)
    if np.linalg.det(u @ vt) < 0:
        signs[-1] = -1
    rotation = u @ np.diag(signs) @ vt
    scale = float(np.sum(s * signs) / np.sum(x * x))
    return scale, rotation, bc - scale * ac @ rotation

pairs = []
for ref in config['alignmentReferences']:
    a, b = references[ref['name']], source_vertices(ref['elementId'])
    tree = kdtree.KDTree(len(b))
    for i, point in enumerate(b):
        tree.insert(Vector(point), i)
    tree.balance()
    samples = a[np.linspace(0, len(a) - 1, min(600, len(a)), dtype=int)]
    pairs.append((ref, a, b, samples, tree))
ca = np.array([(a.min(0) + a.max(0)) / 2 for _, a, _, _, _ in pairs])
cb = np.array([(b.min(0) + b.max(0)) / 2 for _, _, b, _, _ in pairs])
scale, rotation, translation = fit_similarity(ca, cb)
# Trimmed, bone-constrained ICP. Each reference contributes up to 600 points.
for _ in range(35):
    original, correspondences = [], []
    for _, _, b, samples, tree in pairs:
        nearest = [tree.find(Vector(p)) for p in scale * samples @ rotation + translation]
        distances = np.array([v[2] for v in nearest])
        keep = distances <= np.quantile(distances, .85)
        original.append(samples[keep])
        correspondences.append(np.array([b[v[1]] for v in nearest])[keep])
    ns, nr, nt = fit_similarity(np.vstack(original), np.vstack(correspondences))
    delta = np.linalg.norm(nt - translation) + np.linalg.norm(nr - rotation)
    scale, rotation, translation = ns, nr, nt
    if delta < 1e-6:
        break
if not .95 < scale < 1.05 or np.linalg.det(rotation) < .999:
    raise RuntimeError('Invalid alignment scale/orientation')
alignment = {
    'method': 'one rotation + uniform scale + translation; 85% trimmed bone-constrained ICP',
    'inputFrame': 'Blender FBX world, metres',
    'outputFrame': 'BodyParts3D OBJ source: left, posterior, superior; millimetres',
    'scaleFromMillimetres': scale, 'rowVectorRotation': rotation.tolist(),
    'translationMm': translation.tolist(), 'references': [],
}
for ref, _, _, samples, tree in pairs:
    distances = np.array([tree.find(Vector(p))[2] for p in scale * samples @ rotation + translation])
    alignment['references'].append({**ref, 'medianSurfaceDistanceMm': float(np.median(distances)), 'p95SurfaceDistanceMm': float(np.quantile(distances, .95))})
    print('ALIGNMENT', ref['name'], 'median', round(float(np.median(distances)), 2), 'p95', round(float(np.quantile(distances, .95)), 2))
if max(r['medianSurfaceDistanceMm'] for r in alignment['references']) > 10:
    raise RuntimeError('Alignment failed 10mm median surface-distance threshold')

destination.mkdir(parents=True, exist_ok=True)
concepts, elements, element_bounds, exported = {}, {}, {}, []
for part in config['parts']:
    points, triangles = meshes[part['objectName']]
    points = scale * points @ rotation + translation
    tp = points[triangles]
    if part['tissue'] == 'fascia':
        reverse = float(np.cross(tp[:, 1] - tp[:, 0], tp[:, 2] - tp[:, 0])[:, 1].sum()) < 0
    else:
        reverse = float(np.sum(tp[:, 0] * np.cross(tp[:, 1], tp[:, 2])) / 6) < 0
    if reverse:
        triangles = triangles[:, [0, 2, 1]]
    text = '# Z-Anatomy; CC BY-SA 4.0; see source.json and UPSTREAM-LICENSE.txt\n'
    text += ''.join('v %.6f %.6f %.6f\n' % tuple(p) for p in points)
    text += ''.join('f %d %d %d\n' % tuple(face + 1) for face in triangles)
    encoded = text.encode('utf-8')
    (destination / part['filename']).write_bytes(encoded)
    eid = 'ZA_MESH_' + part['id'][3:]
    concepts[part['id']] = {
        'id': part['id'], 'englishName': part['englishName'], 'japaneseName': part['japaneseName'],
        'aliases': [part['objectName']], 'side': part['side'], 'regions': [part['region']],
        'systemIds': ['muscle'], 'elementIds': [eid], 'depth': part['depth'],
        'sourceId': 'z-anatomy', 'tissue': part['tissue'],
        'classification': {'system': 'Musculofascial display; fascia/ligaments are not muscle tissue',
            'region': 'data/curation/z-anatomy.json', 'depth': 'data/curation/z-anatomy.json',
            'name': 'Original Z-Anatomy object with explicit Japanese translation'},
    }
    elements[eid] = {
        'id': eid, 'url': 'models/z-anatomy/' + part['filename'],
        'sourceFile': part['file'] + ':' + part['objectName'], 'conceptIds': [part['id']], 'systemIds': ['muscle'],
        'bytes': len(encoded), 'vertexCount': len(points), 'triangleCount': len(triangles),
        'sourceId': 'z-anatomy', 'tissue': part['tissue'], 'doubleSided': part['tissue'] != 'muscle',
    }
    element_bounds[eid] = bounds(points)
    exported.append({'conceptId': part['id'], 'elementId': eid, 'upstreamObject': part['objectName'],
        'upstreamFile': part['file'], 'filename': part['filename'], 'sha256': hashlib.sha256(encoded).hexdigest(),
        'bytes': len(encoded), 'windingReversed': reverse})
    print('EXPORTED', part['id'], len(points), 'vertices', len(triangles), 'triangles')

metadata = {
    'id': 'z-anatomy', 'title': 'Z-Anatomy supplemental muscles and connective tissues',
    'repository': receipt['repository'], 'commit': receipt['commit'], 'license': 'CC BY-SA 4.0',
    'licenseUrl': 'https://creativecommons.org/licenses/by-sa/4.0/',
    'credit': 'Z-Anatomy, Gauthier Kervyn and contributors, CC BY-SA 4.0; derived from BodyParts3D, The Database Center for Life Science.',
    'upstreamLicenseUrl': receipt['licenseUrl'], 'upstreamFiles': receipt['files'],
    'retrievedAt': receipt['retrievedAt'], 'generatedAt': datetime.now(timezone.utc).isoformat(),
    'modifications': 'Named parts extracted, one bone-calibrated similarity transform applied, triangulated, winding corrected, exported as OBJ in BodyParts3D source coordinates. No generated anatomy.',
    'alignment': alignment, 'parts': exported,
    'limitations': 'Independent erector spinae aponeurosis not found. Posterior thoracolumbar fascia retains its name. Approximate alignment, not a patient-specific reconstruction.',
}
(destination / 'source.json').write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
(destination / 'catalog.json').write_text(json.dumps({'schemaVersion': 1, 'source': metadata, 'concepts': concepts, 'elements': elements, 'bounds': element_bounds}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
(destination / 'UPSTREAM-LICENSE.txt').write_text((source / 'UPSTREAM-LICENSE.txt').read_text(encoding='utf-8'), encoding='utf-8')
print('Completed:', destination)
