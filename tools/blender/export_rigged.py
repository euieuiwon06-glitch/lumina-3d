# 재모델링한 루미(뼈대 있음) → GLB + characters.json 갱신 + 대화 초상
#   blender -b lumi_v2.blend   --python export_rigged.py -- flame  <characters 폴더> [초상.png 가로 세로]
#   blender -b flower_v2.blend --python export_rigged.py -- flower <characters 폴더> [초상.png 가로 세로]
#   blender -b crystal_v2.blend --python export_rigged.py -- crystal <characters 폴더> [초상.png 가로 세로]
#   blender -b cloud_v2.blend  --python export_rigged.py -- cloud  <characters 폴더> [초상.png 가로 세로]
#   blender -b vine_v2.blend   --python export_rigged.py -- vine   <characters 폴더> [초상.png 가로 세로]
# 게임 재질은 정점 값으로 만든다(텍스처 없음):
#   COLOR_0 = 바탕색,  UV.x = 물들임 표시(1 몸 / 0.5 고정 / 0 가슴 빛·불꽃),  UV.y = 스스로 빛나는 정도
# 원본 .blend는 저장하지 않는다.
import bpy, sys, os, json
import numpy as np
from mathutils import Vector

cid, OUT, *port = sys.argv[sys.argv.index('--') + 1:]
sc = bpy.context.scene
vl = bpy.context.view_layer
rig = bpy.data.objects['Lumi_Rig']
for pb in rig.pose.bones:
    pb.matrix_basis.identity()
rig.rotation_euler = (0, 0, 0)
parts = [o for o in rig.children if o.type == 'MESH']


def principled(m):
    return next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


# ---------------------------------------------------------------- 초상(원본 재질 그대로, 배경 투명)
if port:
    path, w, h = port[0], int(port[1]), int(port[2])
    pr = bpy.context.preferences.addons['cycles'].preferences
    pr.compute_device_type = 'OPTIX'
    pr.get_devices()
    for d in pr.devices:
        d.use = d.type == 'OPTIX'
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'GPU'
    sc.cycles.samples = 96
    sc.cycles.use_denoising = True
    sc.render.film_transparent = True
    sc.render.image_settings.color_mode = 'RGBA'
    bpy.data.objects['Backdrop'].visible_camera = False
    rig.rotation_euler[2] = np.radians({'crystal': 24, 'vine': 16}.get(cid, -14))
    cam = sc.camera
    vl.update()
    pts = np.array([rig.matrix_world @ v.co for o in parts for v in o.data.vertices])
    wide, tall = np.ptp(pts[:, 0]), np.ptp(pts[:, 2])
    view = max(tall, wide * h / w) * 1.05
    c = Vector(((pts[:, 0].min() + pts[:, 0].max()) / 2, 0, (pts[:, 2].min() + pts[:, 2].max()) / 2))
    cam.data.sensor_fit, cam.data.sensor_height, cam.data.lens = 'VERTICAL', 24, 85
    cam.location = c + Vector((0, -np.cos(.07), np.sin(.07))) * (view / 2 / (12 / 85))
    cam.rotation_euler = (c - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = w, h, 100
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    rig.rotation_euler = (0, 0, 0)
    vl.update()

# ---------------------------------------------------------------- 정점 색·빛·물들임
TRIS = {  # 파츠별 삼각형 상한
    'Lumi_Head': 15000, 'Lumi_Body': 9000, 'Face': 6500, 'Torso': 5500, 'Hand': 3800, 'Foot': 3600, 'Leg': 700, 'Seed': 1500, 'Petal': 2600,
    'Mouth': 500, 'Lumi_Mouth': 500, 'Eye': 2600, 'Lumi_Eye': 1200,
}
if cid == 'crystal':
    TRIS = {'Head': 14000, 'Torso': 6000, 'Sash': 5000, 'Arm': 3000, 'EyeShine': 300, 'EyeGlint': 300, 'Eye': 1400, 'Mouth': 400, 'Gem': 1568}
if cid == 'cloud':
    TRIS = {'Head': 14000, 'Torso': 6000, 'Arm': 2400, 'Leg': 1800, 'Star': 5000, 'Eye': 1800, 'Mouth': 400}

if cid == 'vine':
    TRIS = {'Vine_Head': 16000, 'Vine_Body': 4500, 'Vine_Arm': 2400, 'Vine_Leg': 2200, 'Vine_Eye': 1800, 'Vine_Mouth': 400, 'Vine_Mark8': 1400}


def attr(o, name):
    a = o.data.attributes.get(name)
    if not a:
        return None
    v = np.empty(len(a.data), np.float32)
    a.data.foreach_get('value', v)
    return v


def image_at_verts(o, img):
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)[..., :3]
    n = len(o.data.loops)
    uv = np.empty(n * 2, np.float32)
    o.data.uv_layers[0].data.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    vi = np.empty(n, np.int32)
    o.data.loops.foreach_get('vertex_index', vi)
    s = px[np.clip((uv[:, 1] * h).astype(int), 0, h - 1), np.clip((uv[:, 0] * w).astype(int), 0, w - 1)]
    cnt = np.bincount(vi, minlength=len(o.data.vertices))[:, None]
    s = np.stack([np.bincount(vi, weights=s[:, i], minlength=len(o.data.vertices)) for i in range(3)], 1) / np.maximum(cnt, 1)
    return np.where(s <= .04045, s / 12.92, ((s + .055) / 1.055) ** 2.4)  # sRGB → 선형


