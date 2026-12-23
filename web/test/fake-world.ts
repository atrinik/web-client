import assert from 'node:assert/strict';

export type Any = Record<string, any>;

/** Keeps what a scene sent to Tilewright. */
export class FakeWorld {
  readonly objects = new Map<number, Any>();
  readonly set: Record<string, Map<unknown, any>> = {};
  put(object: Any) { this.objects.set(object['id'], object); return this; }
  update(id: number, changes: Any) {
    assert.ok(this.objects.has(id), 'an update of an object that is not there');
    this.objects.set(id, { ...this.objects.get(id)!, ...changes });
    return this;
  }
  get(id: number) { return this.objects.get(id); }
  remove(id: number) { return this.objects.delete(id); }
  clear() { this.objects.clear(); return this; }
}
for (const name of ['setLevel', 'setFog', 'setWalls', 'setAmbient', 'setLight']) {
  (FakeWorld.prototype as Any)[name] = function (this: FakeWorld, key: unknown, value: unknown) {
    const map = (this.set[name] ??= new Map());
    if (value === null) map.delete(key);
    else map.set(key, value);
    return this;
  };
}
for (const name of ['setHeights', 'setLighting', 'setBloom', 'setRoundFog', 'setGrade', 'setSlopeLight', 'setSky', 'setCutaway']) {
  (FakeWorld.prototype as Any)[name] = function (this: FakeWorld, value: unknown) {
    (this.set[name] ??= new Map()).set('', value);
    return this;
  };
}
