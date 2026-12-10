export type TankPose = {
  x: number;
  y: number;
  heading: number;
  aim: number;
  tread: number;
  muzzle: number;
};

function plate(ctx: CanvasRenderingContext2D, points: [number, number][], color: string) {
  ctx.beginPath();
  for (const [i, [x, y]] of points.entries()) {
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

export function drawTank(ctx: CanvasRenderingContext2D, tank: TankPose) {
  ctx.save();
  ctx.translate(tank.x, tank.y);

  ctx.save();
  ctx.rotate(tank.heading);
  const shadow = ctx.createRadialGradient(2, 4, 6, 2, 4, 37);
  shadow.addColorStop(0, '#000b');
  shadow.addColorStop(1, '#0000');
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.ellipse(2, 4, 37, 27, 0, 0, Math.PI * 2);
  ctx.fill();

  for (const side of [-19, 9]) {
    ctx.beginPath();
    ctx.roundRect(-26, side, 52, 10, 4);
    ctx.fillStyle = '#14181d';
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#62655e';
    for (let x = -30 + tank.tread % 5; x < 30; x += 5) ctx.fillRect(x, side + 1, 2, 8);
    ctx.restore();
  }
  plate(ctx, [[-26,-11],[-20,-15],[18,-15],[27,-9],[27,9],[18,15],[-20,15],[-26,11]], '#545c46');
  plate(ctx, [[-24,-10],[-18,-13],[18,-13],[25,-7],[25,7],[18,12],[-18,12],[-24,9]], '#a2ad80');
  plate(ctx, [[-24,9],[-18,12],[18,12],[25,7],[25,9],[18,15],[-20,15],[-26,11]], '#465039');
  ctx.fillStyle = '#e5e9c0';
  ctx.fillRect(-18, -12, 31, 1);
  ctx.fillStyle = '#394035';
  for (let x = -22; x < -10; x += 3) ctx.fillRect(x, -6, 1.5, 12);
  ctx.fillStyle = '#ffdb91';
  ctx.fillRect(22, -9, 3, 3);
  ctx.fillRect(22, 6, 3, 3);
  ctx.fillStyle = '#ee7963';
  ctx.fillRect(-25, -9, 2.5, 3);
  ctx.fillRect(-25, 6, 2.5, 3);
  ctx.restore();

  ctx.rotate(tank.aim);
  const recoil = tank.muzzle * 4;
  ctx.fillStyle = '#333a31';
  ctx.fillRect(6 - recoil, -4, 34, 8);
  ctx.fillStyle = '#a4ae89';
  ctx.fillRect(8 - recoil, -3, 30, 2.4);
  ctx.fillStyle = '#3a463a';
  ctx.fillRect(34 - recoil, -5, 7, 10);
  plate(ctx, [[-16,-7],[-10,-12],[4,-12],[12,-7],[12,7],[4,12],[-10,12],[-16,7]], '#505c42');
  plate(ctx, [[-14,-7],[-9,-10],[3,-10],[10,-6],[10,5],[3,9],[-9,9],[-14,5]], '#b6be92');
  ctx.beginPath();
  ctx.arc(-4, 0, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#707b61';
  ctx.fill();
  ctx.strokeStyle = '#d5ddae';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#f5cb70';
  ctx.fillRect(1, -8, 3, 2);

  if (tank.muzzle > 0) {
    ctx.globalAlpha = tank.muzzle;
    const glow = ctx.createRadialGradient(43, 0, 0, 43, 0, 21);
    glow.addColorStop(0, '#fff3b7');
    glow.addColorStop(.45, '#ffc65ea0');
    glow.addColorStop(1, '#ffb34400');
    ctx.fillStyle = glow;
    ctx.fillRect(23, -21, 42, 42);
    plate(ctx, [[38,-3],[45,-6],[48,-1],[57,0],[47,2],[44,6],[39,3]], '#ffeea4');
  }
  ctx.restore();
}
