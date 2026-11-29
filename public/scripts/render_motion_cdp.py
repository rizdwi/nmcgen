#!/usr/bin/env python3
"""nmcGen Deterministic Chrome CDP + Canvas2D + FFmpeg MP4 Motion Renderer.

Renders storyboard.json (exported by nmcGen) directly into a crisp H.264/AAC MP4
using hardware-accelerated Chrome/Edge Headless (ANGLE D3D11), procedural NumPy
studio audio (or external music file), and FFmpeg with zero dropped frames.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import http.server
import json
import mimetypes
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import wave
from pathlib import Path

import numpy as np
import websockets

CHROME_CANDIDATES = [
    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
    Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
    Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
    Path("/usr/bin/google-chrome"),
    Path("/usr/bin/chromium"),
    Path("/usr/bin/chromium-browser"),
]

EMBEDDED_RENDERER_HTML = r"""<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>nmcGen 2.5D Living Cinema Renderer</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { overflow: hidden; background: #06080b; font-family: "Segoe UI", system-ui, sans-serif; }
    #frame { display: block; }
  </style>
</head>
<body>
  <canvas id="frame"></canvas>
  <script>
  const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (e0, e1, x) => {
    if (e1 <= e0) return x >= e1 ? 1 : 0;
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const easeInOutCubic = (t) => {
    const u = clamp(t, 0, 1);
    return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
  };
  const wrap01 = (v) => {
    const r = v % 1;
    return r < 0 ? r + 1 : r;
  };
  function seededRandom(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  const RAIN_PARTICLES = (() => {
    const rng = seededRandom(202611);
    return Array.from({ length: 112 }, () => {
      const depth = 0.55 + rng() * 0.95;
      return { x0: rng(), y0: rng(), vx: -0.055 * depth, vy: 0.96 * depth, size: 16 + rng() * 26 * depth, alpha: 0.16 + rng() * 0.28, phase: rng() * Math.PI * 2 };
    });
  })();
  const GOLDEN_PARTICLES = (() => {
    const rng = seededRandom(88421);
    return Array.from({ length: 48 }, () => ({ x0: rng(), y0: rng(), vx: (rng() - 0.5) * 0.025, vy: -(0.022 + rng() * 0.045), size: 2.2 + rng() * 6.5, alpha: 0.22 + rng() * 0.45, phase: rng() * Math.PI * 2 }));
  })();
  const SNOW_PARTICLES = (() => {
    const rng = seededRandom(55109);
    return Array.from({ length: 72 }, () => ({ x0: rng(), y0: rng(), vx: (rng() - 0.5) * 0.035, vy: 0.08 + rng() * 0.14, size: 1.5 + rng() * 3.8, alpha: 0.35 + rng() * 0.5, phase: rng() * Math.PI * 2 }));
  })();

  function drawAtmosphere(ctx, w, h, elapsedSec, preset) {
    if (!preset || preset === "none") return;
    ctx.save();
    if (preset === "rain") {
      ctx.lineCap = "round";
      for (const p of RAIN_PARTICLES) {
        const x = wrap01(p.x0 + p.vx * elapsedSec) * w;
        const y = wrap01(p.y0 + p.vy * elapsedSec) * h;
        const len = (p.size / 540) * h;
        ctx.strokeStyle = `rgba(196, 222, 245, ${p.alpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(1, h / 580);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - len * 0.15, y + len);
        ctx.stroke();
      }
      const topGrad = ctx.createLinearGradient(0, 0, 0, h * 0.26);
      topGrad.addColorStop(0, "rgba(10, 20, 32, 0.24)");
      topGrad.addColorStop(1, "rgba(10, 20, 32, 0)");
      ctx.fillStyle = topGrad;
      ctx.fillRect(0, 0, w, h * 0.26);
    } else if (preset === "golden") {
      for (const p of GOLDEN_PARTICLES) {
        const x = wrap01(p.x0 + p.vx * elapsedSec + Math.sin(elapsedSec * 0.8 + p.phase) * 0.012) * w;
        const y = wrap01(p.y0 + p.vy * elapsedSec) * h;
        const pulse = 0.6 + 0.4 * Math.sin(elapsedSec * 1.9 + p.phase);
        const r = (p.size / 540) * h;
        const grad = ctx.createRadialGradient(x, y, 0, x, y, r * 2.2);
        grad.addColorStop(0, `rgba(255, 226, 152, ${(p.alpha * pulse).toFixed(3)})`);
        grad.addColorStop(1, "rgba(255, 198, 96, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, r * 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (preset === "mist") {
      for (let layer = 0; layer < 4; layer++) {
        const drift = wrap01(elapsedSec * (0.018 + layer * 0.007) + layer * 0.27);
        const cx = (drift * 1.4 - 0.2) * w;
        const cy = h * (0.68 + (layer % 2) * 0.16);
        const rx = w * (0.48 + layer * 0.08);
        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rx);
        grad.addColorStop(0, "rgba(198, 214, 224, 0.15)");
        grad.addColorStop(1, "rgba(198, 214, 224, 0)");
        ctx.fillStyle = grad;
        ctx.fillRect(0, h * 0.35, w, h * 0.65);
      }
    } else if (preset === "snow") {
      for (const p of SNOW_PARTICLES) {
        const x = wrap01(p.x0 + p.vx * elapsedSec + Math.sin(elapsedSec * 1.3 + p.phase) * 0.018) * w;
        const y = wrap01(p.y0 + p.vy * elapsedSec) * h;
        const r = (p.size / 540) * h;
        ctx.fillStyle = `rgba(242, 248, 255, ${p.alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function compileSlides(rawSlides) {
    const out = [];
    let cursor = 0;
    for (let i = 0; i < rawSlides.length; i++) {
      const s = rawSlides[i];
      const dur = Math.max(0.4, Number(s.duration || 3.5));
      let tr = i === 0 || s.transition === "cut" ? 0 : Math.max(0, Number(s.transitionSec || 0.55));
      if (i > 0) tr = Math.min(tr, Math.min(out[i - 1].duration, dur) * 0.45);
      const start = i === 0 ? 0 : cursor - tr;
      const end = start + dur;
      cursor = end;
      out.push({
        index: i,
        imageUrl: s.imageUrl,
        duration: dur,
        start,
        end,
        fit: s.fit || "cover",
        motion: s.motion || "zoom-in",
        motionAmount: clamp(Number(s.motionAmount ?? 0.11), 0, 0.35),
        transition: i === 0 ? "cut" : (s.transition || "match-dissolve"),
        transitionSec: tr,
        tag: s.tag || "",
        caption: s.caption || "",
        subCaption: s.subCaption || "",
        pins: Array.isArray(s.pins) ? s.pins : [],
      });
    }
    return { slides: out, totalDuration: cursor };
  }

  function sampleAt(tl, tRaw) {
    const t = clamp(tRaw, 0, tl.totalDuration);
    const slides = tl.slides;
    for (let i = slides.length - 1; i >= 0; i--) {
      const cur = slides[i];
      if (t >= cur.start) {
        const localProgress = clamp((t - cur.start) / cur.duration, 0, 1);
        if (i > 0 && cur.transitionSec > 0 && t < cur.start + cur.transitionSec) {
          const prev = slides[i - 1];
          const prevProgress = clamp((t - prev.start) / prev.duration, 0, 1);
          const transT = easeInOutCubic((t - cur.start) / cur.transitionSec);
          return {
            inTransition: true,
            transType: cur.transition,
            transT,
            from: { slide: prev, progress: prevProgress },
            to: { slide: cur, progress: localProgress },
            primary: transT < 0.5 ? prev : cur,
            primaryProgress: transT < 0.5 ? prevProgress : localProgress,
          };
        }
        return {
          inTransition: false,
          transType: "none",
          transT: 1,
          from: null,
          to: { slide: cur, progress: localProgress },
          primary: cur,
          primaryProgress: localProgress,
        };
      }
    }
    return { inTransition: false, transType: "none", transT: 1, from: null, to: { slide: slides[0], progress: 0 }, primary: slides[0], primaryProgress: 0 };
  }

  function baseMotionTransform(motion, amount, progress) {
    const u = clamp(progress, 0, 1);
    const a = clamp(amount, 0, 0.35);
    switch (motion) {
      case "zoom-in": return { scale: lerp(1, 1 + a, u), tx: 0, ty: 0, rot: 0 };
      case "zoom-out": return { scale: lerp(1 + a, 1, u), tx: 0, ty: 0, rot: 0 };
      case "pan-left": return { scale: 1 + a, tx: lerp(a * 0.42, -a * 0.42, u), ty: 0, rot: 0 };
      case "pan-right": return { scale: 1 + a, tx: lerp(-a * 0.42, a * 0.42, u), ty: 0, rot: 0 };
      case "pan-up": return { scale: 1 + a, tx: 0, ty: lerp(a * 0.42, -a * 0.42, u), rot: 0 };
      case "pan-down": return { scale: 1 + a, tx: 0, ty: lerp(-a * 0.42, a * 0.42, u), rot: 0 };
      case "tilt-drift": return { scale: lerp(1.03, 1.03 + a, u), tx: lerp(-a * 0.18, a * 0.18, u), ty: lerp(a * 0.12, -a * 0.12, u), rot: lerp(-0.016, 0.016, u) };
      default: return { scale: 1, tx: 0, ty: 0, rot: 0 };
    }
  }

  function computeCinemaCamera(slide, progress, elapsedSec, cinemaLook, depthParallax) {
    const u = clamp(progress, 0, 1);
    const uSmooth = lerp(u, easeInOutCubic(u), 0.35);
    const base = baseMotionTransform(slide.motion, slide.motionAmount, uSmooth);
    const seed = slide.index * 2.17 + 0.65;
    const handheld = cinemaLook === "horror" ? 1.15 : cinemaLook === "cinema" ? 0.78 : 0.25;
    const breathX = (Math.sin(elapsedSec * 1.18 + seed) * 0.007 + Math.sin(elapsedSec * 2.63 + seed * 1.7) * 0.0028) * handheld;
    const breathY = (Math.cos(elapsedSec * 0.92 + seed * 1.3) * 0.006 + Math.sin(elapsedSec * 2.15 + seed) * 0.0024) * handheld;
    const breathRot = (Math.sin(elapsedSec * 0.84 + seed * 0.7) * 0.005 + Math.cos(elapsedSec * 1.88 + seed) * 0.0018) * handheld;

    let pulseScale = 0;
    let flicker = 1.0;
    let chroma = cinemaLook === "horror" ? 0.0022 : cinemaLook === "cinema" ? 0.0009 : 0.0;
    if (cinemaLook === "horror") {
      const beatCycle = (elapsedSec * 0.88) % 1.0;
      const lub = Math.exp(-Math.pow((beatCycle - 0.14) / 0.045, 2));
      const dub = 0.65 * Math.exp(-Math.pow((beatCycle - 0.31) / 0.055, 2));
      pulseScale = (lub + dub) * 0.011;
      chroma += (lub + dub) * 0.0018;

      const f1 = Math.sin(elapsedSec * 23.7 + seed * 3.1);
      const f2 = Math.sin(elapsedSec * 57.3 + seed * 1.9);
      const gate = Math.sin(elapsedSec * 1.65 + seed) * Math.sin(elapsedSec * 0.73 + 0.8);
      if (gate > 0.52 && f1 * f2 > 0.35) {
        flicker = 0.76 + 0.14 * Math.abs(f1);
        chroma += 0.0022;
      } else {
        flicker = 0.97 + 0.03 * Math.sin(elapsedSec * 11.4 + seed);
      }
    }

    const focusBlur = (1 - smoothstep(0.0, 0.18, u)) * (cinemaLook === "clean" ? 0.0025 : 0.006);
    const dirSign = slide.index % 2 === 0 ? 1 : -1;
    const orbitX = Math.sin((u - 0.5) * Math.PI * 1.15) * 0.022 * dirSign;
    const orbitY = Math.cos((u - 0.5) * Math.PI * 0.9) * 0.012 * -dirSign;
    const pScale = depthParallax ? 1.0 : 0.0;
    const overscan = depthParallax ? 1.055 : 1.02;

    return {
      scale: base.scale * overscan + pulseScale,
      tx: base.tx + breathX,
      ty: base.ty + breathY,
      rot: base.rot + breathRot,
      parallaxX: (orbitX + base.tx * 0.42 + breathX * 1.7) * pScale,
      parallaxY: (orbitY + base.ty * 0.36 + breathY * 1.5) * pScale,
      focusBlur,
      flicker,
      chroma,
    };
  }

  function createParallaxEngine() {
    const glCanvas = document.createElement("canvas");
    const gl = glCanvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
    if (!gl) return null;
    const vsSrc = `#version 300 es
precision highp float;
const vec2 POS[4] = vec2[4](vec2(-1.0,-1.0),vec2(1.0,-1.0),vec2(-1.0,1.0),vec2(1.0,1.0));
out vec2 vUv;
void main(){ vec2 p = POS[gl_VertexID]; vUv = vec2(p.x*0.5+0.5, 0.5-p.y*0.5); gl_Position = vec4(p,0.0,1.0); }`;
    const fsSrc = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uScaleAspect;
uniform vec2 uPan;
uniform vec2 uParallax;
uniform float uZoom;
uniform float uRot;
uniform float uCanvasAspect;
uniform float uFocusBlur;
uniform float uWhipBlur;
uniform float uChroma;
uniform float uFlicker;
uniform float uTime;
uniform int uLook;
in vec2 vUv;
out vec4 outColor;

float luma(vec3 c){ return dot(c, vec3(0.299,0.587,0.114)); }
float hash12(vec2 p){ vec3 p3=fract(vec3(p.xyx)*0.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float estimateDepth(vec2 uv){
  float c0=luma(texture(uTex,uv).rgb);
  float c1=luma(texture(uTex,clamp(uv+vec2(0.028,0.0),0.002,0.998)).rgb);
  float c2=luma(texture(uTex,clamp(uv+vec2(-0.028,0.0),0.002,0.998)).rgb);
  float c3=luma(texture(uTex,clamp(uv+vec2(0.0,0.028),0.002,0.998)).rgb);
  float c4=luma(texture(uTex,clamp(uv+vec2(0.0,-0.028),0.002,0.998)).rgb);
  float sm=(c0*2.0+c1+c2+c3+c4)/6.0;
  float edge=(abs(c1-c2)+abs(c3-c4))*0.5;
  float ground=smoothstep(0.08,0.96,uv.y);
  vec2 sub=(uv-vec2(0.5,0.56))*vec2(1.42,1.12);
  float subject=exp(-dot(sub,sub)*1.85);
  float relief=smoothstep(0.10,0.85,sm)*0.30+clamp(edge*2.0,0.0,0.24);
  return clamp(ground*0.40+subject*0.40+relief*0.28,0.0,1.0);
}
vec3 sampleSoft(vec2 uv, float blurR, float whipR, float chromaAmt){
  if (whipR > 0.001){
    vec3 acc = vec3(0.0);
    for (int i=-3; i<=3; i++){
      float fi = float(i)/3.0;
      vec2 suv = clamp(uv + vec2(fi*whipR, 0.0), 0.002, 0.998);
      acc.r += texture(uTex, clamp(suv + vec2(chromaAmt*2.2, 0.0), 0.002, 0.998)).r;
      acc.g += texture(uTex, suv).g;
      acc.b += texture(uTex, clamp(suv - vec2(chromaAmt*2.2, 0.0), 0.002, 0.998)).b;
    }
    return acc / 7.0;
  }
  vec2 cOff = (uv - 0.5) * chromaAmt * 2.2;
  vec3 base = vec3(
    texture(uTex, clamp(uv + cOff, 0.002, 0.998)).r,
    texture(uTex, uv).g,
    texture(uTex, clamp(uv - cOff, 0.002, 0.998)).b
  );
  if (blurR <= 0.0006) return base;
  vec3 acc = base * 2.0;
  const vec2 DIRS[6] = vec2[6](vec2(1.0,0.0),vec2(-1.0,0.0),vec2(0.5,0.866),vec2(-0.5,0.866),vec2(0.5,-0.866),vec2(-0.5,-0.866));
  for (int i=0; i<6; i++) acc += texture(uTex, clamp(uv + DIRS[i]*blurR, 0.002, 0.998)).rgb;
  return acc / 8.0;
}
void main(){
  vec2 p = vUv - 0.5;
  p.x *= uCanvasAspect;
  float cs = cos(-uRot), sn = sin(-uRot);
  p = vec2(p.x*cs - p.y*sn, p.x*sn + p.y*cs);
  p.x /= uCanvasAspect;
  p = p / max(0.25, uZoom) - uPan;
  vec2 baseUv = clamp(p * uScaleAspect + 0.5, 0.002, 0.998);
  float depth = estimateDepth(baseUv);
  vec2 pUv = clamp(baseUv - uParallax * (depth - 0.38), 0.002, 0.998);
  vec3 col = sampleSoft(pUv, uFocusBlur, uWhipBlur, uChroma);
  if (uLook == 2){
    float lampZone = smoothstep(0.95, 0.05, vUv.y);
    col *= mix(1.0, uFlicker, 0.38 + 0.62 * lampZone);
    col *= 0.92 + 0.08 * sin(vUv.x * 2.5 + uTime * 0.62 + vUv.y * 0.9);
    float l = luma(col);
    vec3 coldTint = vec3(-0.014, 0.010, 0.009) * (1.0 - smoothstep(0.15, 0.72, l));
    col = clamp(pow(max(col, 0.0), vec3(1.04)) + coldTint, 0.0, 1.0);
    vec2 dv = (vUv - 0.5) * vec2(1.18, 1.06);
    col *= mix(0.46, 1.04, 1.0 - smoothstep(0.32, 0.88, length(dv)));
    col = clamp(col + (hash12(gl_FragCoord.xy + fract(uTime * 29.7) * 513.0) - 0.5) * 0.052, 0.0, 1.0);
  } else if (uLook == 1){
    col = clamp(pow(max(col, 0.0), vec3(1.02)) * 1.02, 0.0, 1.0);
    vec2 dv = (vUv - 0.5) * vec2(1.12, 1.02);
    col *= mix(0.68, 1.03, 1.0 - smoothstep(0.38, 0.92, length(dv)));
    col = clamp(col + (hash12(gl_FragCoord.xy + fract(uTime * 24.0) * 409.0) - 0.5) * 0.026, 0.0, 1.0);
  }
  outColor = vec4(col, 1.0);
}`;
    function compile(type, src) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return null;
      return sh;
    }
    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    const loc = {};
    for (const n of ["uTex","uScaleAspect","uPan","uParallax","uZoom","uRot","uCanvasAspect","uFocusBlur","uWhipBlur","uChroma","uFlicker","uTime","uLook"]) {
      loc[n] = gl.getUniformLocation(prog, n);
    }
    const texMap = new Map();
    return {
      render(im, W, H, cam, lookStr, elapsedSec, whipBlur) {
        if (glCanvas.width !== W || glCanvas.height !== H) { glCanvas.width = W; glCanvas.height = H; }
        let tex = texMap.get(im);
        if (!tex) {
          tex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
          texMap.set(im, tex);
        }
        const ia = im.naturalWidth / Math.max(1, im.naturalHeight);
        const ca = W / Math.max(1, H);
        const sx = ia > ca ? ca / ia : 1.0;
        const sy = ia > ca ? 1.0 : ia / ca;
        const lookInt = lookStr === "horror" ? 2 : lookStr === "cinema" ? 1 : 0;
        gl.viewport(0, 0, W, H);
        gl.useProgram(prog);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform1i(loc.uTex, 0);
        gl.uniform2f(loc.uScaleAspect, sx, sy);
        gl.uniform2f(loc.uPan, cam.tx, cam.ty);
        gl.uniform2f(loc.uParallax, cam.parallaxX, cam.parallaxY);
        gl.uniform1f(loc.uZoom, cam.scale);
        gl.uniform1f(loc.uRot, cam.rot);
        gl.uniform1f(loc.uCanvasAspect, ca);
        gl.uniform1f(loc.uFocusBlur, cam.focusBlur);
        gl.uniform1f(loc.uWhipBlur, whipBlur || 0);
        gl.uniform1f(loc.uChroma, cam.chroma);
        gl.uniform1f(loc.uFlicker, cam.flicker);
        gl.uniform1f(loc.uTime, elapsedSec);
        gl.uniform1i(loc.uLook, lookInt);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        return glCanvas;
      }
    };
  }

  function fitRect(iw, ih, W, H, mode) {
    const ia = iw / Math.max(1, ih);
    const ca = W / Math.max(1, H);
    let w, h;
    if (mode === "contain-blur") {
      if (ia > ca) { w = W * 0.92; h = w / ia; } else { h = H * 0.68; w = h * ia; }
    } else if (ia > ca) {
      h = H; w = h * ia;
    } else {
      w = W; h = w / ia;
    }
    return { x: (W - w) * 0.5, y: (H - h) * 0.5, w, h };
  }

  function drawPin(c, pin, W, H, accent, textPrimary, textSecondary, alpha) {
    if (alpha <= 0.02) return;
    const scale = Math.min(W, H) / 1080;
    const ax = clamp(Number(pin.x ?? 0.5), 0.05, 0.95) * W;
    const ay = clamp(Number(pin.y ?? 0.5), 0.14, 0.84) * H;
    const alignRight = pin.side === "right" || (pin.side !== "left" && ax > W * 0.5);
    const boxW = Math.round(350 * scale);
    const boxH = Math.round(80 * scale);
    const margin = Math.round(44 * scale);
    const rx = alignRight ? W - margin - boxW : margin;
    const ry = clamp(ay - boxH * 0.5, H * 0.2, H * 0.74 - boxH);
    const cy = ry + boxH * 0.5;
    let targetX, targetY;
    if (ax < rx) { targetX = rx; targetY = cy; }
    else if (ax > rx + boxW) { targetX = rx + boxW; targetY = cy; }
    else { targetX = clamp(ax, rx + 20 * scale, rx + boxW - 20 * scale); targetY = ay < ry ? ry : ry + boxH; }

    c.save();
    c.globalAlpha = alpha;
    const midX = (ax + targetX) * 0.5;
    c.strokeStyle = accent;
    c.lineWidth = Math.max(1.5, 2 * scale);
    c.beginPath(); c.moveTo(ax, ay); c.lineTo(midX, targetY); c.lineTo(targetX, targetY); c.stroke();

    c.fillStyle = accent;
    c.beginPath(); c.arc(ax, ay, 5 * scale, 0, Math.PI * 2); c.fill();
    c.strokeStyle = "rgba(255,255,255,0.82)";
    c.lineWidth = 1.5 * scale;
    c.beginPath(); c.arc(ax, ay, 10 * scale, 0, Math.PI * 2); c.stroke();

    c.fillStyle = "rgba(12,16,23,0.88)";
    c.beginPath(); c.roundRect(rx, ry, boxW, boxH, 10 * scale); c.fill();
    c.strokeStyle = "rgba(200,210,225,0.24)";
    c.lineWidth = 1.4 * scale;
    c.stroke();

    const num = String(pin.num ?? "01");
    c.fillStyle = accent;
    c.beginPath(); c.roundRect(rx + 12 * scale, ry + 13 * scale, 34 * scale, 24 * scale, 5 * scale); c.fill();
    c.font = `700 ${Math.round(15 * scale)}px "Consolas", monospace`;
    c.fillStyle = "#090B10";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(num, rx + 29 * scale, ry + 25 * scale);

    c.textAlign = "left";
    c.font = `700 ${Math.round(19 * scale)}px "Bahnschrift", "Segoe UI", sans-serif`;
    c.fillStyle = textPrimary;
    c.fillText(pin.title || "", rx + 56 * scale, ry + 25 * scale, boxW - 68 * scale);

    c.font = `500 ${Math.round(15 * scale)}px "Consolas", monospace`;
    c.fillStyle = textSecondary;
    c.fillText(pin.detail || "", rx + 14 * scale, ry + 57 * scale, boxW - 28 * scale);
    c.restore();
  }

  function loadImg(url) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("Failed to load " + url));
      im.src = url;
    });
  }

  (async () => {
    try {
      const spec = await (await fetch("/resolved_spec.json")).json();
      const tl = compileSlides(spec.slides || []);
      const W = Number(spec.width || 1080);
      const H = Number(spec.height || 1920);
      const theme = spec.theme || {};
      const accent = theme.accent || "#E87D35";
      const bg = theme.background || "#0A0C10";
      const textPrimary = theme.textPrimary || "#F4F6F9";
      const textSecondary = theme.textSecondary || "#B8C2D0";
      const cinemaLook = theme.cinemaLook || "showcase";
      const depthParallax = cinemaLook !== "showcase" && theme.depthParallax !== false;
      const atmosphere = theme.atmosphere || "none";
      const showHeader = theme.showHeader !== undefined ? theme.showHeader === true : (cinemaLook === "showcase" || Boolean(theme.header));
      const showPins = theme.showPins !== undefined ? theme.showPins === true : cinemaLook === "showcase";
      const showTitleCard = theme.showTitleCard === true && cinemaLook !== "showcase";
      const header = theme.header || (showHeader ? { eyebrow: "NMCGEN STUDIO · MOTION STORYBOARD", title: spec.projectName || "nmcGen" } : null);
      const projectName = spec.projectName || "nmcGen";

      document.documentElement.style.width = W + "px";
      document.documentElement.style.height = H + "px";
      document.body.style.width = W + "px";
      document.body.style.height = H + "px";

      const canvas = document.getElementById("frame");
      canvas.width = W;
      canvas.height = H;
      canvas.style.width = W + "px";
      canvas.style.height = H + "px";
      const ctx = canvas.getContext("2d");

      const offFrom = document.createElement("canvas");
      offFrom.width = W; offFrom.height = H;
      const offTo = document.createElement("canvas");
      offTo.width = W; offTo.height = H;
      const glEngine = createParallaxEngine();

      const imgs = new Map();
      await Promise.all(tl.slides.map(async (s) => {
        if (!imgs.has(s.imageUrl)) imgs.set(s.imageUrl, await loadImg(s.imageUrl));
      }));

      function drawSlide(c, s, prog, t, whipBlur = 0) {
        c.save();
        c.clearRect(0, 0, W, H);
        c.fillStyle = bg;
        c.fillRect(0, 0, W, H);
        const im = imgs.get(s.imageUrl);
        if (!im) { c.restore(); return; }
        c.imageSmoothingEnabled = true;
        c.imageSmoothingQuality = "high";

        if (cinemaLook === "showcase") {
          const m = baseMotionTransform(s.motion, s.motionAmount, prog);
          if (s.fit === "contain-blur") {
            const bgr = fitRect(im.naturalWidth, im.naturalHeight, W, H, "cover");
            c.save();
            c.filter = "blur(36px) brightness(0.38)";
            c.translate(W * 0.5, H * 0.5);
            c.scale(1.14, 1.14);
            c.drawImage(im, bgr.x - W * 0.5, bgr.y - H * 0.5, bgr.w, bgr.h);
            c.restore();

            const fgr = fitRect(im.naturalWidth, im.naturalHeight, W, H, "contain-blur");
            c.save();
            c.translate(W * 0.5 + m.tx * W, H * 0.5 + m.ty * H);
            c.rotate(m.rot);
            c.scale(m.scale, m.scale);
            c.shadowColor = "rgba(0,0,0,0.55)";
            c.shadowBlur = Math.round(Math.min(W, H) * 0.03);
            c.shadowOffsetY = Math.round(Math.min(W, H) * 0.013);
            c.beginPath();
            c.roundRect(fgr.x - W * 0.5, fgr.y - H * 0.5, fgr.w, fgr.h, Math.round(Math.min(W, H) * 0.015));
            c.fillStyle = "#11151d";
            c.fill();
            c.shadowColor = "transparent";
            c.clip();
            c.drawImage(im, fgr.x - W * 0.5, fgr.y - H * 0.5, fgr.w, fgr.h);
            c.restore();
          } else {
            const r = fitRect(im.naturalWidth, im.naturalHeight, W, H, "cover");
            c.save();
            c.translate(W * 0.5 + m.tx * W, H * 0.5 + m.ty * H);
            c.rotate(m.rot);
            c.scale(m.scale, m.scale);
            c.drawImage(im, r.x - W * 0.5, r.y - H * 0.5, r.w, r.h);
            c.restore();
          }
          c.restore();
          return;
        }

        const cam = computeCinemaCamera(s, prog, t, cinemaLook, depthParallax);

        if (s.fit === "cover" && glEngine) {
          const glc = glEngine.render(im, W, H, cam, cinemaLook, t, whipBlur);
          c.drawImage(glc, 0, 0, W, H);
          c.restore();
          return;
        }

        if (s.fit === "contain-blur") {
          const bgr = fitRect(im.naturalWidth, im.naturalHeight, W, H, "cover");
          c.save();
          c.filter = "blur(32px) brightness(0.38)";
          c.translate(W * 0.5, H * 0.5);
          c.scale(1.14, 1.14);
          c.drawImage(im, bgr.x - W * 0.5, bgr.y - H * 0.5, bgr.w, bgr.h);
          c.restore();

          const fgr = fitRect(im.naturalWidth, im.naturalHeight, W, H, "contain-blur");
          c.save();
          c.translate(W * 0.5 + cam.tx * W, H * 0.5 + cam.ty * H);
          c.rotate(cam.rot);
          c.scale(cam.scale, cam.scale);
          c.shadowColor = "rgba(0,0,0,0.55)";
          c.shadowBlur = Math.round(Math.min(W, H) * 0.03);
          c.shadowOffsetY = Math.round(Math.min(W, H) * 0.012);
          c.beginPath();
          c.roundRect(fgr.x - W * 0.5, fgr.y - H * 0.5, fgr.w, fgr.h, Math.round(Math.min(W, H) * 0.014));
          c.fillStyle = "#11151d";
          c.fill();
          c.shadowColor = "transparent";
          c.clip();
          c.drawImage(im, fgr.x - W * 0.5, fgr.y - H * 0.5, fgr.w, fgr.h);
          c.restore();
        } else {
          const r = fitRect(im.naturalWidth, im.naturalHeight, W, H, "cover");
          c.save();
          c.translate(W * 0.5 + cam.tx * W, H * 0.5 + cam.ty * H);
          c.rotate(cam.rot);
          c.scale(cam.scale, cam.scale);
          c.drawImage(im, r.x - W * 0.5, r.y - H * 0.5, r.w, r.h);
          c.restore();
        }
        c.restore();
      }

      window.setVideoTime = (tRaw) => {
        const t = clamp(tRaw, 0, tl.totalDuration);
        const st = sampleAt(tl, t);
        if (!st.inTransition || !st.from) {
          drawSlide(ctx, st.to.slide, st.to.progress, t, 0);
        } else {
          const u = st.transT;
          const whipAmt = st.transType === "whip-pan" ? Math.sin(u * Math.PI) * 0.042 : 0;
          drawSlide(offFrom.getContext("2d"), st.from.slide, st.from.progress, t, whipAmt);
          drawSlide(offTo.getContext("2d"), st.to.slide, st.to.progress, t, whipAmt);
          ctx.save();
          ctx.clearRect(0, 0, W, H);
          ctx.fillStyle = "#040507";
          ctx.fillRect(0, 0, W, H);
          if (st.transType === "dip-black") {
            if (u < 0.46) {
              ctx.globalAlpha = 1 - smoothstep(0.0, 0.46, u);
              ctx.drawImage(offFrom, 0, 0);
            } else if (u > 0.54) {
              ctx.globalAlpha = smoothstep(0.54, 1.0, u);
              ctx.drawImage(offTo, 0, 0);
            }
          } else if (st.transType === "whip-pan") {
            const shift = easeInOutCubic(u);
            const stretch = 1 + Math.sin(u * Math.PI) * 0.07;
            ctx.save(); ctx.translate(W * 0.5 - shift * W, H * 0.5); ctx.scale(stretch, 1); ctx.drawImage(offFrom, -W * 0.5, -H * 0.5); ctx.restore();
            ctx.save(); ctx.translate(W * 0.5 + (1 - shift) * W, H * 0.5); ctx.scale(stretch, 1); ctx.drawImage(offTo, -W * 0.5, -H * 0.5); ctx.restore();
          } else if (st.transType === "match-dissolve") {
            ctx.save(); ctx.globalAlpha = 1 - u; ctx.translate(W * 0.5, H * 0.5); ctx.scale(1 + u * 0.045, 1 + u * 0.045); ctx.drawImage(offFrom, -W * 0.5, -H * 0.5); ctx.restore();
            ctx.save(); ctx.globalAlpha = u; ctx.translate(W * 0.5, H * 0.5); ctx.scale(1.045 - u * 0.045, 1.045 - u * 0.045); ctx.drawImage(offTo, -W * 0.5, -H * 0.5); ctx.restore();
          } else if (st.transType === "slide-left") {
            ctx.drawImage(offFrom, -u * W, 0);
            ctx.drawImage(offTo, (1 - u) * W, 0);
          } else if (st.transType === "slide-up") {
            ctx.drawImage(offFrom, 0, -u * H);
            ctx.drawImage(offTo, 0, (1 - u) * H);
          } else if (st.transType === "zoom-cut") {
            ctx.save(); ctx.globalAlpha = 1 - u; ctx.translate(W * 0.5, H * 0.5); ctx.scale(1 + u * 0.12, 1 + u * 0.12); ctx.drawImage(offFrom, -W * 0.5, -H * 0.5); ctx.restore();
            ctx.save(); ctx.globalAlpha = u; ctx.translate(W * 0.5, H * 0.5); ctx.scale(1.08 - u * 0.08, 1.08 - u * 0.08); ctx.drawImage(offTo, -W * 0.5, -H * 0.5); ctx.restore();
          } else if (st.transType === "wipe-right") {
            const splitX = u * W;
            ctx.drawImage(offFrom, 0, 0);
            ctx.save(); ctx.beginPath(); ctx.rect(0, 0, splitX, H); ctx.clip(); ctx.drawImage(offTo, 0, 0); ctx.restore();
            ctx.fillStyle = accent;
            ctx.fillRect(splitX - 2, 0, 4, H);
          } else {
            ctx.drawImage(offFrom, 0, 0);
            ctx.globalAlpha = u;
            ctx.drawImage(offTo, 0, 0);
          }
          ctx.restore();
        }

        drawAtmosphere(ctx, W, H, t, atmosphere);

        const scale = Math.min(W, H) / 1080;
        const slide = st.primary;
        const showBadge = theme.showBadge === true;
        const showSub = theme.showSubtitles !== false;
        const showProg = theme.showProgress !== undefined ? theme.showProgress === true : cinemaLook === "showcase";

        if (showHeader && (header || slide.tag || showProg)) {
          const topH = Math.round(280 * scale);
          const tg = ctx.createLinearGradient(0, 0, 0, topH);
          tg.addColorStop(0, "rgba(7,9,13,0.92)");
          tg.addColorStop(0.7, "rgba(7,9,13,0.48)");
          tg.addColorStop(1, "rgba(7,9,13,0)");
          ctx.fillStyle = tg;
          ctx.fillRect(0, 0, W, topH);

          ctx.save();
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          let headerY = Math.round(74 * scale);
          if (header && header.eyebrow) {
            ctx.font = `600 ${Math.round(19 * scale)}px "Bahnschrift", "Segoe UI", sans-serif`;
            ctx.fillStyle = accent;
            ctx.fillText(header.eyebrow, W * 0.5, headerY, W * 0.88);
            headerY += Math.round(44 * scale);
          }
          if (header && header.title) {
            ctx.font = `700 ${Math.round(44 * scale)}px "Bahnschrift", "Segoe UI", sans-serif`;
            ctx.fillStyle = textPrimary;
            ctx.fillText(header.title, W * 0.5, headerY, W * 0.88);
            headerY += Math.round(46 * scale);
          }
          if (slide.tag) {
            ctx.font = `600 ${Math.round(18 * scale)}px "Consolas", monospace`;
            ctx.fillStyle = textSecondary;
            ctx.fillText(slide.tag, W * 0.5, headerY, W * 0.88);
            headerY += Math.round(24 * scale);
          }
          if (showProg && tl.totalDuration > 0) {
            const barW = Math.round(Math.min(W * 0.42, 440 * scale));
            const barX = (W - barW) * 0.5;
            ctx.fillStyle = "rgba(255,255,255,0.16)";
            ctx.beginPath(); ctx.roundRect(barX, headerY, barW, Math.max(3, Math.round(3 * scale)), 2); ctx.fill();
            ctx.fillStyle = accent;
            ctx.beginPath(); ctx.roundRect(barX, headerY, barW * clamp(t / tl.totalDuration, 0, 1), Math.max(3, Math.round(3 * scale)), 2); ctx.fill();
          }
          ctx.restore();
        } else {
          if (showBadge || showProg) {
            const topH = Math.round(150 * scale);
            const tg = ctx.createLinearGradient(0, 0, 0, topH);
            tg.addColorStop(0, "rgba(7,9,13,0.84)");
            tg.addColorStop(1, "rgba(7,9,13,0)");
            ctx.fillStyle = tg;
            ctx.fillRect(0, 0, W, topH);
          }
          if (showProg && tl.totalDuration > 0) {
            const padX = Math.round(36 * scale);
            const barY = Math.round(22 * scale);
            const barW = W - padX * 2;
            const barH = Math.max(3, Math.round(4 * scale));
            ctx.fillStyle = "rgba(255,255,255,0.18)";
            ctx.beginPath(); ctx.roundRect(padX, barY, barW, barH, barH / 2); ctx.fill();
            ctx.fillStyle = accent;
            ctx.beginPath(); ctx.roundRect(padX, barY, barW * clamp(t / tl.totalDuration, 0, 1), barH, barH / 2); ctx.fill();
          }
          if (showBadge && slide.tag) {
            ctx.save();
            const fs = Math.max(13, Math.round(20 * scale));
            ctx.font = `700 ${fs}px "Bahnschrift", "Segoe UI", system-ui, sans-serif`;
            const padX = Math.round(16 * scale);
            const bw = Math.min(W - Math.round(72 * scale), ctx.measureText(slide.tag).width + padX * 2);
            const bh = Math.round(40 * scale);
            const bx = Math.round(36 * scale);
            const by = Math.round(40 * scale);
            ctx.fillStyle = "rgba(11,14,20,0.78)";
            ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, Math.round(8 * scale)); ctx.fill();
            ctx.strokeStyle = "rgba(255,255,255,0.14)";
            ctx.lineWidth = Math.max(1, 1.2 * scale);
            ctx.stroke();
            ctx.fillStyle = textPrimary;
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillText(slide.tag, bx + padX, by + bh * 0.52, bw - padX * 2);
            ctx.restore();
          }
        }

        if (showPins && slide.pins && slide.pins.length > 0) {
          const pinIn = smoothstep(0.14, 0.28, st.primaryProgress);
          const pinOut = 1 - smoothstep(0.82, 0.94, st.primaryProgress);
          const pinAlpha = clamp(pinIn * pinOut, 0, 1);
          for (const pin of slide.pins) {
            drawPin(ctx, pin, W, H, accent, textPrimary, textSecondary, pinAlpha);
          }
        }

        if (showSub && (slide.caption || slide.subCaption)) {
          const a = clamp(smoothstep(0.05, 0.16, st.primaryProgress) * (1 - smoothstep(0.88, 0.98, st.primaryProgress)), 0, 1);
          if (a > 0.02) {
            const botH = Math.round(360 * scale);
            const bgGrad = ctx.createLinearGradient(0, H - botH, 0, H);
            bgGrad.addColorStop(0, "rgba(7,9,13,0)");
            bgGrad.addColorStop(0.32, "rgba(7,9,13,0.72)");
            bgGrad.addColorStop(1, "rgba(7,9,13,0.94)");
            ctx.fillStyle = bgGrad;
            ctx.fillRect(0, H - botH, W, botH);

            ctx.save();
            ctx.globalAlpha = a;
            const fs = Math.max(16, Math.round(31 * scale));
            ctx.font = `600 ${fs}px "Segoe UI", system-ui, sans-serif`;
            const maxW = W * 0.84;
            const wrapLines = (txt) => {
              if (!txt) return [];
              const out = [];
              for (const para of txt.split("\n")) {
                const words = para.trim().split(/\s+/).filter(Boolean);
                let cur = "";
                for (const w of words) {
                  const cand = cur ? cur + " " + w : w;
                  if (ctx.measureText(cand).width > maxW && cur) {
                    out.push(cur); cur = w;
                  } else cur = cand;
                }
                if (cur) out.push(cur);
              }
              return out;
            };
            const capLines = wrapLines(slide.caption);
            const subFs = Math.max(13, Math.round(21 * scale));
            ctx.font = `500 ${subFs}px "Segoe UI", system-ui, sans-serif`;
            const subLines = showHeader && slide.subCaption ? wrapLines(slide.subCaption) : [];

            const lh = Math.round(fs * 1.32);
            const slh = Math.round(subFs * 1.32);
            const totalH = capLines.length * lh + (subLines.length > 0 ? Math.round(10 * scale) + subLines.length * slh : 0);
            let y = H - Math.round(82 * scale) - totalH + lh * 0.5;

            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.shadowColor = "rgba(0,0,0,0.82)";
            ctx.shadowBlur = Math.round(10 * scale);
            ctx.font = `600 ${fs}px "Segoe UI", system-ui, sans-serif`;
            ctx.fillStyle = textPrimary;
            for (const ln of capLines) { ctx.fillText(ln, W * 0.5, y); y += lh; }
            if (subLines.length > 0) {
              y += Math.round(6 * scale);
              ctx.font = `500 ${subFs}px "Segoe UI", system-ui, sans-serif`;
              ctx.fillStyle = textSecondary;
              for (const ln of subLines) { ctx.fillText(ln, W * 0.5, y); y += slh; }
            }
            ctx.restore();
          }
        }

        if (showTitleCard && tl.totalDuration >= 3.0 && t < 3.0) {
          let cardAlpha = 1;
          if (t < 0.7) cardAlpha = smoothstep(0.1, 0.7, t);
          else if (t > 2.2) cardAlpha = 1 - smoothstep(2.2, 3.0, t);
          if (cardAlpha > 0.01) {
            ctx.save();
            ctx.globalAlpha = cardAlpha;
            const bandGrad = ctx.createLinearGradient(0, H * 0.27, 0, H * 0.66);
            bandGrad.addColorStop(0, "rgba(4,6,10,0)");
            bandGrad.addColorStop(0.5, "rgba(4,6,10,0.72)");
            bandGrad.addColorStop(1, "rgba(4,6,10,0)");
            ctx.fillStyle = bandGrad;
            ctx.fillRect(0, H * 0.27, W, H * 0.39);

            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            const kickerSize = Math.max(14, Math.round(Math.min(W, H) * 0.022));
            ctx.font = `700 ${kickerSize}px "Bahnschrift", "Segoe UI", sans-serif`;
            ctx.fillStyle = cinemaLook === "horror" ? "#a9c7bf" : "#f2be6b";
            ctx.shadowColor = "rgba(0,0,0,0.9)";
            ctx.shadowBlur = 14;
            ctx.fillText(cinemaLook === "horror" ? "CERITA HOROR PENDEK" : "NMCGEN CINEMA FILM", W * 0.5, H * 0.42);

            const titleSize = Math.max(28, Math.round(Math.min(W, H) * 0.064));
            ctx.font = `700 ${titleSize}px Georgia, "Times New Roman", serif`;
            ctx.fillStyle = "#FFFFFF";
            const titleWords = projectName.trim().split(/\s+/);
            const titleLines = [];
            let tLine = "";
            for (const wd of titleWords) {
              const cand = tLine ? tLine + " " + wd : wd;
              if (ctx.measureText(cand).width > W * 0.82 && tLine) { titleLines.push(tLine); tLine = wd; } else tLine = cand;
            }
            if (tLine) titleLines.push(tLine);
            const lineStep = Math.round(titleSize * 1.18);
            titleLines.slice(0, 2).forEach((ln, li) => ctx.fillText(ln, W * 0.5, H * 0.50 + li * lineStep));
            ctx.restore();
          }
        }

        // Film fade-in / fade-out (only for non-showcase cinema modes; showcase starts crisp like demo_generated)
        if (cinemaLook !== "showcase") {
          const fadeIn = Math.min(0.55, tl.totalDuration * 0.12);
          const fadeOut = Math.min(0.9, tl.totalDuration * 0.16);
          let blackA = 0;
          if (t < fadeIn) blackA = 1 - t / fadeIn;
          else if (tl.totalDuration - t < fadeOut) blackA = 1 - (tl.totalDuration - t) / fadeOut;
          if (blackA > 0.005) {
            ctx.fillStyle = `rgba(3,4,6,${clamp(blackA, 0, 1).toFixed(3)})`;
            ctx.fillRect(0, 0, W, H);
          }
        }
        return true;
      };

      window.__READY__ = true;
      window.setVideoTime(0);
    } catch (e) {
      window.__ERROR__ = String(e);
    }
  })();
  </script>
</body>
</html>
"""


def find_browser() -> str:
    for p in CHROME_CANDIDATES:
        if p.exists():
            return str(p)
    raise FileNotFoundError("Google Chrome atau Microsoft Edge tidak ditemukan di sistem ini.")


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _smoothstep_np(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    if edge1 <= edge0:
        return (x >= edge1).astype(np.float64)
    t = np.clip((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _smooth_noise_band(n: int, seed: int, kernel_len: int = 18) -> np.ndarray:
    rng = np.random.default_rng(seed)
    white = rng.standard_normal(n)
    kernel = np.ones(kernel_len, dtype=np.float64) / kernel_len
    low = np.convolve(white, kernel, mode="same")
    # Subtract ultra-low rumble so rain hiss stays clean
    very_low = np.convolve(white, np.ones(kernel_len * 6, dtype=np.float64) / (kernel_len * 6), mode="same")
    return low - very_low


def synth_ambient_wav(
    total_sec: float,
    transition_times: list[float],
    out_wav: Path,
    volume: float = 0.85,
    score_preset: str = "cinematic_pad",
) -> Path:
    sr = 48000
    n = max(1, int(round(total_sec * sr)))
    t = np.arange(n, dtype=np.float64) / sr

    if score_preset == "horror_drone":
        # Dark midnight Indonesian horror score: beating sub-bass drone, neon buzz, rain, heartbeat & scissor stingers
        swell = 0.78 + 0.22 * np.sin(2.0 * np.pi * 0.14 * t)
        drone = (
            0.26 * np.sin(2.0 * np.pi * 48.0 * t)
            + 0.19 * np.sin(2.0 * np.pi * 50.28 * t)
            + 0.08 * np.sin(2.0 * np.pi * 72.1 * t)
        ) * swell

        # Erratic 100 Hz fluorescent ballast buzz
        buzz_mod = 0.6 + 0.4 * np.clip(np.sin(2.0 * np.pi * 0.9 * t) * np.sin(2.0 * np.pi * 7.3 * t) + 0.5, 0.0, 1.0)
        buzz = (0.022 * np.sin(2.0 * np.pi * 100.0 * t) + 0.011 * np.sin(2.0 * np.pi * 200.0 * t)) * buzz_mod

        rain_l = _smooth_noise_band(n, 6661, 14) * 0.14
        rain_r = _smooth_noise_band(n, 6662, 14) * 0.14

        left = drone * (1.0 + 0.06 * np.sin(2.0 * np.pi * 0.21 * t)) + buzz + rain_l
        right = drone * (1.0 - 0.06 * np.sin(2.0 * np.pi * 0.21 * t)) + buzz * 0.85 + rain_r

        # Rhythmic tense heartbeat ("lub-dub") accelerating mildly toward climax
        beat_cursor = 0.85
        while beat_cursor < total_sec - 0.4:
            prog = beat_cursor / max(1.0, total_sec)
            interval = max(0.70, 1.32 - prog * 0.42)
            for offset, f0, f1, amp in ((0.0, 68.0, 30.0, 0.28), (0.20, 56.0, 28.0, 0.19)):
                idx = int((beat_cursor + offset) * sr)
                dur = int(0.18 * sr)
                end = min(n, idx + dur)
                if end <= idx:
                    continue
                tau = np.arange(end - idx, dtype=np.float64) / sr
                phase = 2.0 * np.pi * (f0 * tau + 0.5 * (f1 - f0) / 0.18 * tau * tau)
                thump = amp * np.sin(phase) * np.exp(-tau * 18.0) * _smoothstep_np(0.0, 0.015, tau)
                left[idx:end] += thump
                right[idx:end] += thump
            beat_cursor += interval

        # Sparse cold dissonant harmonic shimmer
        eerie_notes = [554.37, 587.33, 466.16, 493.88]
        for k in range(int(total_sec / 5.0) + 1):
            t0 = 1.4 + k * 5.0
            if t0 >= total_sec - 0.6:
                break
            idx = int(t0 * sr)
            dur_s = min(3.6, total_sec - t0)
            end = min(n, idx + int(dur_s * sr))
            if end <= idx:
                continue
            tau = np.arange(end - idx, dtype=np.float64) / sr
            f_base = eerie_notes[k % len(eerie_notes)]
            shimmer = 0.032 * np.sin(2.0 * np.pi * f_base * (1.0 - 0.02 * tau / dur_s) * tau) * np.sin(np.pi * tau / dur_s)
            left[idx:end] += shimmer * (0.7 if k % 2 == 0 else 1.0)
            right[idx:end] += shimmer * (1.0 if k % 2 == 0 else 0.7)

        # Horror transition hits: low sub-boom + crisp metallic scissor-snip resonance
        rng_snip = np.random.default_rng(7719)
        for ti, ts in enumerate(transition_times):
            if ts <= 0.05 or ts >= total_sec - 0.05:
                continue
            idx = int(ts * sr)
            dur = int(0.45 * sr)
            end = min(n, idx + dur)
            if end <= idx:
                continue
            tau = np.arange(end - idx, dtype=np.float64) / sr
            boom_phase = 2.0 * np.pi * (86.0 * tau - 0.5 * (52.0 / 0.45) * tau * tau)
            boom = 0.24 * np.sin(boom_phase) * np.exp(-tau * 6.5) * _smoothstep_np(0.0, 0.012, tau)
            snip = (
                0.08 * np.sin(2.0 * np.pi * 3150.0 * tau)
                + 0.055 * np.sin(2.0 * np.pi * 4780.0 * tau)
                + 0.05 * rng_snip.standard_normal(end - idx)
            ) * np.exp(-tau * 42.0)
            pan_l = 1.0 if ti % 2 == 0 else 0.78
            pan_r = 0.78 if ti % 2 == 0 else 1.0
            left[idx:end] += boom + snip * pan_l
            right[idx:end] += boom + snip * pan_r
    else:
        lfo = 0.88 + 0.12 * np.sin(2.0 * np.pi * 0.22 * t)
        if score_preset == "morning_warm":
            freqs = (130.81, 196.0, 246.94, 329.63)
        elif score_preset == "rain_piano":
            freqs = (174.61, 220.0, 261.63, 329.63)
        else:
            freqs = (110.0, 164.81, 220.0, 277.18)
        pad = (
            0.18 * np.sin(2.0 * np.pi * freqs[0] * t)
            + 0.13 * np.sin(2.0 * np.pi * freqs[1] * t)
            + 0.10 * np.sin(2.0 * np.pi * freqs[2] * t)
            + 0.05 * np.sin(2.0 * np.pi * freqs[3] * t)
        ) * lfo
        left = pad * (1.0 + 0.04 * np.sin(2.0 * np.pi * 0.3 * t))
        right = pad * (1.0 - 0.04 * np.sin(2.0 * np.pi * 0.3 * t))
        if score_preset == "rain_piano":
            left += _smooth_noise_band(n, 1337, 16) * 0.11
            right += _smooth_noise_band(n, 1338, 16) * 0.11

        for ts in transition_times:
            if ts <= 0.05 or ts >= total_sec - 0.05:
                continue
            idx = int(ts * sr)
            dur = int(0.18 * sr)
            end = min(n, idx + dur)
            if end <= idx:
                continue
            tau = np.arange(end - idx, dtype=np.float64) / sr
            tick = 0.09 * np.sin(2.0 * np.pi * 1320.0 * tau) * np.exp(-tau * 70.0)
            swell = 0.07 * np.sin(2.0 * np.pi * (220.0 + 180.0 * tau) * tau) * np.sin(np.pi * tau / 0.18)
            left[idx:end] += tick + swell
            right[idx:end] += tick + swell

    env = _smoothstep_np(0.0, 0.45, t) * (1.0 - _smoothstep_np(max(0.0, total_sec - 0.9), total_sec, t))
    left *= env
    right *= env

    peak = max(float(np.max(np.abs(left))), float(np.max(np.abs(right))), 1e-9)
    scale = min(0.9, max(0.05, volume * 0.86)) / peak
    pcm = np.clip(np.round(np.column_stack((left * scale, right * scale)) * 32767.0), -32768, 32767).astype("<i2")
    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    return out_wav


def prepare_external_audio(src: Path, total_sec: float, out_wav: Path, volume: float = 0.85) -> Path:
    fade_out_st = max(0.0, total_sec - 0.8)
    af = f"volume={volume:.3f},afade=t=in:st=0:d=0.4,afade=t=out:st={fade_out_st:.3f}:d=0.8"
    proc = subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-stream_loop", "-1", "-i", str(src), "-t", f"{total_sec:.4f}", "-ar", "48000", "-ac", "2", "-af", af, str(out_wav)],
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"Gagal memproses audio eksternal: {proc.stderr}")
    return out_wav


def compute_timing(slides: list[dict]) -> tuple[float, list[float]]:
    cursor = 0.0
    prev_dur = 0.0
    trans_times: list[float] = []
    for i, s in enumerate(slides):
        dur = max(0.4, float(s.get("duration", 3.5)))
        tr = 0.0 if i == 0 or s.get("transition") == "cut" else max(0.0, float(s.get("transitionSec", 0.55)))
        if i > 0:
            tr = min(tr, min(prev_dur, dur) * 0.45)
        start = 0.0 if i == 0 else cursor - tr
        cursor = start + dur
        prev_dur = dur
        if i > 0:
            trans_times.append(start)
    return cursor, trans_times


def start_http(resolved_spec: dict, media_map: dict[str, Path]) -> tuple[http.server.ThreadingHTTPServer, int]:
    spec_bytes = json.dumps(resolved_spec).encode("utf-8")
    html_bytes = EMBEDDED_RENDERER_HTML.encode("utf-8")

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, format: str, *args) -> None:
            return

        def _send(self, body: bytes, ctype: str) -> None:
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            p = self.path.split("?", 1)[0]
            if p == "/" or p == "/index.html":
                self._send(html_bytes, "text/html; charset=utf-8")
            elif p == "/resolved_spec.json":
                self._send(spec_bytes, "application/json; charset=utf-8")
            elif p in media_map:
                f = media_map[p]
                self._send(f.read_bytes(), mimetypes.guess_type(str(f))[0] or "application/octet-stream")
            else:
                self.send_error(404)

    port = find_free_port()
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, port


class Cdp:
    def __init__(self, ws_url: str) -> None:
        self._url = ws_url
        self._id = 0
        self._ws = None

    async def __aenter__(self) -> "Cdp":
        self._ws = await websockets.connect(self._url, max_size=32 * 1024 * 1024)
        return self

    async def __aexit__(self, *args) -> None:
        if self._ws is not None:
            await self._ws.close()

    async def call(self, method: str, params: dict | None = None) -> dict:
        self._id += 1
        rid = self._id
        await self._ws.send(json.dumps({"id": rid, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(await self._ws.recv())
            if msg.get("id") == rid:
                if "error" in msg:
                    raise RuntimeError(f"CDP {method}: {msg['error']}")
                return msg.get("result", {})


async def render_mp4(spec_path: Path, out_path: Path, audio_override: Path | None, crf: int, use_cpu: bool, json_out: bool) -> dict:
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    base_dir = spec_path.parent
    slides = spec.get("slides") or []
    if not slides:
        raise ValueError("Storyboard tidak memiliki slide gambar.")

    width = int(spec.get("width", 1080))
    height = int(spec.get("height", 1920))
    fps = int(spec.get("fps", 30))
    total_sec, trans_times = compute_timing(slides)

    resolved = json.loads(json.dumps(spec))
    media_map: dict[str, Path] = {}
    for idx, sl in enumerate(resolved["slides"]):
        raw = Path(sl["image"])
        abs_p = raw if raw.is_absolute() else (base_dir / raw).resolve()
        if not abs_p.exists():
            raise FileNotFoundError(f"Gambar slide {idx + 1} tidak ditemukan: {abs_p}")
        key = f"/media/s_{idx:04d}{abs_p.suffix.lower()}"
        media_map[key] = abs_p
        sl["imageUrl"] = key

    srv, http_port = start_http(resolved, media_map)
    cdp_port = find_free_port()
    tmp_dir = Path(tempfile.mkdtemp(prefix="nmcgen_cdp_"))
    gpu_flags = ["--disable-gpu-sandbox", "--use-gl=angle", "--use-angle=swiftshader"] if use_cpu else ["--use-gl=angle", "--use-angle=d3d11"]
    chrome = subprocess.Popen(
        [
            find_browser(),
            "--headless=new",
            *gpu_flags,
            "--enable-webgl",
            "--ignore-gpu-blocklist",
            "--hide-scrollbars",
            f"--window-size={width},{height}",
            f"--remote-debugging-port={cdp_port}",
            f"--user-data-dir={tmp_dir}",
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    try:
        ws_url = None
        for _ in range(60):
            try:
                targets = json.loads(urllib.request.urlopen(f"http://127.0.0.1:{cdp_port}/json/list").read())
                pg = next((x for x in targets if x.get("type") == "page"), None)
                if pg and pg.get("webSocketDebuggerUrl"):
                    ws_url = pg["webSocketDebuggerUrl"]
                    break
            except Exception:
                pass
            await asyncio.sleep(0.1)
        if not ws_url:
            raise RuntimeError("Chrome Headless CDP tidak merespons.")

        audio_cfg = spec.get("audio") or {"mode": "synth"}
        audio_mode = "file" if audio_override else audio_cfg.get("mode", "synth")
        wav_path: Path | None = None
        if audio_mode == "file":
            src = audio_override if audio_override else (base_dir / audio_cfg["file"]).resolve()
            wav_path = prepare_external_audio(src, total_sec, tmp_dir / "audio.wav", float(audio_cfg.get("volume", 0.85)))
        elif audio_mode == "synth":
            look_val = (spec.get("theme") or {}).get("cinemaLook") or "showcase"
            default_preset = "studio_showcase" if look_val == "showcase" else ("horror_drone" if look_val == "horror" else "cinematic_pad")
            score_preset = str(audio_cfg.get("scorePreset") or default_preset)
            wav_path = synth_ambient_wav(
                total_sec,
                trans_times,
                tmp_dir / "audio.wav",
                float(audio_cfg.get("volume", 0.85)),
                score_preset=score_preset,
            )

        async with Cdp(ws_url) as cdp:
            await cdp.call("Page.enable")
            await cdp.call("Emulation.setDeviceMetricsOverride", {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": False})
            await cdp.call("Page.navigate", {"url": f"http://127.0.0.1:{http_port}/"})

            for _ in range(200):
                res = await cdp.call("Runtime.evaluate", {"expression": "JSON.stringify({r:Boolean(window.__READY__),e:window.__ERROR__||null})", "returnByValue": True})
                raw_val = res.get("result", {}).get("value")
                if raw_val:
                    st = json.loads(raw_val)
                    if st["e"]:
                        raise RuntimeError(st["e"])
                    if st["r"]:
                        break
                await asyncio.sleep(0.05)

            out_path.parent.mkdir(parents=True, exist_ok=True)
            total_frames = max(1, int(round(total_sec * fps)))
            ff_log = tmp_dir / "ffmpeg.log"

            ff_cmd = ["ffmpeg", "-y", "-loglevel", "warning", "-f", "image2pipe", "-vcodec", "mjpeg", "-framerate", str(fps), "-i", "-"]
            if wav_path is not None:
                ff_cmd += ["-i", str(wav_path)]
            ff_cmd += [
                "-vf", "format=yuv420p",
                "-c:v", "libx264", "-preset", "medium", "-crf", str(crf),
                "-maxrate", "14M", "-bufsize", "28M",
                "-pix_fmt", "yuv420p", "-movflags", "+faststart",
            ]
            if wav_path is not None:
                ff_cmd += ["-c:a", "aac", "-b:a", "192k", "-shortest"]
            ff_cmd.append(str(out_path))

            t0 = time.perf_counter()
            with ff_log.open("wb") as lf:
                ff = subprocess.Popen(ff_cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=lf)
                try:
                    assert ff.stdin is not None
                    for idx in range(total_frames):
                        t = idx / fps
                        await cdp.call("Runtime.evaluate", {"expression": f"window.setVideoTime({t:.6f})", "returnByValue": True})
                        shot = await cdp.call("Page.captureScreenshot", {"format": "jpeg", "quality": 96})
                        ff.stdin.write(base64.b64decode(shot["data"]))
                        if not json_out and ((idx + 1) % 60 == 0 or idx + 1 == total_frames):
                            print(f"Render {idx + 1}/{total_frames} frame ({time.perf_counter() - t0:.1f}s)", flush=True)
                    ff.stdin.close()
                    rc = ff.wait()
                    if rc != 0:
                        raise RuntimeError(f"FFmpeg gagal ({rc}): {ff_log.read_text(encoding='utf-8', errors='replace')}")
                finally:
                    if ff.poll() is None:
                        ff.kill()

            elapsed = round(time.perf_counter() - t0, 2)
            return {
                "ok": True,
                "output": str(out_path),
                "width": width,
                "height": height,
                "fps": fps,
                "frames": total_frames,
                "duration_sec": round(total_sec, 2),
                "size_bytes": out_path.stat().st_size,
                "render_sec": elapsed,
            }
    finally:
        chrome.terminate()
        try:
            chrome.wait(timeout=4)
        except subprocess.TimeoutExpired:
            chrome.kill()
        srv.shutdown()
        shutil.rmtree(tmp_dir, ignore_errors=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="nmcGen Chrome CDP + FFmpeg MP4 Motion Renderer")
    parser.add_argument("--spec", required=True, type=Path, help="Path ke storyboard.json")
    parser.add_argument("--out", required=True, type=Path, help="Path output MP4")
    parser.add_argument("--audio", type=Path, default=None, help="Opsional: file audio eksternal (mp3/wav)")
    parser.add_argument("--crf", type=int, default=19, help="Kualitas H.264 CRF (default 19)")
    parser.add_argument("--cpu", action="store_true", help="Gunakan SwiftShader CPU jika GPU D3D11 bermasalah")
    parser.add_argument("--json", action="store_true", help="Cetak output JSON bersih di stdout")
    args = parser.parse_args()

    if not shutil.which("ffmpeg"):
        msg = {"ok": False, "error": "ffmpeg tidak ditemukan di PATH."}
        print(json.dumps(msg) if args.json else msg["error"], file=sys.stderr if not args.json else sys.stdout)
        sys.exit(1)

    try:
        info = asyncio.run(render_mp4(args.spec.resolve(), args.out.resolve(), args.audio.resolve() if args.audio else None, args.crf, args.cpu, args.json))
        if args.json:
            print(json.dumps(info))
        else:
            print(f"Selesai: {info['output']} ({info['width']}x{info['height']} @ {info['fps']}fps, {info['duration_sec']}s, {info['size_bytes']} byte dalam {info['render_sec']}s)")
    except Exception as exc:
        if args.json:
            print(json.dumps({"ok": False, "error": str(exc)}))
        else:
            print(f"Error: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