lin = lambda *c: (np.array(c) / 255) ** 2.2
for o in parts:
    m = o.data.materials[0]
    b = principled(m)
    n = len(o.data.vertices)
    base = np.tile(np.array(b.inputs['Base Color'].default_value[:3]), (n, 1))
    emit = np.zeros((n, 3))
    tint = np.ones(n)
    nm = o.name
    if nm == 'Lumi_Head':
        imgs = {l.to_socket.name: l.from_node.image for l in m.node_tree.links if l.from_node.type == 'TEX_IMAGE'}
        base, emit = image_at_verts(o, imgs['Base Color']), image_at_verts(o, imgs['Emission Color'])
        sat = 1 - base[:, 2] / base[:, 0]                       # 파랑이 빠질수록 불꽃·볼터치
        z = np.array([v.co.z for v in o.data.vertices])
        k = np.clip((sat - .22) / .35, 0, 1)
        tint = np.where(z > 1.5, 1 - 2 * k, 1 - k)               # 불꽃 = 가슴 빛 색을 따름, 볼터치 = 고정
    elif nm == 'Lumi_Body':
        chest, warm = attr(o, 'Chest'), attr(o, 'Warm')
        emit = chest[:, None] * lin(255, 236, 200) * .8 + warm[:, None] * lin(255, 176, 104)
        tint = 1 - 2 * np.clip(chest * 1.3, 0, 1)
    elif cid == 'flower':
        for a, color, k in (('Back', (243, 190, 166), 1), ('Cheek', (236, 124, 78), .74), ('Shoe', (180, 217, 190), 1)):
            v = attr(o, a)
            if v is not None:
                base = base + (lin(*color) - base) * (v * k)[:, None]
        g = attr(o, 'Glow')
        if g is not None:
            emit = g[:, None] * lin(255, 196, 132) * .34
        s = attr(o, 'Shine')
        if s is not None:
            base = base + (1 - base) * s[:, None]
            emit = s[:, None] * lin(255, 246, 238) * .7
        tint = 1 - np.clip((base[:, 1] - np.maximum(base[:, 0], base[:, 2])) / .1, 0, 1)  # 초록 장갑·신발은 몸 색을 바꿔도 그대로
        if nm == 'Seed':
            emit = np.tile(lin(255, 214, 160) * .5, (n, 1))
            tint = -np.ones(n)                                   # 씨앗 = 가슴 빛 색을 따름
        # 씨앗 점광원이 비추는 손·가슴·턱: 게임에는 그 빛이 없으므로 거리로 미리 입힌다
        c = np.array([v.co for v in o.data.vertices])
        no = np.array([v.normal for v in o.data.vertices])
        sd = np.array(bpy.data.objects['Seed_Light'].location)
        if nm != 'Seed' and not nm.startswith('Eye'):
            d = sd - c
            r = np.linalg.norm(d, axis=1)
            lit = np.clip((no * d).sum(1) / r, 0, 1) * np.exp(-(r / .26) ** 2)
            emit = emit + lit[:, None] * base * lin(255, 206, 140) * 1.3
    elif cid == 'crystal':
        v = o.data.attributes.get('Col')                         # 면·모서리·볼터치 색이 정점 색에 이미 들어 있다
        if v:
            c = np.empty(n * 4, np.float32)
            v.data.foreach_get('color', c)
            base = c.reshape(-1, 4)[:, :3].astype(float)
        if nm == 'Head':
            tint = 1 - np.clip((base[:, 0] - base[:, 2]) * 4, 0, 1)  # 볼터치 = 고정
        elif nm == 'Gem':
            tint, emit = -np.ones(n), base * .95
        elif nm.startswith(('EyeShine', 'EyeGlint')):
            emit = base * .8
    elif cid == 'cloud':
        v = o.data.attributes.get('Col')                         # 그라데이션·볼터치·별빛 번짐이 정점 색에 이미 들어 있다
        if v:
            c = np.empty(n * 4, np.float32)
            v.data.foreach_get('color', c)
            base = c.reshape(-1, 4)[:, :3].astype(float)
            emit = base * attr(o, 'Glow')[:, None]
        if nm == 'Head' or nm.startswith(('Arm', 'Leg')):        # 게임은 아래를 향한 면이 어두워 크림색·볼터치가 탁해진다 → 아래쪽만 띄운다
            z = np.array([q.co.z for q in o.data.vertices])
            k = np.clip((1.5 - z) / .6, 0, 1) if nm == 'Head' else np.full(n, .5)
            emit = emit + base * (.34 * k * k * (3 - 2 * k))[:, None]
        if nm == 'Head':
            tint = 1 - np.clip((base[:, 0] - base[:, 1] - .2) * 3, 0, 1)  # 볼터치 = 고정
        elif nm == 'Star':
            tint = -np.ones(n)
    elif cid == 'vine':
        v = o.data.color_attributes.get('Col')                   # 덩굴 보라·볼터치·손발끝 분홍이 정점 색에 이미 들어 있다
        if v:
            c = np.empty(n * 4, np.float32)
            v.data.foreach_get('color', c)
            base = c.reshape(-1, 4)[:, :3].astype(float)
            tint = np.clip((base[:, 1] - np.maximum(base[:, 0], base[:, 2])) / .13, 0, 1)  # 민트인 곳만 몸 색을 따르고 나머지는 고정
            mixed = np.clip((base[:, 1] - base[:, 0] + .46) / .9, 0, 1)                    # 볼터치·손발끝: 민트가 섞인 만큼만 따른다
            w_ = np.clip((base[:, 1] - base[:, 2]) / .05, 0, 1)                            # 보라 덩굴은 제외
            tint = tint + (mixed - tint) * w_
            z = np.array([q.co.z for q in o.data.vertices])
            k = np.clip((1.3 - z) / .6, 0, 1) if nm == 'Vine_Head' else np.full(n, .5)   # 아래를 향한 면이 탁해지지 않게
            emit = base * (.30 * k * k * (3 - 2 * k))[:, None]
            g = attr(o, 'Glow')
            if g is not None:
                emit = emit + g[:, None] * lin(120, 190, 255) * .35
        elif 'Mark8' in nm:
            base = np.tile(lin(236, 246, 255), (n, 1))
            tint, emit = -np.ones(n), base * .6
    if 'Eye' in nm or 'Mouth' in nm:
        tint = np.zeros(n)
    # 빛을 '바탕색 × 세기'로 환산하고, 색이 다른 나머지는 바탕색에 더한다
    glow = np.clip((emit / np.maximum(base, .02)).min(1), 0, 1)
    base = np.clip(base + (emit - glow[:, None] * base) * .55, 0, 1)

    for g_ in list(o.data.uv_layers):
        o.data.uv_layers.remove(g_)
    for a in [a.name for a in o.data.attributes if not a.is_internal and a.name not in ('position', 'sharp_face', 'material_index') and not a.name.startswith('.')]:
        x = o.data.attributes.get(a)
        if x and not x.is_required:
            o.data.attributes.remove(x)
    ca = o.data.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    ca.data.foreach_set('color', np.c_[base, np.ones(n)].astype(np.float32).ravel())
    o.data.color_attributes.active_color = ca
    o.data.color_attributes.render_color_index = 0
    for k, v in (('_t', tint), ('_g', glow)):
        o.data.attributes.new(k, 'FLOAT', 'POINT').data.foreach_set('value', v.astype(np.float32))

