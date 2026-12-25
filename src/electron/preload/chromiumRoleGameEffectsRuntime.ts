/**
 * Main-world WebGL effect dimming for game pages (Flyff Universe findings,
 * 2026-10). `contextBridge.executeInMainWorld` serializes this function, so it
 * must stay self-contained: no imports, module constants, or outer closures.
 *
 * Rules (see docs/game-effects.md):
 * - Fragment shaders that write `gl_FragColor` get a `fmsFx` uniform wrapper;
 *   its zero default is the identity, so non-effect draws are untouched.
 * - An effect program is one that ever drew additive (dst ONE, FUNC_ADD) with
 *   depth testing. Its additive draws, its non-depth-writing alpha draws, and
 *   its REVERSE_SUBTRACT darkening draws are effect draws. Sky, water and UI
 *   never qualify, and protected packs (Boss and monster ground warnings,
 *   teleport, system notices) are excluded.
 * - Additive effect draws switch to screen blending while dimmed so dozens of
 *   stacked particles cannot saturate to white; the game's blend state is
 *   restored immediately after the draw.
 * - Every wrapper forwards the game's call even when bookkeeping fails; a
 *   throwing wrapper once stopped the game from presenting frames.
 *
 * - Density: an effect texture drawn more than DENSITY_THRESHOLD times in the
 *   previous frames is a particle cloud, and a TRIANGLES mesh texture drawn
 *   more than MESH_THRESHOLD times is a stack of large layers. Only their first
 *   copies per frame draw (a stable prefix, never a modulo), and additive
 *   survivors brighten to keep the total light. Effects drawn once or twice
 *   are untouched.
 *
 * - Copy counts are kept per render target, so a reflection or other offscreen
 *   pass never spends the main pass's copy budget.
 * - Development builds pass `report`: a read-only per-second summary of every
 *   blended draw group (target, texture, mode, blend, depth, copies), used to
 *   learn how a new effect is drawn before changing rules.
 *
 * Returns a setter for live changes. Brightness and density 1 with both
 * extras off is a pure pass-through.
 */
