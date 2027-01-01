# 태양 정원 v3(볼륨 조각 지형)를 웹 예산에 맞추는 준비·마무리 단계. export_scene.py가 부른다.
#   prepare(): 내보내기 전에 메모리에서만 장면을 정리(원본 .blend는 그대로)
#   finish():  굽기가 끝난 고해상도 지형의 색을 가벼운 지형으로 옮겨 바꿔 끼움
import bpy, os
import numpy as np
from mathutils.kdtree import KDTree

TERRAIN = 'Terrain_Sculpted'
NEAR_ISLES = (0, 1, 2, 10)        # 걸어가며 시차가 보여야 하는 가까운 섬(나머지는 파노라마)
TERRAIN_RATIO = 0.3               # 약 200만 → 60만 삼각형
BURIED_Z = -7.5                   # 구름에 완전히 잠기는 아래쪽은 버린다
RATIO = {                         # 오브젝트 이름 앞부분 → 감면 비율
    'FloatingIsle': 0.4, 'IslePlants': 0.28, 'Patch': 0.42, 'Foreground_Clump': 0.6,
    '_Petal_': 0.3, '_GlowCore': 0.5, '_Stem': 0.6, '_Leaves': 0.7,
}


def ratio_of(name):
    return next((r for k, r in RATIO.items() if k in name), None)


def decimate(me, ratio):
    """공유 메시를 한 번만 줄인다(속성 t·rnd·inner는 보간)."""
    o = bpy.data.objects.new('_dec', me)
    bpy.context.scene.collection.objects.link(o)
    m = o.modifiers.new('d', 'DECIMATE')
    m.ratio = ratio
    bpy.context.view_layer.update()
    out = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(o)
    return out


def drop_haze(mat):
    """거리 안개는 카메라 기준이라 구우면 안 된다. 웹에서는 Fog로 대신한다."""
    nt = mat.node_tree
    out = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'), None)
    if not out or not out.inputs[0].is_linked:
        return
    mix = out.inputs[0].links[0].from_node
    if mix.type == 'MIX_SHADER' and any(n.type == 'CAMERA' for n in nt.nodes) and mix.inputs[1].is_linked:
        nt.links.new(mix.inputs[1].links[0].from_socket, out.inputs[0])


def prepare(scene, log, pano_only=False):
    cols = bpy.data.collections
    isle, plants = cols['ENV_먼섬_DistantIslands'], cols['ENV_식생_Plants']
    near = cols.new('ENV_가까운섬_NearIslands')
    scene.collection.children.link(near)
    # 낭떠러지 아래 구름 속에 떨어져 있던 작은 꽃(보이지 않음)은 뺀다
    for o in [o for o in bpy.data.objects if o.name.startswith('SunSeedFlower_SmallR')]:
        bpy.data.objects.remove(o)
    for o in list(isle.objects) + [o for o in plants.objects if o.name.startswith('IslePlants')]:
        src = o.users_collection[0]
        dst = near if int(o.name.split('_')[1].split('.')[0]) in NEAR_ISLES else isle
        if dst != src:
            src.objects.unlink(o)
            dst.objects.link(o)
    if pano_only:
        return
    bpy.data.objects[TERRAIN].modifiers['Smooth'].iterations = 5  # 웹에서는 잔 톱니가 더 도드라진다
    # 먼 것·구름은 파노라마에만 쓴다: 굽기 때 부피 구름까지 추적하지 않게 뺀다
    for name in ('ENV_먼섬_DistantIslands', 'ENV_구름바다_CloudSea'):
        for o in list(cols[name].objects):
            if o.type == 'VOLUME' or name.startswith('ENV_먼섬'):
                bpy.data.objects.remove(o)
    for m in bpy.data.materials:
        if m.use_nodes:
            drop_haze(m)
    done = {}
    for o in [o for o in scene.objects if o.type == 'MESH']:
        r = ratio_of(o.name)
        if not r:
            continue
        key = (o.data.name, r)
        if key not in done:
            done[key] = decimate(o.data, r)
        o.data = done[key]
    log(f'v3 준비: 공유 메시 {len(done)}개 감면')
    # 군락 단위로 합친다: 굽기는 오브젝트마다 장면을 다시 올려 느리고, 웹에서는 그리기 호출이 준다
    groups = {}
    for o in plants.objects[:] + near.objects[:]:
        if o.name.startswith(('Patch_', 'IslePlants_')):
            groups.setdefault(o.name.split('.')[0], []).append(o)
    for name, os_ in groups.items():
        bpy.ops.object.select_all(action='DESELECT')
        for o in os_:
            o.select_set(True)
        os_[0].data = os_[0].data.copy()
        bpy.context.view_layer.objects.active = os_[0]
        bpy.ops.object.join()
    log(f'군락 {len(groups)}개로 합침')


def finish(objs, scene, log):
    hi = bpy.data.objects[TERRAIN]
    me = hi.data
    n = len(me.vertices)
    co = np.empty(n * 3, np.float32)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    col = np.empty(n * 4, np.float32)
    me.color_attributes['LuminaBake'].data.foreach_get('color', col)
    col = col.reshape(-1, 4)

    # 가벼운 지형: 전체를 한 번에 줄이고(틈 없음), 구름에 잠긴 아래를 버린다
    me.color_attributes.remove(me.color_attributes['LuminaBake'])
    low = decimate(me, TERRAIN_RATIO)
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(low)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if max(v.co.z for v in f.verts) < BURIED_Z], context='FACES')
    # 넓은 평지에도 그림자 경계가 남게 긴 모서리를 나눈다
    for _ in range(3):
        long = [e for e in bm.edges if e.calc_length() > 0.5]
        if not long:
            break
        bmesh.ops.subdivide_edges(bm, edges=long, cuts=1)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    bm.to_mesh(low)
    bm.free()
    for p in low.polygons:
        p.use_smooth = True
    # 색 옮기기: 가까운 고해상도 정점들의 거리 가중 평균
    kd = KDTree(n)
    for i, p in enumerate(co):
        kd.insert(p, i)
    kd.balance()
    out = np.ones((len(low.vertices), 4), np.float32)
    for i, v in enumerate(low.vertices):
        hit = kd.find_n(v.co, 5)
        w = np.array([1 / (h[2] + 0.03) for h in hit], np.float32)
        out[i, :3] = (col[[h[1] for h in hit], :3] * w[:, None]).sum(0) / w.sum()
    a = low.color_attributes.new('LuminaBake', 'FLOAT_COLOR', 'POINT')
    a.data.foreach_set('color', out.ravel())
    low.color_attributes.active_color = a
    hi.data = low
    low.calc_loop_triangles()
    log(f'v3 지형: 정점 {n:,} → {len(low.vertices):,}, {len(low.loop_triangles):,} tris')
