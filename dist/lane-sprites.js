const tau = Math.PI * 2;

export function texture(width, height, draw, resolution = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = width * resolution;
  canvas.height = height * resolution;
  const ctx = canvas.getContext("2d");
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(resolution, resolution);
  draw(ctx);
  const sprite = { canvas, width, height };
  if (resolution >= 2) {
    const small = document.createElement("canvas");
    small.width = Math.ceil(canvas.width / 3);
    small.height = Math.ceil(canvas.height / 3);
    small.getContext("2d").drawImage(canvas, 0, 0, small.width, small.height);
    sprite.small = small;
  }
  return sprite;
}

function ellipse(ctx, x, y, rx, ry, fill, stroke, width = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, tau);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function glow(ctx, color, radius, inner) {
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(.29, color + "b4");
  gradient.addColorStop(.51, color + "3b");
  gradient.addColorStop(1, color + "00");
  ctx.fillStyle = gradient;
  ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
}

function drawNote(ctx, color) {
  ctx.save();
  ctx.scale(1, .61);
  glow(ctx, color, 52, color + "a8");
  ctx.restore();

  // A record, its pressed label and the spindle. Keep the old contact radii.
  ellipse(ctx, 0, 3.5, 33, 18, "#173356", color, 1.8);
  ellipse(ctx, 0, -1, 32, 17.5, color, "#f0fffb", 2);
  ellipse(ctx, 0, -1, 24, 12, null, "#177c89", 1.4);
  ellipse(ctx, 0, -1, 16, 8, "#172143");
  ellipse(ctx, 0, -1, 5, 2.8, "#fdfff0");
}

function drawTarget(ctx, color, lit) {
  ellipse(ctx, 0, 2, 33, 17, lit ? color + "ae" : "#171d42");
  ellipse(ctx, 0, 0, 33, 17, null, lit ? "#f2ffff" : "#c6c5ff", lit ? 2.8 : 2);
  ellipse(ctx, 0, 0, 26, 12.8, null, lit ? color : "#857bc9", 1.35);
  ellipse(ctx, 0, 0, 4, 2.2, lit ? "#fff" : "#938dd3");
}

function drawSlideCap(ctx, color, tail) {
  ellipse(ctx, 0, 2, 32, 16, "#2c2349", color, 2);
  ellipse(ctx, 0, -1, 31, 15, color, "#fff7df", 2);
  ellipse(ctx, 0, -1, tail ? 8 : 16, 5, tail ? color : "#fff7df", "#352453", 2.5);
}

function drawSpark(ctx, color) {
  ctx.save();
  ctx.scale(1, .72);
  const burst = ctx.createRadialGradient(0, 0, 0, 0, 0, 77);
  burst.addColorStop(0, "#ffffff");
  burst.addColorStop(.22, "#f3ffff");
  burst.addColorStop(.38, color);
  burst.addColorStop(.58, color + "a4");
  burst.addColorStop(1, color + "00");
  ctx.fillStyle = burst;
  ctx.fillRect(-77, -77, 154, 154);
  ctx.restore();
  ctx.fillStyle = "#ffffffed";
  ctx.beginPath();
  ctx.moveTo(0, -38);
  ctx.quadraticCurveTo(4, -4, 44, 0);
  ctx.quadraticCurveTo(4, 4, 0, 31);
  ctx.quadraticCurveTo(-4, 4, -44, 0);
  ctx.quadraticCurveTo(-4, -4, 0, -38);
  ctx.fill();
}

function drawCelebrationSparks(ctx, color) {
  for (let i = 0; i < 16; i++) {
    const angle = Math.PI * (1.06 + i / 17);
    const radius = 29 + (i * 19 % 35);
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius * .62 + 13;
    const size = 1.2 + (i % 4) * .55;
    ctx.fillStyle = i % 3 ? color : "#f7ffff";
    ctx.beginPath();
    ctx.moveTo(x, y - size * 1.9);
    ctx.lineTo(x + size, y);
    ctx.lineTo(x, y + size * 1.9);
    ctx.lineTo(x - size, y);
    ctx.closePath();
    ctx.fill();
  }
}

export function buildLaneSprites(colors) {
  const note = texture(108, 66, ctx => drawNote(ctx, "#64edda"), 2);
  const flash = texture(156, 118, ctx => drawSpark(ctx, "#60dfd8"));
  return colors.map((color, lane) => {
    const slideColor = lane % 2 ? "#ff83b2" : "#ffbf5a";
    return {
      note, slideColor, flash,
      slide: texture(72, 44, ctx => drawSlideCap(ctx, slideColor, false), 2.5),
      tail: texture(72, 44, ctx => drawSlideCap(ctx, slideColor, true), 2.5),
      target: texture(78, 54, ctx => drawTarget(ctx, color, false), 2.5),
      targetLit: texture(78, 54, ctx => drawTarget(ctx, color, true), 2.5),
      aura: texture(148, 98, ctx => {
        ctx.scale(1, .65);
        glow(ctx, color, 74, color);
      }),
      ring: texture(70, 44, ctx => ellipse(ctx, 0, 0, 32, 19, null, color, 1.75)),
      celebration: texture(140, 70, ctx => drawCelebrationSparks(ctx, color))
    };
  });
}

export function drawLaneSprite(ctx, sprite, x, y, radius, verticalScale = 1) {
  const scale = radius / 32;
  const width = sprite.width * scale;
  const height = sprite.height * scale * verticalScale;
  const image = sprite.small && width * 1.65 <= sprite.small.width ? sprite.small : sprite.canvas;
  ctx.drawImage(image, x - width / 2, y - height / 2, width, height);
}
