/**
 * @module lutFilter.js
 * Custom non-destructive Fabric.js filter applying 256-entry per-channel LUTs
 * (for Levels and Curves) with WebGL GPU acceleration and Canvas 2D fallback.
 */

import { filters } from 'fabric';
import {
  createIdentityLut,
  isIdentityLut,
  applyLutsToImageData,
} from './lutEngine.js';

const LUT_FRAGMENT_SOURCE = `
  precision highp float;
  uniform sampler2D uTexture;
  uniform sampler2D uLut;
  varying vec2 vTexCoord;
  void main() {
    vec4 color = texture2D(uTexture, vTexCoord);
    float r = texture2D(uLut, vec2((clamp(color.r, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5)).r;
    float g = texture2D(uLut, vec2((clamp(color.g, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5)).g;
    float b = texture2D(uLut, vec2((clamp(color.b, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5)).b;
    gl_FragColor = vec4(r, g, b, color.a);
  }
`;

export class CurvesLevelsLutFilter extends filters.BaseFilter {
  static type = 'CurvesLevelsLut';
  static uniformLocations = ['uLut'];

  constructor(options = {}) {
    super(options);
    this.rLut = options.rLut instanceof Uint8Array ? options.rLut : createIdentityLut();
    this.gLut = options.gLut instanceof Uint8Array ? options.gLut : createIdentityLut();
    this.bLut = options.bLut instanceof Uint8Array ? options.bLut : createIdentityLut();
    this._lutTex = null;
    this._lutGl = null;
  }

  getFragmentSource() {
    return LUT_FRAGMENT_SOURCE;
  }

  isNeutralState() {
    return isIdentityLut(this.rLut) && isIdentityLut(this.gLut) && isIdentityLut(this.bLut);
  }

  /**
   * Canvas 2D fallback: maps RGB channels through the 256-entry LUTs.
   * @param {import('fabric').T2DPipelineState} options
   */
  applyTo2d(options) {
    if (!options?.imageData) return;
    applyLutsToImageData(options.imageData, {
      r: this.rLut,
      g: this.gLut,
      b: this.bLut,
    });
  }

  /**
   * WebGL path: uploads a 256x1 RGBA LUT texture to TEXTURE1 and renders.
   * @param {import('fabric').TWebGLPipelineState} options
   */
  applyToWebGL(options) {
    const gl = options.context;
    const texture = this._ensureLutTexture(gl);
    this.bindAdditionalTexture(gl, texture, gl.TEXTURE1);
    super.applyToWebGL(options);
    this.unbindAdditionalTexture(gl, gl.TEXTURE1);
  }

  sendUniformData(gl, uniformLocations) {
    gl.uniform1i(uniformLocations.uLut, 1);
  }

  _ensureLutTexture(gl) {
    if (!this._lutTex || this._lutGl !== gl) {
      this._lutTex = gl.createTexture();
      this._lutGl = gl;
    }

    const rgba = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      const idx = i * 4;
      rgba[idx] = this.rLut[i];
      rgba[idx + 1] = this.gLut[i];
      rgba[idx + 2] = this.bLut[i];
      rgba[idx + 3] = 255;
    }

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this._lutTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      256,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      rgba
    );
    gl.activeTexture(gl.TEXTURE0);

    return this._lutTex;
  }

  toObject() {
    return {
      ...super.toObject(),
      rLut: Array.from(this.rLut),
      gLut: Array.from(this.gLut),
      bLut: Array.from(this.bLut),
    };
  }
}
