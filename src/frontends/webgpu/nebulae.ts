// Young stars light one volume. Its density has a history and travels with
// the gas while the pressure field follows the current stellar positions.
const side = 88;
const cell = Math.fround(0.058); // kpc

export const nebulaBoundsCode = /* wgsl */ `
  const nebulaCell = ${cell};
  const nebulaWidth = ${side * cell};
  const nebulaEdge = 0.5 * nebulaWidth;

  fn nebulaOrigin() -> vec3f {
    return floor(frame.origin / nebulaCell + 0.5) * nebulaCell;
  }

  fn nebulaShare(p: vec3f) -> f32 {
    return frame.nebulaVolume * (1.0 - smoothstep(1.50, nebulaEdge - nebulaCell, length(p - frame.origin)));
  }

  fn nurseryRadius(age: f32, birthRadius: f32) -> f32 {
    let cleared = smoothstep(0.4, 5.5, age);
    let birth = smoothstep(0.08, 0.48, birthRadius);
    return mix(0.60, 0.91, cleared) * mix(0.89, 1.14, birth);
  }

  fn nebulaFlowUV(p: vec3f, size: u32) -> vec3f {
    return clamp(p / f32(size) + 0.5, vec3f(0.025), vec3f(0.975));
  }
`;

const depositCode = /* wgsl */ `
  const side = ${side}u;
  struct Cell {
    material: atomic<u32>,
    pressure: atomic<u32>,
  };
  @group(0) @binding(1) var<storage, read_write> cells: array<Cell>;
  @group(0) @binding(2) var<storage, read> positions: array<f32>;
  @group(0) @binding(3) var<storage, read> lights: array<f32>;
  @group(0) @binding(4) var<storage, read> ages: array<f32>;
  @group(0) @binding(5) var grid: texture_storage_3d<rgba16float, write>;
  @group(0) @binding(6) var noise: texture_3d<f32>;
  @group(0) @binding(7) var repeatNoise: sampler;
  @group(0) @binding(8) var history: texture_3d<f32>;
  @group(0) @binding(9) var flow: texture_3d<f32>;
  @group(0) @binding(10) var linear: sampler;
  // Previous grid center, followed by the elapsed Myr. A negative step seeds a fresh grid.
  @group(0) @binding(11) var<uniform> previous: vec4f;
  @group(0) @binding(12) var<storage, read> keys: array<f32>;
  @group(0) @binding(13) var<storage, read> birthRadii: array<f32>;

  fn cellIndex(p: vec3u) -> u32 {
    return p.x + side * (p.y + side * p.z);
  }

  @compute @workgroup_size(64)
  fn deposit(
    @builtin(workgroup_id) group: vec3u,
    @builtin(num_workgroups) groups: vec3u,
    @builtin(local_invocation_index) lane: u32,
  ) {
    let row = group.x + groups.x * group.y;
    if (row >= u32(frame.stars)) { return; }
    let at = 3u * row;
    let glow = lights[at];
    if (glow <= 0.0) { return; }

    let p = vec3f(positions[at], positions[at + 1u], positions[at + 2u]) - nebulaOrigin();
    let age = ages[row];
    let cleared = smoothstep(0.4, 5.5, age);
    let shape = scatter(mixBits(u32(keys[row])) ^ 0x7cc391e9u) + 0.5;
    let radius = nurseryRadius(age, birthRadii[row]);
    // Broad cavities vary in size, orientation and how far they open on either side.
    let angle = shape.x * 6.283185;
    let axis = vec2f(cos(angle), sin(angle));
    let axes = vec3f(mix(0.91, 1.36, shape.y), mix(0.70, 0.95, shape.z), mix(1.08, 0.76, shape.y));
    let span = axes * (radius / nebulaCell);
    let bounds = vec3f(length(span.xz * axis), span.y, length(span.xz * axis.yx));
    if (any(abs(p) >= nebulaEdge + nebulaCell * bounds)) { return; }
    let center = (p + nebulaEdge) / nebulaCell - 0.5;
    let lo = max(vec3i(ceil(center - bounds)), vec3i(0));
    let hi = min(vec3i(floor(center + bounds)), vec3i(i32(side) - 1));
    if (any(hi < lo)) { return; }
    let extent = vec3u(hi - lo + 1);
    let strength = sqrt(min(glow, 2.0) * 4.0);
    let bias = 1.35 * (shape.z - 0.5);
    let opening = smoothstep(0.28, 0.82, shape.y);
    for (var i = lane; i < extent.x * extent.y * extent.z; i += 64u) {
      let cell = vec3u(lo) + vec3u(i % extent.x, (i / extent.x) % extent.y, i / (extent.x * extent.y));
      let offset = vec3f(cell) - center;
      let d = vec3f(dot(offset.xz, axis), offset.y, dot(offset.xz, vec2f(-axis.y, axis.x))) / span;
      let r2 = dot(d, d);
      if (r2 >= 1.0) { continue; }
      let envelope = (1.0 - r2) * (1.0 - r2) * strength;
      // Some cavities open along a narrow channel as the gas clears.
      let vent = smoothstep(0.05, 0.59, d.x) * (1.0 - smoothstep(0.17, 0.62, length(d.yz)));
      let pressure = envelope * (1.0 + bias * d.x + 1.55 * opening * vent)
        * mix(0.65, 1.05, cleared) / (0.22 + 2.2 * r2);
      let index = cellIndex(cell);
      atomicAdd(&cells[index].material, u32(1024.0 * envelope + 0.5));
      atomicAdd(&cells[index].pressure, u32(1024.0 * pressure + 0.5));
    }
  }

  fn flowAt(p: vec3f) -> vec3f {
    let gas = textureSampleLevel(flow, linear, nebulaFlowUV(p, textureDimensions(flow).x), 0.0).xyz;
    let phase = 0.38 * frame.elapsed;
    let q = vec3f(4.25, 5.10, 3.80) * p;
    // Each component varies across the other axes. The unresolved eddies fold
    // the drifting gas and stretch it along the larger simulated flow.
    let eddies = sin(q.zxy + vec3f(phase, 2.0 - phase, 4.1 + 0.55 * phase))
      - 0.68 * cos(q.yzx + vec3f(3.8 - phase, 1.1 + phase, 0.64 * phase));
    let shear = sin(2.7 * q.yzx + vec3f(1.8, -phase, 2.9));
    return gas / sqrt(1.0 + 4.0 * dot(gas, gas)) + 0.19 * eddies + 0.044 * shear;
  }

  @compute @workgroup_size(4, 4, 4)
  fn storeField(@builtin(global_invocation_id) cell: vec3u) {
    let at = cellIndex(cell);
    let material = f32(atomicLoad(&cells[at].material)) / 1024.0;
    let p = nebulaOrigin() + (vec3f(cell) + 0.5) * nebulaCell - nebulaEdge;
    let dt = previous.w;
    var carried = vec4f(0.0);
    var overlap = 0.0;
    if (dt >= 0.0) {
      var trace = p;
      if (dt > 0.0) {
        // Trace back through the velocity field. A paused pan only resamples
        // the previous grid at the same coordinates in the galaxy.
        let travel = min(dt, 0.9);
        var velocity = flowAt(p);
        if (travel > 0.12) {
          velocity = flowAt(p - (0.5 * travel) * velocity);
        }
        trace -= travel * velocity;
      }
      let uv = (trace - previous.xyz) / nebulaWidth + 0.5;
      let edge = abs(uv - 0.5);
      overlap = 1.0 - smoothstep(0.46, 0.5, max(edge.x, max(edge.y, edge.z)));
      if (overlap > 0.0) {
        carried = textureSampleLevel(history, linear, uv, 0.0);
      }
    }
    if (material == 0.0 && carried.x < 0.004) {
      textureStore(grid, cell, vec4f(0.0));
      return;
    }
    let pressure = log2(1.0 + f32(atomicLoad(&cells[at].pressure)) / 1024.0);
    let broad = textureSampleLevel(noise, repeatNoise,
      vec3f(0.34, 0.58, 0.45) * p + vec3f(0.21, 0.63, 0.34), 3.05).rg;
    let ambient = smoothstep(0.13, 0.76, sqrt(broad.x * 34.0) + 0.38 * broad.y);
    let fresh = (1.0 - exp(-0.95 * material)) * (0.43 + 0.57 * ambient);
    let elapsed = max(dt, 0.0);
    let keep = overlap * exp(-elapsed / 2.0);
    let density = mix(fresh, carried.x, keep);
    let ridge = mix(ambient, carried.z, keep * smoothstep(0.012, 0.19, carried.x));
    let cavity = mix(pressure, carried.y, overlap * exp(-elapsed / 0.78));
    let light = pressure / (0.68 + pressure);
    let afterglow = max(light, carried.w * overlap * exp(-elapsed / 1.38));
    textureStore(grid, cell, vec4f(density, cavity, ridge, afterglow));
  }
`;

