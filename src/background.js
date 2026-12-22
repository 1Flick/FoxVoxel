// Background image / video behind the 3D view. The file is kept in IndexedDB
// (photos and videos are too big for localStorage) so it survives reloads.
import { t } from './i18n.js';

const DB = 'mcvt', STORE = 'files', KEY = 'background';

function db() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function tx(mode, fn) {   // recorder.js keeps recordings here too
  const d = await db();
  return new Promise((resolve, reject) => {
    const tr = d.transaction(STORE, mode);
    const req = fn(tr.objectStore(STORE));
    tr.oncomplete = () => { resolve(req?.result); d.close(); };
    tr.onerror = () => { reject(tr.error); d.close(); };
    // Running out of space aborts the transaction when it commits, with no error event: without this the save never ends.
    tr.onabort = () => { reject(tr.error || new DOMException(t('The storage is full'), 'QuotaExceededError')); d.close(); };
  });
}
export const loadBackgroundFile = () => tx('readonly', (s) => s.get(KEY)).catch(() => null);
export const saveBackgroundFile = (blob) => tx('readwrite', (s) => s.put(blob, KEY));
export const clearBackgroundFile = () => tx('readwrite', (s) => s.delete(KEY));

/** Owns the #bg element: shows an image or a looping video with fit/blur/dim. */
export class Background {
  constructor(el) {
    this.el = el;
    this.img = document.createElement('div');
    this.img.className = 'bg-img';
    this.video = document.createElement('video');
    Object.assign(this.video, { muted: true, loop: true, playsInline: true, autoplay: true });
    this.el.append(this.img, this.video);
    this.url = null;        // object URL of the stored file
    this.isVideo = false;
    this.blob = null;
  }

  /** Use a File/Blob (stored for next time unless store = false). */
  async setFile(blob, store = true) {
    if (!/^(image|video)\//.test(blob.type)) throw new Error(t('That file is not an image or video'));
    if (store) await saveBackgroundFile(blob);
    this.blob = blob;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(blob);
    this.isVideo = blob.type.startsWith('video/');
    this.pic = this.isVideo ? null : Object.assign(new Image(), { src: this.url });   // for drawTo (the page shows it as CSS)
  }

  async clearFile() {
    await clearBackgroundFile().catch(() => {});
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null; this.blob = null; this.isVideo = false; this.pic = null;
  }

  /** Resolves once drawTo has a picture to draw (the image decoded, or the video's first frame). */
  async ready() {
    if (this.pic) return this.pic.decode().catch(() => {});
    const v = this.video;
    if (v.readyState < 2) await new Promise((r) => { v.addEventListener('loadeddata', r, { once: true }); setTimeout(r, 3000); });
  }

  /**
   * Paint the background as the page shows it (fit, blur, darken, colour around it) on a w×h 2D context: recorded
   * videos (recorder.js) put it under the 3D view, which is see-through over a background image. k: export pixels per
   * window pixel, so original-size and tiled pictures and the blur keep their size next to the model.
   */
  drawTo(ctx, w, h, sc, k = 1) {
    const src = this.isVideo ? this.video : this.pic;
    const iw = src?.videoWidth || src?.naturalWidth, ih = src?.videoHeight || src?.naturalHeight;
    ctx.save();
    ctx.fillStyle = sc.bgColor;
    ctx.fillRect(0, 0, w, h);
    if (iw && ih) {
      ctx.filter = `blur(${sc.bgBlur * k}px) brightness(${1 - sc.bgDim})`;
      const over = sc.bgBlur > 0 ? 1 + sc.bgBlur / 200 + 0.02 : 1;   // the same overscan as apply()
      ctx.translate(w / 2, h / 2); ctx.scale(over, over); ctx.translate(-w / 2, -h / 2);
      const fit = this.isVideo && sc.bgFit === 'tile' ? 'cover' : sc.bgFit;   // apply() shows a tiled video as cover
      if (fit === 'tile') {
        const tw = iw * k, th = ih * k, p = ctx.createPattern(src, 'repeat');
        p.setTransform(new DOMMatrix().translate((w - tw) / 2, (h - th) / 2).scale(k));   // tiles from the middle, like background-position: center
        ctx.fillStyle = p;
        ctx.fillRect(0, 0, w, h);
      } else {
        const sx = w / iw, sy = h / ih;
        const [dw, dh] = fit === 'stretch' ? [w, h] : fit === 'center' ? [iw * k, ih * k]
          : (() => { const s = fit === 'contain' ? Math.min(sx, sy) : Math.max(sx, sy); return [iw * s, ih * s]; })();
        ctx.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
      }
    }
    ctx.restore();
  }

  /** Has something to show? (Offline app: only stored files; an old bgUrl setting is ignored.) */
  hasSource() { return !!this.url; }

  apply(sc) {
    const on = sc.background === 'image';
    this.el.style.display = on ? 'block' : 'none';
    if (!on) { this.video.pause(); return; }
    const src = this.url;
    const video = this.isVideo;
    const fit = sc.bgFit;
    const filter = `blur(${sc.bgBlur}px) brightness(${1 - sc.bgDim})`;
    // Blur pulls in the transparent edge, so overscan slightly when blurred.
    const transform = sc.bgBlur > 0 ? `scale(${1 + sc.bgBlur / 200 + 0.02})` : '';

    this.img.style.display = video ? 'none' : 'block';
    this.video.style.display = video ? 'block' : 'none';
    if (video) {
      if (this.video.src !== src) this.video.src = src;
      this.video.play().catch(() => {});
      Object.assign(this.video.style, {
        objectFit: { cover: 'cover', contain: 'contain', stretch: 'fill', center: 'none', tile: 'cover' }[fit],
        filter, transform,
      });
    } else {
      this.video.pause();
      Object.assign(this.img.style, {
        backgroundImage: src ? `url("${src.replace(/"/g, '%22')}")` : 'none',
        backgroundSize: { cover: 'cover', contain: 'contain', stretch: '100% 100%', center: 'auto', tile: 'auto' }[fit],
        backgroundRepeat: fit === 'tile' ? 'repeat' : 'no-repeat',
        backgroundPosition: 'center',
        backgroundColor: sc.bgColor,
        filter, transform,
      });
    }
    this.el.style.backgroundColor = sc.bgColor;   // shows around "fit"/"center" images
  }
}
