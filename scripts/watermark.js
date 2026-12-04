"use strict";
/* watermark.js — hard black shadow in source-over, then white text in screen blend. */

function drawOverlays(context) {
  const style = getComputedStyle(els.watermarkStyleSource, "::before");
  const root  = getComputedStyle(document.documentElement);
  const v     = name => root.getPropertyValue(name).trim();

  const rawText = style.content.replace(/^['"]|['"]$/g, "");
  const text = style.textTransform === "uppercase" ? rawText.toUpperCase()
             : style.textTransform === "lowercase" ? rawText.toLowerCase()
             : rawText;
  if (!text) return;

  const opacity  = parseFloat(style.opacity) || 0.82;
  const dx       = parseFloat(v("--watermark-shadow-sharp-x")) || 4;
  const dy       = parseFloat(v("--watermark-shadow-sharp-y")) || 5;
  const maxWidth = context.canvas.width * 0.45;
  const cx       = context.canvas.width  / 2;
  const cy       = context.canvas.height / 2;

  context.save();
  context.font          = style.font;
  context.textAlign     = "center";
  context.textBaseline  = "middle";
  context.shadowBlur    = 0;
  context.shadowColor   = "transparent";
  context.shadowOffsetX = 0;
  context.shadowOffsetY = 0;
  if ("letterSpacing" in context) context.letterSpacing = style.letterSpacing;

  // Pass 1 — hard black shadow, source-over so black stays black and visible.
  context.globalCompositeOperation = "source-over";
  context.globalAlpha = 0.35;
  context.fillStyle   = "#000000";
  context.shadowColor   = "transparent"; // no canvas shadow here, we position it manually
  context.fillText(text, cx + dx, cy + dy, maxWidth);

  // Pass 2 — white text, screen blend picks up the video colour underneath.
  context.globalCompositeOperation = "screen";
  context.globalAlpha = 0.25;
  context.fillStyle   = "#ffffff";
  context.fillText(text, cx, cy, maxWidth);

  context.restore();
}