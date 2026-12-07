"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";

/**
 * Lightweight Three.js flowing contour wave backdrop used ONLY on Landing & Login
 * per PRD 6.4. Mirrors the flowing white contour waves on periwinkle indigo
 * from the design reference. Never loaded on the Exam Workspace.
 */
export function ContourWavesCanvas() {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    } catch {
      return;
    }

    const scene = new THREE.Scene();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    camera.position.set(0, 0, 14);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const group = new THREE.Group();
    scene.add(group);

    const lines: Array<{
      line: THREE.Line;
      basePoints: THREE.Vector3[];
      phase: number;
    }> = [];

    const createWaveCluster = (
      count: number,
      offsetX: number,
      offsetY: number,
      tilt: number
    ) => {
      for (let i = 0; i < count; i++) {
        const points: THREE.Vector3[] = [];
        const segments = 48;
        const spread = (i - count / 2) * 0.19;
        for (let j = 0; j <= segments; j++) {
          const t = (j / segments) * 15 - 7.5;
          const x = t + offsetX;
          const y =
            Math.sin(t * 0.52 + i * 0.11) * 1.1 +
            Math.cos(t * 0.27) * 0.65 +
            spread +
            offsetY +
            t * tilt;
          const z = Math.sin(i * 0.25 + t * 0.2) * 0.55;
          points.push(new THREE.Vector3(x, y, z));
        }

        const geometry = new THREE.BufferGeometry().setFromPoints(points);
        const material = new THREE.LineBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: Math.max(0.08, 0.28 - Math.abs(i - count / 2) * 0.015),
        });
        const line = new THREE.Line(geometry, material);
        group.add(line);
        lines.push({ line, basePoints: points, phase: i * 0.16 });
      }
    };

    createWaveCluster(14, 5.2, 4.3, -0.32);
    createWaveCluster(12, -5.4, -4.5, -0.28);

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    let frameId = 0;
    const clock = new THREE.Clock();

    const renderFrame = () => {
      if (document.hidden) {
        frameId = 0;
        return;
      }
      const elapsed = clock.getElapsedTime();
      if (!prefersReducedMotion) {
        for (const item of lines) {
          const pos = item.line.geometry.attributes
            .position as THREE.BufferAttribute;
          for (let j = 0; j < item.basePoints.length; j++) {
            const base = item.basePoints[j];
            const wave = Math.sin(elapsed * 0.42 + j * 0.11 + item.phase) * 0.15;
            pos.setY(j, base.y + wave);
          }
          pos.needsUpdate = true;
        }
      }
      renderer?.render(scene, camera);
      if (!prefersReducedMotion) {
        frameId = window.requestAnimationFrame(renderFrame);
      }
    };

    const onVisibilityChange = () => {
      if (!document.hidden && !prefersReducedMotion && frameId === 0) {
        frameId = window.requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();

    const onResize = () => {
      if (!container || !renderer) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (prefersReducedMotion) {
        renderer.render(scene, camera);
      }
    };

    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (frameId) window.cancelAnimationFrame(frameId);
      lines.forEach(({ line }) => {
        line.geometry.dispose();
        (line.material as THREE.Material).dispose();
      });
      renderer?.dispose();
      if (renderer?.domElement && container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#6877F6]"
    />
  );
}
