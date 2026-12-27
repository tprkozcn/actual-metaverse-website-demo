// Renders the approved 1080x1712 (ISO/IEC 7810 ID-1) monochrome ID Card PNG locally on Canvas.
// Zero network requests: the secret key never leaves the browser.

const SCALE = 2;
const W = 540 * SCALE;
const H = 856 * SCALE;
const INSET = 14 * SCALE;
const CARD_W = 512 * SCALE;
const CARD_H = 828 * SCALE;
const CARD_R = 28 * SCALE;

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function formatDateDDMMYYYY(date = new Date()) {
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const yyyy = String(date.getFullYear());
  return `${dd}/${mm}/${yyyy}`;
}

function drawSpacedCenteredText(ctx, text, cx, y, letterSpacingPx) {
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalW =
    widths.reduce((sum, w) => sum + w, 0) +
    Math.max(0, chars.length - 1) * letterSpacingPx;
  let x = cx - totalW / 2;
  ctx.textAlign = "left";
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], x, y);
    x += widths[i] + letterSpacingPx;
  }
}

function drawKeyBlocks(ctx, formattedCode, cx, cy) {
  const blocks = formattedCode
    .split("·")
    .map((b) => b.trim())
    .filter(Boolean);
  const sep = "·";
  const sepMargin = 8 * SCALE;
  const letterSpacing = 0.04 * 26 * SCALE;

  const measureBlock = (str) => {
    const chars = Array.from(str);
    const sum = chars.reduce((acc, ch) => acc + ctx.measureText(ch).width, 0);
    return sum + Math.max(0, chars.length - 1) * letterSpacing;
  };

  const sepW = ctx.measureText(sep).width;
  const blockWidths = blocks.map(measureBlock);
  const totalW =
    blockWidths.reduce((a, b) => a + b, 0) +
    Math.max(0, blocks.length - 1) * (sepMargin * 2 + sepW);

  let x = cx - totalW / 2;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";

  for (let i = 0; i < blocks.length; i++) {
    ctx.fillStyle = "#f5f5f5";
    const chars = Array.from(blocks[i]);
    for (let j = 0; j < chars.length; j++) {
      ctx.fillText(chars[j], x, cy);
      x += ctx.measureText(chars[j]).width + (j < chars.length - 1 ? letterSpacing : 0);
    }
    if (i < blocks.length - 1) {
      x += sepMargin;
      ctx.fillStyle = "#8c8c8c";
      ctx.fillText(sep, x, cy);
      x += sepW + sepMargin;
    }
  }
}

export async function generateIdCardPngBlob({ playerId, secretCode, createdDate = new Date() }) {
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable.");

  const sansFont = '"Sora", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const monoFont = '"SF Mono", "JetBrains Mono", ui-monospace, Menlo, monospace';
  const cx = W / 2;

  // Pure black outer background
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, W, H);

  // Card body (#111111) with outer hairline border
  const borderWidth = 2 * SCALE;
  roundRectPath(
    ctx,
    INSET + borderWidth / 2,
    INSET + borderWidth / 2,
    CARD_W - borderWidth,
    CARD_H - borderWidth,
    CARD_R
  );
  ctx.fillStyle = "#111111";
  ctx.fill();
  ctx.lineWidth = borderWidth;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.34)";
  ctx.stroke();

  // Brand heading
  ctx.textBaseline = "top";
  ctx.fillStyle = "#f5f5f5";
  ctx.font = `500 ${44 * SCALE}px ${sansFont}`;
  drawSpacedCenteredText(ctx, "actual-metaverse", cx, INSET + 224 * SCALE, -0.01 * 44 * SCALE);

  // Subtitle
  ctx.fillStyle = "#8c8c8c";
  ctx.font = `400 ${19 * SCALE}px ${monoFont}`;
  drawSpacedCenteredText(ctx, "ID CARD", cx, INSET + 278 * SCALE, 0.06 * 19 * SCALE);

  // Player ID label & value
  ctx.fillStyle = "#8c8c8c";
  ctx.font = `400 ${19 * SCALE}px ${monoFont}`;
  drawSpacedCenteredText(ctx, "Player ID:", cx, INSET + 392 * SCALE, 0.02 * 19 * SCALE);

  ctx.fillStyle = "#d4d4d4";
  ctx.font = `400 ${23 * SCALE}px ${monoFont}`;
  drawSpacedCenteredText(ctx, playerId, cx, INSET + 422 * SCALE, 0.04 * 23 * SCALE);

  // Identity Key label
  ctx.fillStyle = "#8c8c8c";
  ctx.font = `400 ${19 * SCALE}px ${monoFont}`;
  drawSpacedCenteredText(ctx, "Identity Key:", cx, INSET + 492 * SCALE, 0.02 * 19 * SCALE);

  // Secret Key box
  const boxX = INSET + 32 * SCALE;
  const boxW = CARD_W - 64 * SCALE;
  const boxH = 66 * SCALE;
  const boxY = INSET + 524 * SCALE;
  const boxLine = 1.5 * SCALE;

  roundRectPath(ctx, boxX, boxY, boxW, boxH, 12 * SCALE);
  ctx.fillStyle = "#070707";
  ctx.fill();
  ctx.lineWidth = boxLine;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.34)";
  ctx.stroke();

  // Tight 4-character blocks centered inside box
  ctx.font = `500 ${26 * SCALE}px ${monoFont}`;
  drawKeyBlocks(ctx, secretCode, cx, boxY + boxH / 2 + 1 * SCALE);

  // Security note hugging the box
  ctx.textBaseline = "top";
  ctx.fillStyle = "#8c8c8c";
  ctx.font = `300 ${16 * SCALE}px ${sansFont}`;
  drawSpacedCenteredText(ctx, "Never stored on the server. Do not share.", cx, boxY + boxH + 12 * SCALE, 0);

  // Bottom date (DD/MM/YYYY)
  ctx.textBaseline = "bottom";
  ctx.fillStyle = "#8c8c8c";
  ctx.font = `400 ${18 * SCALE}px ${monoFont}`;
  drawSpacedCenteredText(ctx, formatDateDDMMYYYY(createdDate), cx, INSET + CARD_H - 28 * SCALE, 0.04 * 18 * SCALE);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Failed to export ID card PNG."));
      },
      "image/png",
      1
    );
  });
}

export async function downloadIdCardPng(params) {
  const blob = await generateIdCardPngBlob(params);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `actual-metaverse-id-${params.playerId}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
