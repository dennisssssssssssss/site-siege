export type Point = { x: number; y: number };
export type Driver = { gas: boolean; brake: boolean; steering: number; handbrake: boolean };
export type Car = Point & { angle: number; vx: number; vy: number; steer: number; yaw: number; slip: number };

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const blend = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

export function newCar(x: number, y: number): Car {
  return { x, y, angle: -Math.PI / 2, vx: 0, vy: 0, steer: 0, yaw: 0, slip: 0 };
}

export function drive(car: Car, input: Driver, dt: number, width: number, height: number) {
  const forward = car.vx * Math.cos(car.angle) + car.vy * Math.sin(car.angle);
  const sideways = -car.vx * Math.sin(car.angle) + car.vy * Math.cos(car.angle);
  car.steer += (input.steering - car.steer) * blend(9, dt);
  const turnRate = input.handbrake ? 1.52 : 2 * (1 - 0.3 * clamp(Math.abs(forward) / 280, 0, 1));
  const yaw = car.steer * turnRate * clamp(forward / 105, -0.65, 1) + clamp(-sideways * .002, -.14, .14);
  car.yaw += (yaw - car.yaw) * blend(7, dt);
  car.angle += car.yaw * dt;

  const c = Math.cos(car.angle), s = Math.sin(car.angle);
  let speed = car.vx * c + car.vy * s;
  let slide = -car.vx * s + car.vy * c;
  const desired = input.brake ? (speed > 8 ? 0 : -95) : input.gas ? (input.handbrake ? 181 : 285) : 0;
  const acceleration = input.brake ? 5.2 : input.gas ? 2.85 : input.handbrake ? 2.8 : 1.28;
  speed += (desired - speed) * blend(acceleration, dt);
  slide *= Math.exp(-(input.handbrake ? 4.5 : 12) * dt);
  car.slip = Math.atan2(slide, Math.max(10, Math.abs(speed)));
  car.vx = speed * c - slide * s;
  car.vy = speed * s + slide * c;

  const x = car.x + car.vx * dt, y = car.y + car.vy * dt;
  car.x = clamp(x, 22, Math.max(22, width - 22));
  car.y = clamp(y, 22, Math.max(22, height - 22));
  if (car.x !== x) car.vx *= -.17;
  if (car.y !== y) car.vy *= -.17;
}

export type TrailPoint = Point & { length: number; angle: number };

export function containsPoint(polygon: Point[], point: Point) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

function area(points: Point[]) {
  let sum = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    sum += points[j].x * points[i].y - points[i].x * points[j].y;
  }
  return Math.abs(sum) / 2;
}

function cross(a: Point, b: Point, c: Point, d: Point): Point | null {
  const rx = b.x - a.x, ry = b.y - a.y;
  const sx = d.x - c.x, sy = d.y - c.y;
  const determinant = rx * sy - ry * sx;
  if (Math.abs(determinant) < .001) return null;
  const dx = c.x - a.x, dy = c.y - a.y;
  const t = (dx * sy - dy * sx) / determinant;
  const u = (dx * ry - dy * rx) / determinant;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { x: a.x + rx * t, y: a.y + ry * t } : null;
}

export function closedLoop(trail: TrailPoint[], next: TrailPoint): Point[] | null {
  const previous = trail.at(-1)!;
  for (let i = 0; i < trail.length - 1; i++) {
    const point = trail[i];
    if (next.length - point.length < 230) break;
    const intersection = cross(previous, next, point, trail[i + 1]);
    const near = distance(point, next) < 27 && distance(point, next) <= distance(point, previous)
      && Math.abs(next.angle - point.angle) > 4.75;
    if (!intersection && !near) continue;
    const polygon = intersection ? [intersection, ...trail.slice(i + 1)] : [...trail.slice(i), next];
    if (area(polygon) > 2700) return polygon;
  }
  return null;
}
