export class CollisionEvents {
  constructor() {
    this.colliderMeta = new Map();
    this.events = [];
  }

  register(collider, meta) {
    if (!collider) return collider;
    this.colliderMeta.set(collider.handle, meta);
    return collider;
  }

  metaFor(handle) {
    return this.colliderMeta.get(handle) || { type: "unknown", handle };
  }

  collect(eventQueue) {
    this.events.length = 0;
    if (!eventQueue?.drainCollisionEvents) return this.events;
    eventQueue.drainCollisionEvents((handleA, handleB, started) => {
      const a = this.metaFor(handleA);
      const b = this.metaFor(handleB);
      this.events.push({
        type: started ? "collision-start" : "collision-end",
        started,
        ended: !started,
        a,
        b,
      });
    });
    return this.events;
  }

  hasPair(events, typeA, typeB) {
    return events.some(
      (event) =>
        event.started &&
        ((event.a.type === typeA && event.b.type === typeB) || (event.a.type === typeB && event.b.type === typeA)),
    );
  }
}
