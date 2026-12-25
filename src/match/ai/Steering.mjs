export function seek(unit, target, maxSpeed) {
  const dx = target.x - unit.x;
  const dy = target.y - unit.y;
  const length = Math.hypot(dx, dy) || 1;
  return { vx: (dx / length) * maxSpeed, vy: (dy / length) * maxSpeed };
}

export function arrive(unit, target, maxSpeed, slowingRadius = 90) {
  const dx = target.x - unit.x;
  const dy = target.y - unit.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 2) return { vx: 0, vy: 0 };
  const speed = Math.min(maxSpeed, (distance / slowingRadius) * maxSpeed);
  return { vx: (dx / distance) * speed, vy: (dy / distance) * speed };
}

export function separate(unit, neighbors, radius, strength) {
  let vx = 0;
  let vy = 0;
  for (const neighbor of neighbors) {
    if (neighbor === unit || neighbor.isKeeper) continue;
    const dx = unit.x - neighbor.x;
    const dy = unit.y - neighbor.y;
    const distance = Math.hypot(dx, dy);
    if (distance <= 0 || distance >= radius) continue;
    const pressure = 1 - distance / radius;
    vx += (dx / distance) * pressure * strength;
    vy += (dy / distance) * pressure * strength;
  }
  return { vx, vy };
}

export function limitVelocity(velocity, maxSpeed) {
  const speed = Math.hypot(velocity.vx, velocity.vy);
  if (speed <= maxSpeed || speed === 0) return velocity;
  return {
    vx: (velocity.vx / speed) * maxSpeed,
    vy: (velocity.vy / speed) * maxSpeed,
  };
}