# ---------------------------------------------------------------- 가볍게 줄이기
for o in parts:
    vl.objects.active = o
    for md in list(o.modifiers):
        if md.type != 'ARMATURE':
            o.modifiers.remove(md)
    o.data.calc_loop_triangles()
    have = len(o.data.loop_triangles)
    want = next(v for k, v in TRIS.items() if o.name.startswith(k))
    if have > want:
        md = o.modifiers.new('D', 'DECIMATE')
        md.ratio = want / have
        while o.modifiers[0].name != 'D':
            bpy.ops.object.modifier_move_up(modifier='D')
        with bpy.context.temp_override(object=o, active_object=o, selected_objects=[o]):
            bpy.ops.object.modifier_apply(modifier='D')
    t, g = attr(o, '_t'), attr(o, '_g')
    vi = np.empty(len(o.data.loops), np.int32)
    o.data.loops.foreach_get('vertex_index', vi)
    uv = o.data.uv_layers.new(name='UVMap')
    uv.data.foreach_set('uv', np.c_[t[vi] * .5 + .5, g[vi]].astype(np.float32).ravel())
    for k in ('_t', '_g'):
        o.data.attributes.remove(o.data.attributes[k])
    if not (cid == 'crystal' and o.name == 'Gem'):               # 떠 있는 수정은 각진 면 그대로
        o.data.shade_smooth()