export const nebulaRayCode = /* wgsl */ `
  @group(1) @binding(0) var nebulaGrid: texture_3d<f32>;
  @group(1) @binding(1) var nebulaFlow: texture_3d<f32>;

  // Advect two traces of the unresolved structure and blend through their wraps.
  fn nebulaFolds(world: vec3f, velocity: vec3f, mip: f32) -> vec2f {
    let frequency = vec3f(0.68, 1.17, 0.78);
    let age = fract(frame.elapsed / 4.0 + vec2f(0.0, 0.5)) * 4.0;
    let a = textureSampleLevel(clouds, repeating, frequency * (world - velocity * age.x), mip).rg;
    let b = textureSampleLevel(clouds, repeating, frequency * (world - velocity * age.y), mip).rg;
    return mix(a, b, smoothstep(0.0, 2.0, abs(age.x - 2.0)));
  }

  @vertex
  fn nebulaScreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.0, 1.0);
  }

  @fragment
  fn marchNebula(@builtin(position) pixel: vec4f) -> Light {
    let uv = pixel.xy / frame.nebulaViewport;
    let view = (uv - 0.5) * frame.viewport * vec2f(1.0, -1.0) / frame.scale;
    let ray = (vec4f(view, -1.0, 0.0) * frame.view).xyz;
    let eye = (vec4f(0.0, 0.0, frame.distance, 0.0) * frame.view).xyz + frame.origin;
    let origin = nebulaOrigin();
    let offset = eye - origin;
    let slope = length(ray);
    let along = -dot(offset, ray) / slope;
    let closest = offset + along * ray / slope;
    let chord2 = nebulaEdge * nebulaEdge - dot(closest, closest);
    if (chord2 <= 0.0) { discard; }
    let chord = sqrt(chord2);
    let lo = max(0.0, (along - chord) / slope);
    let hi = (along + chord) / slope;
    if (hi <= lo) { discard; }

    let step = 0.038 / slope;
    let previous = lo - step * fract((lo - frame.distance) / step);
    var behind = vec3f(0.0);
    var front = vec3f(0.0);
    var moment = 0.0;
    var total = 0.0;
    var transmission = 1.0;
    for (var start = previous; start < hi && transmission > 0.012; start += step) {
      let span = min(hi, start + step) - max(lo, start);
      let depth = max(1e-5, start + step * 0.5);
      let p = eye + depth * ray;
      let share = nebulaShare(p);
      if (share <= 0.0) { continue; }
      let field = textureSampleLevel(nebulaGrid, linearDust, (p - origin) / nebulaWidth + 0.5, 0.0);
      if (field.x <= 0.009) {
        // The field varies over several cells. Step over the vacuum cheaply.
        start += step;
        continue;
      }

      let flowUV = nebulaFlowUV(p, textureDimensions(nebulaFlow).x);
      let flow = textureSampleLevel(nebulaFlow, linearDust, flowUV, 0.0);
      let mip = 0.75 + 0.72 * sqrt(depth);
      let ridge = field.z;
      // Bend the small folds with the carried ridges and break up the texture's
      // repetition with broader turns in galaxy coordinates.
      let warped = p + (ridge - 0.5) * vec3f(0.23, 0.12, -0.19)
        + 0.09 * sin(vec3f(2.65, 2.10, 2.42) * p.yzx + vec3f(1.23, 0.31, 2.56));
      let detail = nebulaFolds(warped, flow.xyz, mip);
      let bank = sqrt(detail.x * 30.0);
      let filament = smoothstep(0.07, 0.64, detail.y);
      let folds = textureSampleLevel(clouds, repeating,
        3.55 * warped.yzx + vec3f(0.10 * bank), max(0.6, mip - 0.55)).rg;
      let fine = smoothstep(0.07, 0.56, folds.y);
      // Dense ridges keep their walls. Erosion varies more across tenuous
      // gas, breaking some of the rims into gaps and wisps.
      let corrugation = mix(0.48, 0.16, ridge) * (filament - 0.5) + 0.15 * (fine - 0.5);
      let edge = field.y - 0.99 - 0.58 * bank - 0.37 * ridge - corrugation;
      let cavity = smoothstep(-0.16, 0.29, edge);
      let rim = exp2(-mix(11.0, 6.25, ridge) * abs(edge));
      let mass = field.x * (0.21 + 0.15 * filament + 1.03 * bank)
        * (0.31 + 0.69 * ridge)
        * (0.86 + 0.14 * smoothstep(0.0, 1.0, flow.w));
      let light = field.y / (0.68 + field.y);
      let residual = max(0.0, field.w - light);
      let ionized = light * (0.08 + 0.17 * filament) * (1.0 - 0.80 * cavity);
      let wake = residual * (0.21 + 0.86 * filament * fine);
      let wallCoverage = smoothstep(0.23, 0.84, 0.76 * ridge + 0.46 * filament + 0.19 * fine);
      let wall = rim * (0.23 + 0.97 * filament + 1.34 * fine) * (0.24 + 0.76 * wallCoverage);
      let rose = mix(vec3f(0.36, 0.25, 0.53), vec3f(1.0, 0.19, 0.28), 1.0 - cavity);
      let litEdge = vec3f(1.0, 0.37, 0.38);
      let dust = mass * (1.0 - cavity) * (0.40 + 1.24 * bank + 3.2 * folds.x);
      let segment = span * slope * share;
      let emission = transmission * segment * mass * (rose * (ionized + wake) + litEdge * wall);
      let weight = luminance(emission);
      moment += weight * depth;
      total += weight;
      let past = select(0.0, max(depth - frame.lensDepth, 0.0) / depth, frame.lensMass > 0.0);
      behind += past * emission;
      front += (1.0 - past) * emission;
      transmission *= exp(-3.5 * dust * segment);
    }

    let transmitted = throughDust(uv, max(1e-5, moment / max(1e-8, total)), 0.0);
    return Light(vec4f(behind * transmitted, 0.0), vec4f(front * transmitted, 0.0));
  }
`;

