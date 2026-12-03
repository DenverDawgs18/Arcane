// Post-processing: bloom, plus a final pass with chromatic aberration (big hits only),
// vignette, a damage/shockwave colour flash and a touch of grain.

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { Quality } from '../settings';

const FinalShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uAberration: { value: 0 },
    uVignette: { value: 1.0 },
    uFlash: { value: 0 },
    uFlashColor: { value: new THREE.Color(1, 0.1, 0.2) },
    uTime: { value: 0 },
    uGrain: { value: 0.02 },
    uDesat: { value: 0 },
    uLost: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uAberration;
    uniform float uVignette;
    uniform float uFlash;
    uniform vec3 uFlashColor;
    uniform float uTime;
    uniform float uGrain;
    uniform float uDesat;
    uniform float uLost;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 c = vUv - 0.5;
      float r2 = dot(c, c);
      vec2 off = c * uAberration * (0.4 + r2 * 2.0);
      vec3 col;
      col.r = texture2D(tDiffuse, vUv + off).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - off).b;
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col, vec3(lum), clamp(uDesat + uLost * 0.45, 0.0, 1.0));
      float vig = smoothstep(0.95, 0.2, r2 * (1.6 + uLost * 1.2) * uVignette);
      col *= mix(0.25, 1.0, vig);
      // edge-weighted colour flash (damage = red, shockwave = white-violet)
      col = mix(col, col * 0.6 + uFlashColor * 0.5, uFlash * clamp(0.15 + r2 * 2.4, 0.0, 1.0));
      col += (hash(vUv * 900.0 + uTime) - 0.5) * uGrain;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class PostFX {
  readonly composer: EffectComposer;
  readonly bloom: UnrealBloomPass;
  readonly final: ShaderPass;
  private enabled = true;

  constructor(private renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const size = renderer.getSize(new THREE.Vector2());
    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.6, 0.45, 0.55);
    this.composer.addPass(this.bloom);
    this.final = new ShaderPass(FinalShader);
    this.composer.addPass(this.final);
    this.composer.addPass(new OutputPass());
  }

  setQuality(q: Quality): void {
    this.bloom.enabled = q !== 'low';
    this.bloom.strength = q === 'high' ? 0.6 : 0.5;
    this.enabled = true;
  }

  setSize(w: number, h: number): void {
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w / 2, h / 2);
  }

  get u() {
    return this.final.uniforms as unknown as typeof FinalShader.uniforms;
  }

  render(dt: number): void {
    if (!this.enabled) return;
    this.composer.render(dt);
  }

  get gl(): THREE.WebGLRenderer {
    return this.renderer;
  }
}