# ---------------------------------------------------------------- 게임 기준점(three 좌표: x, 위, 앞)
three = lambda p: [round(float(p[0]), 4), round(float(p[2]), 4), round(float(-p[1]), 4)]
allv = np.array([v.co for o in parts for v in o.data.vertices])
height = float(allv[:, 2].max())
meta = dict(height=round(height, 3), rig=True, holds=cid == 'flower')
if cid == 'flame':
    body = bpy.data.objects['Lumi_Body']
    bv = np.array([v.co for v in body.data.vertices])
    S = 2.30 / 1134
    mid = np.abs(bv[:, 0]) < 165 * S
    f = bv[(np.abs(bv[:, 0]) < .05) & (np.abs(bv[:, 2] - 212 * S) < .05)]
    A, B = Vector((88, 2, 290)) * S, Vector((200, -8, 240)) * S
    w_ = A.lerp(B, .72)
    meta.update(chest=three((0, f[:, 1].min(), 212 * S)), chestSize=round(.22, 3), neck=three((0, 0, 318 * S)), neckR=round(118 * S, 4),
                wrist=dict(bone='Arm_L', pos=three(w_), dir=three((B - A).normalized()), r=round(44 * S, 4)))

# 내 모습 만들기에서 쓰는 값: bodyOwn = 원래 모습인 몸 색, bodyBase = 다른 색을 고를 때의 기준색, bodySoft = 물들이는 세기(그라데이션이 큰 구름은 약하게), symbolOwn = 원래 가슴에 있는 심볼
def bone_at(name, k):
    b = rig.data.bones[f'{name}']
    return b.head_local.lerp(b.tail_local, k), (b.tail_local - b.head_local).normalized()


def front(z):                                                    # 몸통 앞면 가운데
    v = np.array([q.co for q in bpy.data.objects['Torso'].data.vertices])
    return three((0, v[(np.abs(v[:, 0]) < .06) & (np.abs(v[:, 2] - z) < .05)][:, 1].min(), z))


def wrist(bone, k, r):
    p, d = bone_at(bone, k)
    return dict(bone=bone, pos=three(p), dir=three(d), r=r)


