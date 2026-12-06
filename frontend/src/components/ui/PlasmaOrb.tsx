"use client";

import React, { useEffect, useRef, useState } from "react";
import { Mesh, Program, Renderer, Triangle, Vec3 } from "ogl";

interface PlasmaOrbProps {
  hue?: number;
  hoverIntensity?: number;
  rotateOnHover?: boolean;
  forceHoverState?: boolean;
  backgroundColor?: string;
  className?: string;
}

function hexToVec3(color: string) {
  if (color.startsWith("#") && color.length >= 7) {
    const r = parseInt(color.slice(1, 3), 16) / 255;
    const g = parseInt(color.slice(3, 5), 16) / 255;
    const b = parseInt(color.slice(5, 7), 16) / 255;
    return new Vec3(r, g, b);
  }
  return new Vec3(0.02, 0.03, 0.05);
}

/**
 * Adapted from React Bits Orb (WebGL OGL liquid plasma ring shader).
 * Default hue=30 shifts purple-blue base into XingShu Optical Sapphire × Cyan.
 */
export function PlasmaOrb({
  hue = 32,
  hoverIntensity = 0.25,
  rotateOnHover = true,
  forceHoverState = false,
  backgroundColor = "#05070D",
  className = "",
}: PlasmaOrbProps) {
  const ctnRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setFallback(true);
      return;
    }
    const container = ctnRef.current;
    if (!container) return;

    let rafId = 0;
    try {
      const renderer = new Renderer({ alpha: true, premultipliedAlpha: false });
      const gl = renderer.gl;
      if (!gl) {
        setFallback(true);
        return;
      }
      gl.clearColor(0, 0, 0, 0);
      while (container.firstChild) container.removeChild(container.firstChild);
      container.appendChild(gl.canvas);

      const vert = `
        precision highp float;
        attribute vec2 position;
        attribute vec2 uv;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position, 0.0, 1.0);
        }
      `;

      const frag = `
        precision highp float;
        uniform float iTime;
        uniform vec3 iResolution;
        uniform float hue;
        uniform float hover;
        uniform float rot;
        uniform float hoverIntensity;
        uniform vec3 backgroundColor;
        varying vec2 vUv;

        vec3 rgb2yiq(vec3 c) {
          float y = dot(c, vec3(0.299, 0.587, 0.114));
          float i = dot(c, vec3(0.596, -0.274, -0.322));
          float q = dot(c, vec3(0.211, -0.523, 0.312));
          return vec3(y, i, q);
        }
        vec3 yiq2rgb(vec3 c) {
          float r = c.x + 0.956 * c.y + 0.621 * c.z;
          float g = c.x - 0.272 * c.y - 0.647 * c.z;
          float b = c.x - 1.106 * c.y + 1.703 * c.z;
          return vec3(r, g, b);
        }
        vec3 adjustHue(vec3 color, float hueDeg) {
          float hueRad = hueDeg * 3.14159265 / 180.0;
          vec3 yiq = rgb2yiq(color);
          float cosA = cos(hueRad);
          float sinA = sin(hueRad);
          return yiq2rgb(vec3(yiq.x, yiq.y * cosA - yiq.z * sinA, yiq.y * sinA + yiq.z * cosA));
        }
        vec3 hash33(vec3 p3) {
          p3 = fract(p3 * vec3(0.1031, 0.11369, 0.13787));
          p3 += dot(p3, p3.yxz + 19.19);
          return -1.0 + 2.0 * fract(vec3(p3.x + p3.y, p3.x + p3.z, p3.y + p3.z) * p3.zyx);
        }
        float snoise3(vec3 p) {
          const float K1 = 0.333333333;
          const float K2 = 0.166666667;
          vec3 i = floor(p + (p.x + p.y + p.z) * K1);
          vec3 d0 = p - (i - (i.x + i.y + i.z) * K2);
          vec3 e = step(vec3(0.0), d0 - d0.yzx);
          vec3 i1 = e * (1.0 - e.zxy);
          vec3 i2 = 1.0 - e.zxy * (1.0 - e);
          vec3 d1 = d0 - (i1 - K2);
          vec3 d2 = d0 - (i2 - K1);
          vec3 d3 = d0 - 0.5;
          vec4 h = max(0.6 - vec4(dot(d0, d0), dot(d1, d1), dot(d2, d2), dot(d3, d3)), 0.0);
          vec4 n = h * h * h * h * vec4(
            dot(d0, hash33(i)),
            dot(d1, hash33(i + i1)),
            dot(d2, hash33(i + i2)),
            dot(d3, hash33(i + 1.0))
          );
          return dot(vec4(31.316), n);
        }
        vec4 extractAlpha(vec3 colorIn) {
          float a = max(max(colorIn.r, colorIn.g), colorIn.b);
          return vec4(colorIn.rgb / (a + 1e-5), a);
        }

        // Sapphire -> Ice-Cyan -> Deep Cobalt
        const vec3 baseColor1 = vec3(0.22, 0.74, 0.97);
        const vec3 baseColor2 = vec3(0.23, 0.51, 0.96);
        const vec3 baseColor3 = vec3(0.05, 0.12, 0.38);
        const float innerRadius = 0.62;
        const float noiseScale = 0.68;

        float light1(float intensity, float attenuation, float dist) {
          return intensity / (1.0 + dist * attenuation);
        }
        float light2(float intensity, float attenuation, float dist) {
          return intensity / (1.0 + dist * dist * attenuation);
        }

        vec4 draw(vec2 uv) {
          vec3 color1 = adjustHue(baseColor1, hue);
          vec3 color2 = adjustHue(baseColor2, hue);
          vec3 color3 = adjustHue(baseColor3, hue);
          float ang = atan(uv.y, uv.x);
          float len = length(uv);
          float invLen = len > 0.0 ? 1.0 / len : 0.0;
          float n0 = snoise3(vec3(uv * noiseScale, iTime * 0.45)) * 0.5 + 0.5;
          float r0 = mix(mix(innerRadius, 1.0, 0.4), mix(innerRadius, 1.0, 0.6), n0);
          float d0 = distance(uv, (r0 * invLen) * uv);
          float v0 = light1(1.0, 10.0, d0);
          v0 *= smoothstep(r0 * 1.05, r0, len);
          v0 *= smoothstep(r0 * 0.8, r0 * 0.95, len);
          float cl = cos(ang + iTime * 1.8) * 0.5 + 0.5;
          float a = iTime * -0.9;
          vec2 pos = vec2(cos(a), sin(a)) * r0;
          float d = distance(uv, pos);
          float v1 = light2(1.45, 5.0, d) * light1(1.0, 48.0, d0);
          float v2 = smoothstep(1.0, mix(innerRadius, 1.0, n0 * 0.5), len);
          float v3 = smoothstep(innerRadius, mix(innerRadius, 1.0, 0.5), len);
          vec3 colBase = mix(color1, color2, cl);
          vec3 darkCol = clamp((mix(color3, colBase, v0) + v1) * v2 * v3, 0.0, 1.0);
          return extractAlpha(darkCol);
        }

        void main() {
          vec2 fragCoord = vUv * iResolution.xy;
          vec2 center = iResolution.xy * 0.5;
          float size = min(iResolution.x, iResolution.y);
          vec2 uv = (fragCoord - center) / max(size, 1.0) * 2.0;
          float s = sin(rot);
          float c = cos(rot);
          uv = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y);
          uv.x += hover * hoverIntensity * 0.1 * sin(uv.y * 10.0 + iTime);
          uv.y += hover * hoverIntensity * 0.1 * sin(uv.x * 10.0 + iTime);
          vec4 col = draw(uv);
          gl_FragColor = vec4(col.rgb * col.a, col.a);
        }
      `;

      const geometry = new Triangle(gl);
      const program = new Program(gl, {
        vertex: vert,
        fragment: frag,
        uniforms: {
          iTime: { value: 0 },
          iResolution: { value: new Vec3(300, 300, 1) },
          hue: { value: hue },
          hover: { value: 0 },
          rot: { value: 0 },
          hoverIntensity: { value: hoverIntensity },
          backgroundColor: { value: hexToVec3(backgroundColor) },
        },
      });
      const mesh = new Mesh(gl, { geometry, program });

      const resize = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const w = Math.max(container.clientWidth, 1);
        const h = Math.max(container.clientHeight, 1);
        renderer.setSize(w * dpr, h * dpr);
        gl.canvas.style.width = `${w}px`;
        gl.canvas.style.height = `${h}px`;
        program.uniforms.iResolution.value.set(gl.canvas.width, gl.canvas.height, gl.canvas.width / gl.canvas.height);
      };
      window.addEventListener("resize", resize);
      resize();

      let targetHover = 0;
      let lastTime = 0;
      let currentRot = 0;

      const onMove = () => {
        targetHover = 1;
      };
      const onLeave = () => {
        targetHover = 0;
      };
      container.addEventListener("mousemove", onMove);
      container.addEventListener("mouseleave", onLeave);

      const update = (t: number) => {
        rafId = requestAnimationFrame(update);
        const dt = Math.min((t - lastTime) * 0.001, 0.05);
        lastTime = t;
        program.uniforms.iTime.value = t * 0.001;
        const effHover = forceHoverState ? 1 : targetHover;
        program.uniforms.hover.value += (effHover - program.uniforms.hover.value) * 0.08;
        if (rotateOnHover && effHover > 0.5) currentRot += dt * 0.35;
        program.uniforms.rot.value = currentRot;
        renderer.render({ scene: mesh });
      };
      rafId = requestAnimationFrame(update);

      return () => {
        cancelAnimationFrame(rafId);
        window.removeEventListener("resize", resize);
        container.removeEventListener("mousemove", onMove);
        container.removeEventListener("mouseleave", onLeave);
        try {
          gl.getExtension("WEBGL_lose_context")?.loseContext();
          if (gl.canvas.parentNode === container) container.removeChild(gl.canvas);
        } catch {
          // ignore
        }
      };
    } catch {
      setFallback(true);
    }
  }, [hue, hoverIntensity, rotateOnHover, forceHoverState, backgroundColor]);

  if (fallback) {
    return (
      <div
        className={`relative rounded-full ${className}`}
        aria-hidden="true"
        style={{
          background:
            "radial-gradient(circle at 50% 50%, transparent 48%, rgba(56, 189, 248, 0.42) 60%, rgba(59, 130, 246, 0.16) 72%, transparent 82%)",
        }}
      />
    );
  }

  return <div ref={ctnRef} className={`relative h-full w-full ${className}`} aria-hidden="true" />;
}
