/** Ground-level survey stakes keep vacant sites legible without covering the landscape. */
export function drawUnbuiltSlotFoundation(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
  label: string, selected = false, constructing = false,
): void {
  // The wall and the hall share the central axis. Mark the wall at its eastern end.
  const cx = x + w * (w > 400 ? 0.88 : 0.5);
  const cy = y + h * (w > 400 ? 0.52 : 0.64);
  const halfW = Math.min(56, w * 0.28);
  const halfH = halfW * 0.36;
  ctx.save();
  ctx.translate(cx, cy);

  // The plot remains transparent. Only the short survey lines and corner stakes sit on the soil.
  const corners = [[-halfW, 0], [0, -halfH], [halfW, 0], [0, halfH]];
  ctx.lineWidth = selected ? 2 : 1.4;
  ctx.strokeStyle = selected ? "#ac6933" : "rgba(86,75,50,.48)";
  for (let i = 0; i < corners.length; i++) {
    const [px, py] = corners[i];
    const [nx, ny] = corners[(i + 1) % corners.length];
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px + (nx - px) * 0.35, py + (ny - py) * 0.35);
    ctx.stroke();
    // Rough-cut wooden pegs, with a lit cap and a contact shadow.
    ctx.fillStyle = "rgba(47,50,33,.29)";
    ctx.fillRect(px - 1, py, 6, 2);
    ctx.fillStyle = selected ? "#794032" : "#685640";
    ctx.fillRect(px - 1, py - 5, 3, 6);
    ctx.fillStyle = "#d4b783";
    ctx.fillRect(px - 1, py - 6, 3, 2);
  }
  const text = constructing ? label + " · 营建中" : selected ? label + "用地" : label;
  ctx.font = "600 16px 'Songti SC','STSong','SimSun',serif";
  const signW = ctx.measureText(text).width + 33;
  const left = -signW / 2, top = -22;
  // A small timber sign has two feet in the earth; it reads as part of the scene.
  ctx.fillStyle = "#64543e";
  ctx.fillRect(left + 7, top + 15, 3, 15);
  ctx.fillRect(-left - 10, top + 15, 3, 15);
  ctx.fillStyle = "rgba(46,49,35,.29)";
  ctx.fillRect(left + 2, top + 3, signW, 22);
  ctx.fillStyle = selected ? "#253f3a" : "#d1bd94";
  ctx.fillRect(left, top, signW, 22);
  ctx.fillStyle = selected ? "#c5a16b" : "#a38b68";
  ctx.fillRect(left, top, signW, 2);
  ctx.fillStyle = selected ? "#eed194" : "#6b5032";
  ctx.fillRect(left + 7, top + 6, 2, 10);
  if (!constructing) ctx.fillRect(left + 3, top + 10, 10, 2);
  ctx.fillStyle = selected ? "#fff1d0" : "#3d3d2c";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 6, top + 12);
  ctx.restore();
}

/** Built sites have a lacquered nameplate, distinct from the survey signs. */
export function drawBuiltSlotPlaque(
  ctx: CanvasRenderingContext2D, centerX: number, bottomY: number,
  name: string, level: number, selected = false, upgrading = false,
): void {
  ctx.save();
  ctx.font = "bold 19px 'Songti SC','STSong','SimSun',serif";
  const nameW = ctx.measureText(name).width;
  const levelText = level + "级" + (upgrading ? " · 升级中" : "");
  ctx.font = "600 14px 'Microsoft YaHei',sans-serif";
  const levelW = ctx.measureText(levelText).width;
  const width = nameW + levelW + 41;
  const left = Math.round(centerX - width / 2), top = Math.round(bottomY - 5);
  ctx.fillStyle = "rgba(25,31,25,.34)";
  ctx.fillRect(left + 2, top + 3, width, 31);
  ctx.fillStyle = selected ? "#254a41" : "#253c36";
  ctx.fillRect(left, top, width, 31);
  ctx.fillStyle = "#c4a16b";
  ctx.fillRect(left, top, width, 2);
  ctx.fillStyle = "#a6513d";
  ctx.fillRect(left + 4, top + 5, 4, 21);
  ctx.fillStyle = "#f9ecd2";
  ctx.font = "bold 19px 'Songti SC','STSong','SimSun',serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(name, left + 15, top + 17);
  ctx.fillStyle = "#dbc292";
  ctx.font = "600 14px 'Microsoft YaHei',sans-serif";
  ctx.fillText(levelText, left + 25 + nameW, top + 17);
  ctx.restore();
}