export function installChromiumRoleGameEffectsRuntime(initial: {
  brightness: number;
  dimBrightSkills: boolean;
  hideHitEffects: boolean;
  density?: number;
  report?: (summary: string) => void;
}): (brightness: number, dimBrightSkills: boolean, hideHitEffects: boolean, density?: number) => void {
  const ADD = 0x8006, REVERSE_SUBTRACT = 0x800b, SRC_ALPHA = 0x302, ONE = 1, ONE_MINUS_DST_COLOR = 0x307;
  const TRIANGLES = 4;
  const BRIGHT_FACTOR = 0.3;
  const MAX_UPLOADS = 5000;
  const MAX_UPLOAD_BYTES = 1024 * 1024;
  // Texture packs per skill (file names do not match skill names).
  const BRIGHT_FILES = ["sfx_sklelefirfirbrd", "sfx_sklelemulmeteos", "sfx_sklpsypsychicbomb", "sfx_sklpsydnolgy"];
  // Protected packs carry information players read during play, so they are
  // never dimmed, thinned or hidden (cache audit of downloaded packs, 2026-11).
  // Exact pack names, then name prefixes; a protected texture shared with a
  // skill keeps that skill's copy of it undimmed too.
  const PROTECTED_FILES = [
    // Monster cast rings and ground pools.
    "sfx_cir_dark_green", "sfx_dark_green_circle", "ilfx_dark_green_cir", "fly_sfx_cir_bright_violet",
    "sfx_npcrisemsign",
    // Monster skills, red circles and ground marks: packs no player skill uses
    // (the original author's game-data list of non-skill packs, 2026-10-31).
    "fly_sfx_circle_red_fatal", "fly_sfx_red_fire_ring", "fly_sfx_red_fire_buff_ring", "fly_sfx_aura_red",
    "fly_sfx_magic_jin_red", "fly_sfx_red_bune", "fly_sfx_red_electronic", "fly_sfx_red_trybal",
    "sfx_fly_red_rey_fx", "sfx_move_red_command_cir", "sfx_move_violet_command_cir", "sfx_poision_green_dot",
    "sfx_blue_fire_ring", "sfx_gaudian_blue_mark", "sfx_attackarrow", "magiccircle", "chaoscrackshooter",
    "sfx_behefire", "fly_sfx_fire", "fly_sfx_electronic_black_fir", "fly_sfx_greenfire_buff",
    // System notices: level up, tutorial.
    "sfx_genlevelup", "sfx_tutorial",
    // Portals.
    "sfx_gate", "sfx_exit"
  ];
  const PROTECTED_PREFIXES = [
    // Boss ground warnings (red circles, half circles).
    "sfx_attackcast",
    // Monster skill background rings (purple and red cast circles).
    "fly_sfx_sk_bg_",
    // Blinkwing teleport and warp points.
    "sfx_blinkwing", "ilfx_warppoint",
    // Upgrade success, failure and enchant notices; character system notices.
    "sfx_genint", "sfx_chrsys"
    // Item glow (enchant, element upgrades, weapon effects) is dimmed like
    // other effects: the owner preferred it lowered (2026-11-16).
  ];
  // Monster ground circles and expanding ring waves (2026-11-16): several
  // monsters share one texture and a ring wave spawns repeated layers, so
  // density thinning skipped rings mid-expansion and made circles flicker or
  // fade. These are never thinned; brightness still follows the level.
  // Packs also listed as protected stay protected.
  const UNTHINNED_PREFIXES = ["fly_sfx_red_ringwave", "fly_sfx_red_mark", "fly_sfx_circle_red_", "sfx_red_fire_ring"];
  // Entaness (Queen of Thorns) draws a purple outer ring with `t_ring001`
  // while its red cast circle shows (the original author's recording: 15 of
  // 15 casts drew it together with `sfx_attackcast`). Player skills share the
  // pack, so it stays undimmed only while a Boss warning was drawn within
  // WARNING_COMPANION_MS; the puddle left after the cast dims as usual.
  const WARNING_COMPANION_FILES = ["t_ring001"];
  const WARNING_COMPANION_MS = 500;
  const isWarningPack = (name: string) => name.startsWith("sfx_attackcast");
  const isUnthinned = (name: string) => UNTHINNED_PREFIXES.some(prefix => name.startsWith(prefix));
  const isProtected = (name: string) =>
    PROTECTED_FILES.includes(name) || PROTECTED_PREFIXES.some(prefix => name.startsWith(prefix));
  // Spirit Bomb stacks hundreds of particles of one texture in one place.
  const PARTICLE_STACK: Record<string, number> = { sfx_sklpsypsychicbomb: 1 };
  // Copies of a stacked particle texture drawn per frame; the rest are skipped.
  const PARTICLE_STACK_LIMIT = 48;
  // Copies of one particle texture per frame that always draw; only clouds
  // repeating beyond this are thinned by the density setting.
  const DENSITY_THRESHOLD = 8;
  // Large-area effects (Sandstorm trace, 2026-11) stack a few big TRIANGLES
  // layers of one texture per frame, each hundreds to thousands of vertices.
  // Mesh layers beyond this many copies thin down to at least one layer.
  const MESH_THRESHOLD = 2;
  // Largest brightening of a thinned cloud's survivors (1 / lowest density).
  const MAX_GAIN = 4;
  // `length:sampleHash` of hit-effect textures (Firebird 13, Spirit Bomb 6).
  const HIDDEN_TEXTURES = new Set([
    "8192:1704021625", "8192:139922809", "8192:660439607", "8192:898630727", "8192:1311350170",
    "8192:1424226234", "8192:1133458182", "8192:1341196607", "8192:2149481921", "8192:4031175103",
    "8192:3415324948", "8192:1745768880", "8192:2971518904",
    "8192:3330499170", "8192:1791505304", "32768:1750721461", "8192:3914982811", "32768:552330890",
    "512:2389195545"
  ]);
  // Recorded Boss warning textures (protected), kept for packs that bypass fetch.
  const WARNING_TEXTURES = new Set(["8192:2489650850", "8192:1964578292", "8192:214041403", "8192:1728369378"]);
  const MARK = Symbol.for("rion-studio.game-effects.v1");

  const prototypes = [globalThis.WebGLRenderingContext, globalThis.WebGL2RenderingContext]
    .filter(Boolean)
    .map(type => type.prototype as unknown as Record<PropertyKey, unknown>);
  // One install per document realm; the marker carries no callable state.
  if (prototypes.length === 0 || prototypes.some(prototype => prototype[MARK] === true)) {
    return () => undefined;
  }

  type Gl = WebGLRenderingContext;
  type Upload = {
    texture: WeakRef<WebGLTexture>; length: number; anchor: number;
    words: number[]; probes: Uint8Array; hash: number;
  };
  // Aligned 32-bit words of a pack in an allocation-free chained hash table.
  type Pack = { name: string; bytes: Uint8Array; head: Int32Array; next: Int32Array; shift: number };

  let brightness = 1;
  let dimBrightSkills = true;
  let hideHitEffects = false;
  let density = 1;
  const clamp = (value: number, low: number) => Number.isFinite(value) ? Math.min(1, Math.max(low, value)) : 1;
  let passThrough = true;
  const apply = (nextBrightness: number, nextDim: boolean, nextHide: boolean, nextDensity?: number) => {
    brightness = clamp(Number(nextBrightness), 0);
    dimBrightSkills = nextDim === true;
    hideHitEffects = nextHide === true;
    density = clamp(Number(nextDensity ?? 1), 0.25);
    passThrough = brightness >= 1 && !dimBrightSkills && !hideHitEffects && density >= 1;
  };
  apply(initial.brightness, initial.dimBrightSkills, initial.hideHitEffects, initial.density);

  // ---- Texture identification (bright list, Boss warnings, hidden hits) ----
  // Identification runs on the game's main thread while a skill or Boss
  // warning first appears, so every step is linear and allocation-free per
  // candidate: a quadratic match once froze the game for the whole lookup.
  const PROBES = 16;
  // Hash-chain entries walked per anchor word; longer chains are repeated
  // flat texture regions that cannot identify anything.
  const CHAIN_LIMIT = 256;
  // Anchor positions tried per upload (flat regions have no usable anchor).
  const ANCHOR_SEARCH = 2048;
  // Bright pack name per texture; it also selects the particle stack rule.
  const brightTextures = new WeakMap<WebGLTexture, string>();
  // One flag word per identified texture, so each draw needs a single lookup.
  // WARNING marks Boss warnings (a subset of protected), COMPANION the rings
  // drawn alongside them.
  const PROTECTED = 1, WARNING = 2, COMPANION = 4, HIDDEN = 8, BRIGHT = 16, UNTHINNED = 32;
  const textureFlags = new WeakMap<WebGLTexture, number>();
  const flag = (texture: WebGLTexture, bits: number) => {
    textureFlags.set(texture, (textureFlags.get(texture) ?? 0) | bits);
  };
  let lastWarningAt = -Infinity;
  const packs: Pack[] = [];
  let uploads: Upload[] = [];

  // Recorded `length:sampleHash` signatures sample every 7th byte.
  const sampleHash = (bytes: Uint8Array, offset: number, length: number, stride = 7) => {
    let hash = 2166136261;
    for (let i = 0; i < length; i += stride) hash = Math.imul(hash ^ bytes[offset + i]!, 16777619);
    return hash >>> 0;
  };
  // Pack matching confirms a candidate with at most ~4096 samples, so a
  // 1 MiB terrain upload costs no more to note than a 28 KB effect texture.
  const MATCH_SAMPLES = 4096;
  const matchStride = (length: number) => Math.max(7, Math.ceil(length / MATCH_SAMPLES));
  const matchHash = (bytes: Uint8Array, offset: number, length: number) =>
    sampleHash(bytes, offset, length, matchStride(length));
  // Only these lengths carry recorded signatures (HIDDEN_TEXTURES, WARNING_TEXTURES).
  const SIGNATURE_LENGTHS = new Set([512, 8192, 32768]);
  const word = (bytes: Uint8Array, at: number) =>
    (bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0;
  const plain = (value: number) => (value & 0xff) * 0x01010101 === value;
  const probeAt = (length: number, index: number) => Math.floor(index * (length - 1) / (PROBES - 1));
  const indexPack = (name: string, bytes: Uint8Array): Pack => {
    const count = bytes.length >> 2;
    let bits = 4;
    while ((1 << bits) < count * 2 && bits < 24) bits++;
    const head = new Int32Array(1 << bits).fill(-1);
    const next = new Int32Array(Math.max(count, 1));
    const shift = 32 - bits;
    for (let index = 0; index < count; index++) {
      const value = word(bytes, index << 2);
      if (plain(value)) { next[index] = -1; continue; }
      const slot = Math.imul(value, 0x9e3779b1) >>> shift;
      next[index] = head[slot]!;
      head[slot] = index;
    }
    return { name, bytes, head, next, shift };
  };
  // A texture is not necessarily 4-byte aligned inside its pack: four
  // consecutive anchor words guarantee one aligned lookup.
  const inPack = (pack: Pack, upload: Upload) => {
    const { bytes, head, next, shift } = pack;
    for (let i = 0; i < 4; i++) {
      const value = upload.words[i]!;
      let steps = 0;
      for (let index = head[Math.imul(value, 0x9e3779b1) >>> shift]!; index >= 0 && steps < CHAIN_LIMIT;
        index = next[index]!, steps++) {
        if (word(bytes, index << 2) !== value) continue;
        const offset = (index << 2) - upload.anchor - i;
        if (offset < 0 || offset + upload.length > bytes.length) continue;
        let probe = 0;
        while (probe < PROBES && bytes[offset + probeAt(upload.length, probe)] === upload.probes[probe]) probe++;
        if (probe === PROBES && matchHash(bytes, offset, upload.length) === upload.hash) return true;
      }
    }
    return false;
  };
  /** True once the upload no longer needs matching (identified or collected). */
  const settle = (pack: Pack, upload: Upload) => {
    const texture = upload.texture.deref();
    if (!texture) return true;
    if (!inPack(pack, upload)) return false;
    if (isWarningPack(pack.name)) flag(texture, WARNING);
    if (isProtected(pack.name)) flag(texture, PROTECTED);
    else if (isUnthinned(pack.name)) flag(texture, UNTHINNED);
    else if (WARNING_COMPANION_FILES.includes(pack.name)) flag(texture, COMPANION);
    else {
      flag(texture, BRIGHT);
      brightTextures.set(texture, pack.name);
    }
    return true;
  };
  const fileName = (url: string) =>
    /\/model\/texture\w*\/(?:\w+\/)?(\w+)\.bin(?:[?#]|$)/iu.exec(url)?.[1]?.toLowerCase() ?? null;
  const unpack = async (buffer: ArrayBuffer) => {
    const bytes = new Uint8Array(buffer);
    // "%CJS" + version byte + two 4-byte lengths + zlib.
    if (bytes[0] !== 0x25 || bytes[1] !== 0x43 || bytes[2] !== 0x4a || bytes[3] !== 0x53) return bytes;
    const stream = new Blob([bytes.subarray(13)]).stream().pipeThrough(new DecompressionStream("deflate"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  };
  // Usable anchor: four non-flat words over at least four distinct bytes.
  const anchorAt = (view: Uint8Array, at: number) => {
    let distinct = 0;
    for (let a = 0; a < 8; a++) {
      let b = 0;
      while (b < a && view[at + b] !== view[at + a]) b++;
      if (b === a) distinct++;
    }
    if (distinct < 4) return false;
    for (let i = 0; i < 4; i++) if (plain(word(view, at + i))) return false;
    return true;
  };
  const noteUpload = (texture: WebGLTexture | null | undefined, data: ArrayBufferView | null | undefined) => {
    // Most effect textures are 2–32 KB, but large ground and pillar textures
    // exceed 256 KB (Sandstorm's pillar); terrain-sized uploads are never effects.
    if (!texture || !data || data.byteLength < 64 || data.byteLength > MAX_UPLOAD_BYTES) return;
    const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const hash = matchHash(view, 0, view.length);
    if (SIGNATURE_LENGTHS.has(view.length)) {
      const signature = `${view.length}:${matchStride(view.length) === 7 ? hash : sampleHash(view, 0, view.length)}`;
      if (HIDDEN_TEXTURES.has(signature)) flag(texture, HIDDEN);
      if (WARNING_TEXTURES.has(signature)) flag(texture, PROTECTED | WARNING);
    }
    let anchor = -1;
    const limit = Math.min(view.length - 8, (view.length >> 1) + ANCHOR_SEARCH);
    for (let at = view.length >> 1; at <= limit && anchor < 0; at++) if (anchorAt(view, at)) anchor = at;
    if (anchor < 0) return;
    const probes = new Uint8Array(PROBES);
    for (let probe = 0; probe < PROBES; probe++) probes[probe] = view[probeAt(view.length, probe)]!;
    const upload: Upload = {
      texture: new WeakRef(texture), length: view.length, anchor,
      words: [word(view, anchor), word(view, anchor + 1), word(view, anchor + 2), word(view, anchor + 3)],
      probes, hash
    };
    for (const pack of packs) if (settle(pack, upload)) return;
    uploads.push(upload);
    // Trim in batches so a long session never copies the backlog per upload.
    if (uploads.length > MAX_UPLOADS * 2) uploads = uploads.slice(-MAX_UPLOADS);
  };
  // The game shares loaded textures by name, so every newly unpacked pack is
  // matched against all earlier unidentified uploads, not only recent ones.
  // Each pack is indexed once per document even when the game fetches it again.
  const requested = new Set<string>();
  const nativeFetch = globalThis.fetch;
  if (typeof nativeFetch === "function") {
    globalThis.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
      const promise = nativeFetch.call(this, input, init);
      try {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url;
        const name = url ? fileName(url) : null;
        if (name && !requested.has(name) && (BRIGHT_FILES.includes(name) || isProtected(name) || isUnthinned(name)
          || WARNING_COMPANION_FILES.includes(name))) {
          requested.add(name);
          // Clone before the game reads the body: this reaction is attached first.
          void promise
            .then(response => (response.ok ? response.clone().arrayBuffer() : null))
            .then(buffer => (buffer ? unpack(buffer) : null))
            .then(bytes => {
              if (!bytes) {
                requested.delete(name);
                return;
              }
              const pack = indexPack(name, bytes);
              packs.push(pack);
              uploads = uploads.filter(upload => !settle(pack, upload));
            })
            .catch(() => requested.delete(name));
        }
      } catch {
        // Identification is optional; the game's request is never affected.
      }
      return promise;
    } as typeof fetch;
  }

  // ---- GL state mirror and per-draw coefficient ----
  const shaderTypes = new WeakMap<WebGLShader, number>();
  const locations = new WeakMap<WebGLProgram, WebGLUniformLocation | null>();
  // Last coefficient set per program: [alphaOnly, reduce, screen].
  const applied = new WeakMap<WebGLProgram, Float64Array>();
  const effectPrograms = new WeakSet<WebGLProgram>();
  // The bound program's location and last coefficient, looked up once per
  // useProgram/linkProgram instead of on each of 40–170k draws per second.
  let currentLocation: WebGLUniformLocation | null | undefined;
  let currentApplied: Float64Array | undefined;
  const selectProgram = (program: WebGLProgram | null) => {
    state.program = program;
    currentLocation = program ? locations.get(program) : undefined;
    currentApplied = program ? applied.get(program) : undefined;
  };
  const state = {
    units: [] as (WebGLTexture | null)[], unit: 0, program: null as WebGLProgram | null,
    blendOn: false, src: ONE, dst: 0, srcAlpha: ONE, dstAlpha: 0, equation: ADD,
    depthTest: false, depthMask: true, framebuffer: null as WebGLFramebuffer | null,
    viewportWidth: 0, viewportHeight: 0
  };

  const patchFragment = (source: string) => {
    if (typeof source !== "string" || !/\bgl_FragColor\b/u.test(source) ||
        !/\bvoid\s+main\s*\(/u.test(source) || source.includes("fmsFx")) return source;
    return source.replace(/\bvoid\s+main\s*\(/u, "void fms_main(") + `
uniform mediump vec3 fmsFx;
void main() {
  fms_main();
  if (fmsFx.y != 0.0 || fmsFx.z > 0.5) {
    mediump float b = 1.0 - fmsFx.y;
    if (b > 1.0) gl_FragColor.rgb *= b;
    else if (fmsFx.x > 0.5) gl_FragColor.a *= b; else gl_FragColor *= b;
    if (fmsFx.z > 0.5 && fmsFx.x > 0.5) gl_FragColor.rgb *= gl_FragColor.a;
  }
}
`;
  };

  // Copies of one texture per frame and render target: mesh copies are
  // divided by the count, particle clouds are thinned by it.
  type Copies = {
    frame: number; counts: Map<WebGLTexture, number>; last: Map<WebGLTexture, number>;
    smoothed: Map<WebGLTexture, number>;
  };
  const DEFAULT_TARGET = {};
  const copiesByTarget = new WeakMap<object, Copies>();
  let effectFrame = 0;
  let frameEffects = 0;
  const smoothTexture = (copies: Copies, texture: WebGLTexture) => {
    const target = Math.max(copies.last.get(texture) ?? 1, 1);
    const current = copies.smoothed.get(texture) ?? 1;
    // Rise quickly, fall slowly: avoids flicker as counts jitter per frame.
    const next = current + (target - current) * (target > current ? 0.5 : 0.08);
    if (next < 1.02 && target === 1) copies.smoothed.delete(texture);
    else copies.smoothed.set(texture, next);
  };
  /** The current target's counts, rolled over lazily at its first draw of a frame. */
  const copiesForTarget = (): Copies => {
    const key = state.framebuffer ?? DEFAULT_TARGET;
    let copies = copiesByTarget.get(key);
    if (!copies) {
      copies = { frame: effectFrame, counts: new Map(), last: new Map(), smoothed: new Map() };
      copiesByTarget.set(key, copies);
    } else if (copies.frame !== effectFrame) {
      // A target skipped for frames decays one step instead of keeping stale counts.
      copies.last = copies.frame === effectFrame - 1 ? copies.counts : new Map();
      copies.counts = new Map();
      copies.frame = effectFrame;
      // Walk both maps without allocating a merged key set every frame.
      for (const texture of copies.smoothed.keys()) smoothTexture(copies, texture);
      for (const texture of copies.last.keys()) if (!copies.smoothed.has(texture)) smoothTexture(copies, texture);
    }
    return copies;
  };

  // ---- Development draw trace (read-only; absent in packaged builds) ----
  const report = typeof initial.report === "function" ? initial.report : null;
  const traceIds = new WeakMap<object, number>();
  let nextTraceId = 1;
  const traceId = (value: object | null | undefined) => {
    if (!value) return 0;
    let id = traceIds.get(value);
    if (!id) {
      id = nextTraceId++;
      traceIds.set(value, id);
    }
    return id;
  };
  const textureShapes = new WeakMap<WebGLTexture, string>();
  type TraceGroup = {
    target: number; viewport: string; texture: number; shape: string; kind: string; mode: number;
    blend: string; depth: string; effect: boolean; draws: number; vertices: number;
    maxVertices: number; skipped: number; applied: number; frame: number; frameDraws: number;
    maxFrameDraws: number;
  };
  const traceGroups = new Map<string, TraceGroup>();
  let traceFrame = 0, traceFrames = 0, traceSince = 0, traceCanvas = "";
  const traceDraw = (gl: Gl, mode: number, count: number, outcome: number) => {
    if (!state.blendOn) return;
    // Pass-through pages never classify; the trace applies the same rule.
    if (state.program && state.dst === ONE && state.depthTest && state.equation === ADD) {
      effectPrograms.add(state.program);
    }
    let texture: WebGLTexture | null = null;
    for (let index = 0; index < state.units.length && !texture; index++) texture = state.units[index] ?? null;
    const effect = state.program !== null && effectPrograms.has(state.program);
    const flags = (texture && textureFlags.get(texture)) ?? 0;
    const key = `${traceId(state.framebuffer)}|${traceId(texture)}|${mode}|${state.src},${state.dst},` +
      `${state.equation}|${+state.depthTest}${+state.depthMask}|${+effect}`;
    let group = traceGroups.get(key);
    if (!group) {
      group = {
        target: traceId(state.framebuffer), viewport: `${state.viewportWidth}x${state.viewportHeight}`,
        texture: traceId(texture), shape: (texture && textureShapes.get(texture)) ?? "",
        kind: !texture ? "" : flags & PROTECTED ? "protected" : flags & HIDDEN ? "hit"
          : brightTextures.get(texture) ?? "",
        mode, blend: `${state.src},${state.dst},${state.equation}`,
        depth: `${+state.depthTest}${+state.depthMask}`, effect, draws: 0, vertices: 0, maxVertices: 0,
        skipped: 0, applied: 0, frame: -1, frameDraws: 0, maxFrameDraws: 0
      };
      traceGroups.set(key, group);
    }
    group.draws++;
    group.vertices += count;
    group.maxVertices = Math.max(group.maxVertices, count);
    if (outcome === SKIP) group.skipped++;
    else if (outcome === APPLY) group.applied++;
    if (group.frame !== traceFrame) {
      group.frame = traceFrame;
      group.frameDraws = 0;
    }
    group.maxFrameDraws = Math.max(group.maxFrameDraws, ++group.frameDraws);
    traceCanvas = `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`;
  };
  const flushTrace = () => {
    traceFrame++;
    traceFrames++;
    const now = performance.now();
    if (now - traceSince < 1000) return;
    if (traceGroups.size) {
      const groups = [...traceGroups.values()]
        .sort((left, right) => right.vertices - left.vertices)
        .slice(0, 64)
        .map(({ frame: _frame, frameDraws: _frameDraws, ...group }) => group);
      report?.(JSON.stringify({
        at: Date.now(), ms: Math.round(now - traceSince), frames: traceFrames, canvas: traceCanvas, groups
      }));
    }
    traceGroups.clear();
    traceFrames = 0;
    traceSince = now;
  };

  const nextFrame = () => {
    try {
      // The game often renders below display refresh: a refresh without any
      // effect draw is not a game frame.
      if (frameEffects) {
        effectFrame++;
        frameEffects = 0;
      }
      if (report) flushTrace();
    } catch {
      // Frame accounting is presentation-only.
    }
    // event-topology: presentation (frame boundary for per-frame copy counts)
    requestAnimationFrame(nextFrame);
  };

  // Per-draw output of `effectValue`; plain numbers avoid per-draw allocation.
  let fxAlphaOnly = 0, fxReduce = 0, fxScreen = 0;
  // IDENTITY: no coefficient. APPLY: use the fx* values. SKIP: invisible draw.
  const IDENTITY = 0, APPLY = 1, SKIP = 2;
  const effectValue = (drawMode: number): number => {
    const program = state.program;
    const darken = state.equation === REVERSE_SUBTRACT;
    if (!program || !state.blendOn || (state.equation !== ADD && !darken)) return IDENTITY;
    const additive = state.dst === ONE;
    if (additive && state.depthTest && !darken) effectPrograms.add(program);
    if (!effectPrograms.has(program) || !(additive || !state.depthMask)) return IDENTITY;
    // One pass over the bound units: hit, bright, protected and the main texture.
    let flags = 0, mainFlags = 0;
    let texture: WebGLTexture | null = null;
    for (let index = 0; index < state.units.length; index++) {
      const unit = state.units[index];
      if (!unit) continue;
      const unitFlags = textureFlags.get(unit) ?? 0;
      if (!texture) {
        texture = unit;
        mainFlags = unitFlags;
      }
      flags |= unitFlags;
    }
    const hidden = hideHitEffects && (flags & HIDDEN) !== 0;
    const bright = dimBrightSkills && (flags & BRIGHT) !== 0;
    // Draw recency only chooses this draw's brightness: no timer runs and
    // nothing waits on it.
    if (flags & WARNING) lastWarningAt = performance.now();
    // Protected effects always draw exactly as the game intends.
    if (flags & PROTECTED) return IDENTITY;
    // A ring drawn with an on-screen Boss warning belongs to that warning.
    if (flags & COMPANION && performance.now() - lastWarningAt < WARNING_COMPANION_MS) return IDENTITY;
    // Darkening draws follow the level like any effect; only textures on the
    // bright list (Gravity Well) dim further, so Original leaves other dark
    // ground effects as the game draws them.
    const dimming = brightness < 1 || bright;
    const thin = density < 1 && texture !== null && !(mainFlags & UNTHINNED);
    if (!dimming && !hidden && !thin) return IDENTITY;
    if (hidden) return SKIP;
    let level = brightness;
    frameEffects++;
    if (bright) level *= BRIGHT_FACTOR;
    const stackPower = drawMode === TRIANGLES || !dimBrightSkills
      ? undefined
      : PARTICLE_STACK[(texture && brightTextures.get(texture)) ?? ""];
    // Copy division belongs to dimming; undimmed effects keep their light.
    const power = !dimming ? undefined : drawMode === TRIANGLES ? 1 : stackPower;
    if (texture && (power || thin)) {
      const { counts, smoothed } = copiesForTarget();
      const sofar = (counts.get(texture) ?? 0) + 1;
      counts.set(texture, sofar);
      // Stacked particles: only the first copies draw, and together they keep
      // the total brightness the whole stack had.
      if (stackPower && sofar > PARTICLE_STACK_LIMIT) return SKIP;
      // A newly appearing effect has no previous count yet and draws in full.
      const previous = smoothed.get(texture) ?? 1;
      let kept = Infinity;
      const mesh = drawMode === TRIANGLES;
      if (thin && previous > (mesh ? MESH_THRESHOLD : DENSITY_THRESHOLD)) {
        kept = Math.max(mesh ? 1 : DENSITY_THRESHOLD, Math.ceil(previous * density));
        if (sofar > kept) return SKIP;
      }
      let copies = Math.max(previous, sofar);
      if (stackPower) copies = Math.min(copies, PARTICLE_STACK_LIMIT);
      const drawn = Math.min(copies, kept);
      if (power) {
        if (drawn > 1) level *= drawn ** -power;
      } else if (additive && drawn < copies) {
        // Survivors carry the skipped copies' light.
        level *= Math.min(copies / drawn, MAX_GAIN);
      }
    }
    // 1/4096 precision: stacked particles are dimmed to ~1/1000 each.
    fxReduce = Math.round((1 - level) * 4096) / 4096;
    // A fully cancelled draw contributes no colour; skipping it also keeps an
    // invisible effect from writing depth over the scene behind it.
    if (fxReduce >= 1) return SKIP;
    fxAlphaOnly = state.src === SRC_ALPHA ? 1 : 0;
    // Darkening effects only fade their alpha; they never switch to screen,
    // and undimmed effects keep the game's own additive blending.
    fxScreen = additive && !darken && dimming ? 1 : 0;
    return APPLY;
  };

  for (const prototype of prototypes) {
    // GL entry points are forwarded verbatim with the game's own arguments.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    type GlFunction = (this: Gl, ...args: any[]) => unknown;
    const nativeBlend = prototype.blendFuncSeparate as GlFunction;
    const wrap = (name: string, replace: (original: GlFunction) => GlFunction) => {
      const original = prototype[name];
      if (typeof original === "function") prototype[name] = replace(original as GlFunction);
    };
    const quietly = (task: () => void) => {
      try { task(); } catch { /* bookkeeping never blocks the game's GL call */ }
    };
    wrap("createShader", original => function (this: Gl, type: number) {
      const shader = original.call(this, type);
      quietly(() => { if (shader) shaderTypes.set(shader, type); });
      return shader;
    });
    wrap("shaderSource", original => function (this: Gl, shader: WebGLShader, source: string) {
      let next = source;
      quietly(() => { if (shaderTypes.get(shader) === this.FRAGMENT_SHADER) next = patchFragment(source); });
      return original.call(this, shader, next);
    });
    wrap("linkProgram", original => function (this: Gl, program: WebGLProgram) {
      const result = original.call(this, program);
      quietly(() => {
        locations.set(program, this.getUniformLocation(program, "fmsFx"));
        // Linking resets uniforms to zero, so no coefficient is left to clear.
        applied.delete(program);
        if (program === state.program) selectProgram(program);
      });
      return result;
    });
    wrap("useProgram", original => function (this: Gl, program: WebGLProgram | null) {
      quietly(() => selectProgram(program));
      return original.call(this, program);
    });
    wrap("enable", original => function (this: Gl, cap: number) {
      if (cap === this.BLEND) state.blendOn = true;
      else if (cap === this.DEPTH_TEST) state.depthTest = true;
      return original.call(this, cap);
    });
    wrap("disable", original => function (this: Gl, cap: number) {
      if (cap === this.BLEND) state.blendOn = false;
      else if (cap === this.DEPTH_TEST) state.depthTest = false;
      return original.call(this, cap);
    });
    wrap("blendFunc", original => function (this: Gl, src: number, dst: number) {
      state.src = state.srcAlpha = src;
      state.dst = state.dstAlpha = dst;
      return original.call(this, src, dst);
    });
    wrap("blendFuncSeparate", original => function (
      this: Gl, src: number, dst: number, srcAlpha: number, dstAlpha: number
    ) {
      state.src = src; state.dst = dst; state.srcAlpha = srcAlpha; state.dstAlpha = dstAlpha;
      return original.call(this, src, dst, srcAlpha, dstAlpha);
    });
    wrap("blendEquation", original => function (this: Gl, mode: number) {
      state.equation = mode;
      return original.call(this, mode);
    });
    wrap("blendEquationSeparate", original => function (this: Gl, mode: number, modeAlpha: number) {
      state.equation = mode;
      return original.call(this, mode, modeAlpha);
    });
    wrap("activeTexture", original => function (this: Gl, texture: number) {
      state.unit = texture - this.TEXTURE0;
      return original.call(this, texture);
    });
    wrap("bindFramebuffer", original => function (this: Gl, target: number, framebuffer: WebGLFramebuffer | null) {
      // FRAMEBUFFER (both) or DRAW_FRAMEBUFFER: the target draws land in.
      if (target === 0x8d40 || target === 0x8ca9) state.framebuffer = framebuffer;
      return original.call(this, target, framebuffer);
    });
    wrap("viewport", original => function (this: Gl, x: number, y: number, width: number, height: number) {
      state.viewportWidth = width;
      state.viewportHeight = height;
      return original.call(this, x, y, width, height);
    });
    wrap("bindTexture", original => function (this: Gl, target: number, texture: WebGLTexture | null) {
      if (target === this.TEXTURE_2D) state.units[state.unit] = texture;
      return original.call(this, target, texture);
    });
    const noteShape = (width: unknown, height: unknown, compressed: boolean) => {
      const texture = state.units[state.unit];
      if (report && texture) textureShapes.set(texture, `${Number(width)}x${Number(height)}${compressed ? "c" : ""}`);
    };
    wrap("compressedTexImage2D", original => function (this: Gl, ...args: unknown[]) {
      quietly(() => {
        if (args[1] !== 0) return;
        noteShape(args[3], args[4], true);
        noteUpload(state.units[state.unit], args[6] as ArrayBufferView);
      });
      return original.apply(this, args);
    });
    wrap("texImage2D", original => function (this: Gl, ...args: unknown[]) {
      quietly(() => {
        if (args[1] !== 0) return;
        if (args.length >= 9) noteShape(args[3], args[4], false);
        else {
          const source = args[5] as { width?: number; height?: number } | null;
          noteShape(source?.width, source?.height, false);
        }
        if (args.length >= 9 && ArrayBuffer.isView(args[8])) {
          noteUpload(state.units[state.unit], args[8] as ArrayBufferView);
        }
      });
      return original.apply(this, args);
    });
    wrap("depthMask", original => function (this: Gl, flag: boolean) {
      state.depthMask = !!flag;
      return original.call(this, flag);
    });
    // FORWARD: the game's draw as is. SCREEN: the draw with screen blending.
    const FORWARD = 0, SCREEN = 1;
    // Classification of the latest draw for the development trace.
    let traced = IDENTITY;
    const classify = (gl: Gl, mode: number): number => {
      traced = IDENTITY;
      try {
        const program = state.program;
        const location = currentLocation;
        if (!program || !location) return FORWARD;
        const last = currentApplied;
        // Pass-through settings and unblended draws (the opaque scene) skip
        // classification; they only clear a coefficient the program kept from
        // an earlier effect draw or from before dimming was turned off.
        if (passThrough || !state.blendOn) {
          if (last && (last[0] || last[1] || last[2])) {
            gl.uniform3f(location, 0, 0, 0);
            last.fill(0);
          }
          return FORWARD;
        }
        const outcome = effectValue(mode);
        traced = outcome;
        if (outcome === SKIP) return SKIP;
        const alphaOnly = outcome === APPLY ? fxAlphaOnly : 0;
        const reduce = outcome === APPLY ? fxReduce : 0;
        const screen = outcome === APPLY ? fxScreen : 0;
        if (!last || last[0] !== alphaOnly || last[1] !== reduce || last[2] !== screen) {
          gl.uniform3f(location, alphaOnly, reduce, screen);
          if (last) { last[0] = alphaOnly; last[1] = reduce; last[2] = screen; }
          else {
            currentApplied = Float64Array.of(alphaOnly, reduce, screen);
            applied.set(program, currentApplied);
          }
        }
        return screen === 1 ? SCREEN : FORWARD;
      } catch {
        // Bookkeeping never blocks the game's GL call.
        return FORWARD;
      }
    };
    const prepare = (gl: Gl, mode: number, count: number): number => {
      const result = classify(gl, mode);
      if (report) quietly(() => traceDraw(gl, mode, count, traced));
      return result;
    };
    // Colour only: the alpha channel keeps the destination value.
    const screenBlend = (gl: Gl) => nativeBlend.call(gl, ONE_MINUS_DST_COLOR, ONE, 0, ONE);
    const restoreBlend = (gl: Gl) => nativeBlend.call(gl, state.src, state.dst, state.srcAlpha, state.dstAlpha);
    // Fixed parameters: draws run thousands of times per frame, so the
    // wrappers allocate no argument arrays.
    wrap("drawArrays", original => function (this: Gl, mode: number, first: number, count: number) {
      const outcome = prepare(this, mode, count);
      if (outcome === SKIP) return undefined;
      if (outcome === FORWARD) return original.call(this, mode, first, count);
      screenBlend(this);
      try {
        return original.call(this, mode, first, count);
      } finally {
        restoreBlend(this);
      }
    });
    wrap("drawElements", original => function (this: Gl, mode: number, count: number, type: number, offset: number) {
      const outcome = prepare(this, mode, count);
      if (outcome === SKIP) return undefined;
      if (outcome === FORWARD) return original.call(this, mode, count, type, offset);
      screenBlend(this);
      try {
        return original.call(this, mode, count, type, offset);
      } finally {
        restoreBlend(this);
      }
    });
  }

  // event-topology: presentation (frame boundary for per-frame copy counts)
  requestAnimationFrame(nextFrame);
  for (const prototype of prototypes) {
    Object.defineProperty(prototype, MARK, { configurable: false, enumerable: false, writable: false, value: true });
  }
  return apply;
}