if cid == 'flower':                                              # 가슴은 씨앗과 손에 가려, 심볼은 그 아래 배에 둔다
    meta.update(chest=front(.43), chestSize=.15, bodyBase='#F8D2BC', bodyOwn='#FFD3B4', neck=three((0, 0, .86)), neckR=.2, 
                wrist=dict(bone='Arm_L', pos=three((.243, -.30, .633)), dir=three((-.1, -.995, 0)), r=.1))   # 소매 끝
if cid == 'crystal':
    meta.update(holdArm='Arm_L')                                 # 수정을 든 팔은 흔들지 않는다
    meta.update(chest=front(.40), chestSize=.17, bodyBase='#CCC3DE', bodyOwn='#D9C8F2', neck=three((0, 0, .69)), neckR=.165, wrist=wrist('Arm_R', .68, .075))
if cid == 'cloud':
    meta.update(chest=front(.61), chestSize=.2, mark=True, symbolOwn='star', bodyBase='#CBD6EC', bodyOwn='#C5DAFB', bodySoft=.6, neck=three((0, 0, .77)), neckR=.2, wrist=wrist('Arm_L', .58, .122))

if cid == 'vine':
    S = 2.30 / 1713                                              # build_vine.py의 단위
    bv = np.array([v.co for v in bpy.data.objects['Vine_Body'].data.vertices])
    f = bv[(np.abs(bv[:, 0]) < .05) & (np.abs(bv[:, 2] - 455 * S) < .05)]
    A, B = Vector((84, 28, 498)) * S, Vector((232, 52, 404)) * S
    meta.update(chest=three((0, f[:, 1].min(), 455 * S)), chestSize=.15, mark=True, bodyBase='#98E0C0', bodyOwn='#BFE8D6', lift=.55,
                neck=three((0, 4 * S, 497 * S)), neckR=round(98 * S, 4),
                wrist=dict(bone='Arm_L', pos=three(A.lerp(B, .62)), dir=three((B - A).normalized()), r=round(66 * S, 4)))

# ---------------------------------------------------------------- 재질 2개(몸 / 눈)로 합치기
def game_mat(name, rough):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = principled(m)
    b.inputs['Base Color'].default_value = (1, 1, 1, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = 0
    return m


skin, eye = game_mat(f'{cid}_skin', .42), game_mat(f'{cid}_eye', .16)
for o in parts:
    is_eye = 'Eye' in o.name
    o.data.materials.clear()
    o.data.materials.append(eye if is_eye else skin)
bpy.ops.object.select_all(action='DESELECT')
for o in parts:
    o.select_set(True)
main = next(o for o in parts if 'Body' in o.name or o.name == 'Torso')
vl.objects.active = main
bpy.ops.object.join()
main.name = main.data.name = f'{cid}__Body'
for bn in rig.data.bones:
    old = bn.name
    bn.name = f'{cid}__' + {'Seed': 'Held'}.get(old, old.replace('Flame_', 'Fire_').replace('Vine_', 'Curl_'))
groups = {g.name for g in main.vertex_groups}
assert groups <= {b.name for b in rig.data.bones}, groups
rig.name = f'Lumi_{cid}'

bpy.ops.object.select_all(action='DESELECT')
rig.select_set(True)
main.select_set(True)
path = os.path.join(OUT, f'{cid}.glb')
bpy.ops.export_scene.gltf(
    filepath=path, export_format='GLB', use_selection=True, export_yup=True, export_cameras=False, export_lights=False,
    export_texcoords=True, export_normals=True, export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_skins=True,
    export_animations=False, export_apply=False,
    export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6, export_draco_texcoord_quantization=12,
    export_draco_color_quantization=10, export_draco_position_quantization=14, export_draco_generic_quantization=12,
)
main.data.calc_loop_triangles()
meta.update(tris=len(main.data.loop_triangles), kb=round(os.path.getsize(path) / 1024))
jp = os.path.join(OUT, 'characters.json')
data = json.load(open(jp, encoding='utf-8')) if os.path.exists(jp) else {}
data[cid] = meta
with open(jp, 'w', encoding='utf-8') as f:
    json.dump(data, f, ensure_ascii=False, indent=1)
print('CHARS', cid, json.dumps(meta, ensure_ascii=False))
