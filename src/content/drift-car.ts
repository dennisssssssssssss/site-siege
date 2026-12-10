import { clamp, type Car } from './drift-physics';

type Vertex = [forward: number, left: number, height: number];
type Face = { vertices: Vertex[]; color: string };

function hull(rings: Vertex[][], colors: string[]): Face[] {
  const faces: Face[] = [];
  for (let i = 1; i < rings.length; i++) {
    for (let j = 0; j < rings[i].length; j++) {
      const k = (j + 1) % rings[i].length;
      faces.push({ vertices: [rings[i - 1][j], rings[i - 1][k], rings[i][k], rings[i][j]], color: colors[j] });
    }
  }
  faces.push({ vertices: [...rings[0]].reverse(), color: colors[1] });
  faces.push({ vertices: rings.at(-1)!, color: colors[3] });
  return faces;
}

const ring = (x: number, width: number, floor: number, top: number): Vertex[] =>
  [[x,-width,floor],[x,-width,top],[x,width,top],[x,width,floor]];

const body = [
  ...hull([ring(-34,13,6,12),ring(-29,17,5,16),ring(-11,18,5,16),ring(17,17,5,14),ring(30,15,5,12),ring(34,12,6,9)],
    ['#74943c','#cdec78','#799940','#30391d']),
  ...hull([ring(-24,12,16,16),ring(-11,12,16,25),ring(6,11,15,25),ring(17,12,14,14)],
    ['#43565d','#43565d','#27383e','#142125']),
  { vertices: [[-11,-11,25.3],[6,-10,25.3],[6,10,25.3],[-11,11,25.3]], color: '#b5db65' },
  { vertices: [[-10,-9,25.5],[5,-8,25.5],[5,-2,25.5],[-10,-2,25.5]], color: '#e5f6b6' },
  { vertices: [[17,-12,14.4],[29,-10,12.4],[29,10,12.4],[17,12,14.4]], color: '#d9f38e' },
  { vertices: [[17,-2,14.6],[30,-2,12.3],[30,2,12.3],[17,2,14.6]], color: '#344725' },
  { vertices: [[-34,-12,10],[-33,-7,10],[-33,-7,12.4],[-34,-12,12.4]], color: '#ff5961' },
  { vertices: [[-34,7,10],[-33,12,10],[-33,12,12.4],[-34,7,12.4]], color: '#ff5961' },
  { vertices: [[31,-12,10.6],[34,-10,9.7],[34,-5,9.7],[31,-5,10.6]], color: '#fffce1' },
  { vertices: [[31,5,10.6],[34,5,9.7],[34,10,9.7],[31,12,10.6]], color: '#fffce1' },
  { vertices: [[-31,-17,18],[-26,-17,18],[-26,17,18],[-31,17,18]], color: '#344725' },
] satisfies Face[];

function wheel(x: number, y: number, steer: number): Face[] {
  const c = Math.cos(steer), s = Math.sin(steer);
  const tire = Array.from({ length: 10 }, (_, i) => i * Math.PI / 5);
  const rim = (angle: number, radius: number, edge: number): Vertex => {
    const forward = Math.cos(angle) * radius;
    return [x + forward*c - edge*s,y + forward*s + edge*c,7.5 + Math.sin(angle)*radius];
  };
  const side = Math.sign(y);
  const outer = tire.map((angle) => rim(angle,7.3,side*3.1));
  const inner = tire.map((angle) => rim(angle,7.3,-side*3.1));
  return [
    ...outer.map((edge,i) => {
      const next = (i + 1) % outer.length;
      return { vertices: [edge,outer[next],inner[next],inner[i]], color: i < 5 ? '#353b43' : '#171a20' };
    }),
    { vertices: outer, color: '#111519' },
    { vertices: tire.map((angle) => rim(angle,4.7,side*3.3)), color: '#a1acb2' },
    { vertices: tire.map((angle) => rim(angle,2.1,side*3.5)), color: '#49545e' },
  ];
}

export function drawCar(ctx: CanvasRenderingContext2D, car: Car) {
  const c = Math.cos(car.angle), s = Math.sin(car.angle);
  const lean = car.slip * 2.8;
  const steer = clamp(car.steer * .43 + car.slip * .82, -.55, .55);
  const faces = [...body, ...wheel(-23,-16,0), ...wheel(-23,16,0), ...wheel(23,-15,steer), ...wheel(23,15,steer)];
  const transformed = faces.map(({ vertices, color }) => {
    let depth = 0;
    const points = vertices.map(([x,y,z]) => {
      const raised = z + lean*y/14;
      const down = x*s + y*c;
      depth += down*.52 + raised;
      return { x: car.x + x*c - y*s + raised*.16, y: car.y + down*.86 - raised*.68 };
    });
    return { points, color, depth: depth/vertices.length };
  });
  transformed.sort((a,b) => a.depth - b.depth);

  ctx.save();
  ctx.translate(car.x+5, car.y+6);
  ctx.rotate(car.angle);
  const shadow = ctx.createRadialGradient(0,0,4,0,0,46);
  shadow.addColorStop(0,'#000c');
  shadow.addColorStop(1,'#0000');
  ctx.scale(1,.58);
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.arc(0,0,46,0,Math.PI*2);
  ctx.fill();
  ctx.restore();

  for (const { points, color } of transformed) {
    ctx.beginPath();
    ctx.moveTo(points[0].x,points[0].y);
    for (const point of points.slice(1)) ctx.lineTo(point.x,point.y);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = .55;
    ctx.stroke();
  }
}