type Inputs = {
  frame: GPUBuffer;
  stars: Record<'position' | 'light' | 'age' | 'key' | 'birthRadius', GPUBuffer>;
  flow: GPUTextureView;
  clouds: GPUTextureView;
  repeating: GPUSampler;
  linear: GPUSampler;
};

export function createNebulaVolume(device: GPUDevice, frameCode: string, inputs: Inputs) {
  const { frame, stars, flow, clouds, repeating, linear } = inputs;
  const module = device.createShaderModule({ code: frameCode + nebulaBoundsCode + depositCode });
  const cells = device.createBuffer({
    size: side ** 3 * 8,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const history = [0, 1].map(() =>
    device
      .createTexture({
        dimension: '3d',
        size: [side, side, side],
        format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
      })
      .createView()
  );
  const previous = device.createBuffer({
    size: 16,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const deposit = device.createComputePipeline({
    layout: 'auto',
    compute: { module, entryPoint: 'deposit' },
  });
  const depositGroup = device.createBindGroup({
    layout: deposit.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frame } },
      { binding: 1, resource: { buffer: cells } },
      { binding: 2, resource: { buffer: stars.position } },
      { binding: 3, resource: { buffer: stars.light } },
      { binding: 4, resource: { buffer: stars.age } },
      { binding: 12, resource: { buffer: stars.key } },
      { binding: 13, resource: { buffer: stars.birthRadius } },
    ],
  });
  const store = device.createComputePipeline({
    layout: 'auto',
    compute: { module, entryPoint: 'storeField' },
  });
  const storeGroups = history.map((grid, i) =>
    device.createBindGroup({
      layout: store.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: frame } },
        { binding: 1, resource: { buffer: cells } },
        { binding: 5, resource: grid },
        { binding: 6, resource: clouds },
        { binding: 7, resource: repeating },
        { binding: 8, resource: history[1 - i] },
        { binding: 9, resource: flow },
        { binding: 10, resource: linear },
        { binding: 11, resource: { buffer: previous } },
      ],
    })
  );
  const layout = device.createBindGroupLayout({
    entries: [0, 1].map((binding) => ({
      binding,
      visibility: GPUShaderStage.FRAGMENT,
      texture: { viewDimension: '3d' as const },
    })),
  });
  const groups = history.map((grid) =>
    device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: grid },
        { binding: 1, resource: flow },
      ],
    })
  );
  const origin = new Float32Array(4);
  let current = 0;
  let stored = 0;
  let time: number | undefined;
  let dirty = false;
  return {
    layout,
    get group() {
      return groups[current];
    },
    invalidate() {
      dirty = true;
    },
    update(encoder: GPUCommandEncoder, count: number, target: Float32Array, elapsed: number) {
      const at = target.map((value) => Math.floor(Math.fround(Math.fround(value / cell) + 0.5)) * cell);
      const step = time === undefined ? -1 : elapsed - time;
      if (!dirty && stored === count && step === 0 && at.every((value, axis) => value === origin[axis])) {
        return;
      }
      origin[3] = step > 3.0 || step < 0.0 ? -1 : step;
      device.queue.writeBuffer(previous, 0, origin);
      origin.set(at);
      stored = count;
      time = elapsed;
      dirty = false;
      current = 1 - current;
      encoder.clearBuffer(cells);
      const pass = encoder.beginComputePass();
      const columns = Math.min(4096, count);
      pass.setPipeline(deposit);
      pass.setBindGroup(0, depositGroup);
      pass.dispatchWorkgroups(columns, Math.ceil(count / columns));
      pass.setPipeline(store);
      pass.setBindGroup(0, storeGroups[current]);
      pass.dispatchWorkgroups(side / 4, side / 4, side / 4);
      pass.end();
    },
  };
}
