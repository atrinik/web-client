import assert from 'node:assert/strict';

export type Any = Record<string, any>;

/** Fails for numbers that Tilewright refuses. */
function check(object: Any): void {
  for (const name of ['id', 'level', 'rank', 'subLayer', 'z']) assert.ok(Number.isInteger(object[name] ?? 0), `${name} must be an integer: ${object[name]}`);
  for (const name of ['tile', 'footprint']) for (const each of object[name] ?? []) assert.ok(Number.isInteger(each), `${name} must be integers: ${object[name]}`);
  for (const name of ['offset', 'scale']) for (const each of object[name] ?? []) assert.ok(Number.isFinite(each), `${name} must be finite: ${object[name]}`);
  for (const name of ['alpha', 'rotation', 'showThrough', 'grayscale']) assert.ok(Number.isFinite(object[name] ?? 0), `${name} must be finite: ${object[name]}`);
  for (const each of object['scale'] ?? []) assert.ok(each > 0 && each <= 16, `scale must be above 0 and at most 16: ${object['scale']}`);
  if (object['contact']) assert.ok(object['contact'].radius <= Math.min(...(object['footprint'] ?? [1, 1])) / 2, 'the contact shadow is larger than its footprint');
  // Pictures that stay together need all to name a pivot or none, so here every picture has one.
  for (const each of object['animation']?.frames ?? (object['texture'] ? [object] : [])) assert.ok(each.pivot?.length === 2 && each.pivot.every(Number.isFinite), `a picture without a pivot: ${each.pivot}`);
  for (const { frame } of object['glow'] ? object['animation']?.frames ?? [object] : []) assert.ok(object['glow'].radius <= Math.min(frame.width, frame.height), `a glow of ${object['glow'].radius} is wider than its picture: ${frame.width} by ${frame.height}`);
  if (object['anchor'] === 'ground') assert.ok(!object['hiddenLine'] && object['hides'] !== false, 'only what stands takes a line or hides nobody');
  assert.ok(object['hides'] === undefined || typeof object['hides'] === 'boolean', `hides must be true or false: ${object['hides']}`);
  assert.ok(!(object['hiddenLine'] && object['showThrough']), 'an object takes a line or shows through, not both');
  if (!object['texture']) assert.equal(object['pivot'], undefined, 'only a texture takes a pivot');
  if (object['faces'] || object['shapes']) for (const name of ['scale', 'rotation', 'glow', 'contact', 'showThrough', 'hiddenLine']) assert.ok(!object[name], `faces take no ${name}`);
}

function checkEffect({ height = 0, level = 0, surface = 0, startMillis = 0, position = [] }: Any): void {
  assert.ok(height >= 0 && height <= 4096, `an effect must be from 0 to 4096 high: ${height}`);
  for (const each of [level, surface, startMillis]) assert.ok(Number.isInteger(each), `an effect needs whole numbers: ${each}`);
  for (const each of position) assert.ok(Number.isFinite(each), `an effect needs a place: ${position}`);
}

function checkHeights({ elevation = 0, heights, values = heights?.values ?? [] }: Any): void {
  for (const height of [elevation, ...values]) assert.ok(height === null || Number.isInteger(height), `heights must be integers: ${height}`);
}

/** Keeps what a scene sent to Tilewright. */
export class FakeWorld {
  readonly objects = new Map<number, Any>();
  readonly set: Record<string, Map<unknown, any>> = {};
  put(object: Any) { check(object); this.objects.set(object['id'], object); return this; }
  update(id: number, changes: Any) {
    assert.ok(this.objects.has(id), 'an update of an object that is not there');
    const object = { ...this.objects.get(id)!, ...changes };
    check(object);
    this.objects.set(id, object);
    return this;
  }
  get(id: number) { return this.objects.get(id); }
  remove(id: number) { return this.objects.delete(id); }
  clear() { this.objects.clear(); return this; }
  /** Set to put views on whole pixels, as Tilewright does. Without it they stay where they are, which is easier to test. */
  whole = false;
  onWholePixels(camera: Any): Any {
    if (!this.whole) return camera;
    const { center: [u, v], zoom } = camera as { center: readonly [number, number]; zoom: number };
    const at = (pixels: number) => Math.round(pixels * zoom) / zoom;
    const [across, down] = [at((u - v) * 24) / 24, at((u + v) * 12) / 12];
    return { ...camera, center: [(across + down) / 2, (down - across) / 2] };
  }
  readonly effects = new Map<number, Any>();
  setEffect(id: number, effect: Any | null) {
    if (effect) checkEffect(effect);
    if (effect) this.effects.set(id, { ...effect });
    else this.effects.delete(id);
    return this;
  }
  moveEffect(id: number, move: Any) {
    checkEffect(move);
    const effect = this.effects.get(id);
    if (effect) this.effects.set(id, { ...effect, ...move });
    return this;
  }
  endEffect(id: number, clock: number) {
    const effect = this.effects.get(id);
    assert.ok(Number.isInteger(clock) && clock >= (effect?.['startMillis'] ?? 0), `an end must be a whole millisecond after the start: ${clock}`);
    if (effect) effect['end'] = Math.min(effect['end'] ?? Infinity, clock);
    return this;
  }
  setEffectStyle(style: Any) { (this.set['setEffectStyle'] ??= new Map()).set('', style); return this; }
  setSurface(level: number, surface: number, value: Any | null) {
    assert.ok(Number.isInteger(surface) && surface > 0, `a surface needs a number from 1 up: ${surface}`);
    if (value) checkHeights(value);
    const map = (this.set['setSurface'] ??= new Map());
    if (value) map.set(`${level} ${surface}`, value);
    else map.delete(`${level} ${surface}`);
    return this;
  }
  /** Fails where Tilewright would refuse to draw: an object on a surface that is not there, or ground where its surface has none. */
  submit() {
    for (const { id, level = 0, surface = 0, tile: [x, y], anchor } of this.objects.values()) {
      const field = surface > 0 ? this.set['setSurface']?.get(`${level} ${surface}`) : level === 0 ? this.set['setHeights']?.get('') : this.set['setLevel']?.get(level)?.heights;
      assert.ok(field || surface === 0, `object ${id} is on a surface that is not there: ${level} ${surface}`);
      if (anchor !== 'ground') continue;
      const [column, row] = [x - (field?.origin[0] ?? 0), y - (field?.origin[1] ?? 0)];
      const height = field && column >= 0 && row >= 0 && column < field.width && row < field.height ? field.values[row * field.width + column] : surface > 0 ? null : 0;
      assert.notEqual(height, null, `ground ${id} at ${x},${y} lies where surface ${surface} of level ${level} has none`);
    }
  }
}
for (const name of ['setLevel', 'setFog', 'setWalls', 'setAmbient', 'setLight']) {
  (FakeWorld.prototype as Any)[name] = function (this: FakeWorld, key: unknown, value: unknown) {
    if (name === 'setLevel' && value !== null) checkHeights(value as Any);
    const map = (this.set[name] ??= new Map());
    if (value === null) map.delete(key);
    else map.set(key, value);
    return this;
  };
}
for (const name of ['setHeights', 'setLighting', 'setBloom', 'setRoundFog', 'setGrade', 'setSlopeLight', 'setSky', 'setCutaway']) {
  (FakeWorld.prototype as Any)[name] = function (this: FakeWorld, value: unknown) {
    if (name === 'setHeights') checkHeights(value as Any);
    (this.set[name] ??= new Map()).set('', value);
    return this;
  };
}
