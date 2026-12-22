// Cape selection menu: "No cape", "Upload your own", and (after Load capes) a grid of every
// official cape with previews. Capes that can't be downloaded are hidden.
// Official capes are the app's only online feature, so nothing is fetched until you press Load capes.
import { fetchCapeCatalog, drawCapeThumb } from './cape.js';
import { loadImage } from './skin.js';
import { t } from './i18n.js';

export class CapePicker {
  constructor(app) {
    this.app = app;
    this.el = document.getElementById('cape-picker');
    this.el.innerHTML = `
      <div class="fe-head"><b>🧥 ${t('Capes')}</b><span class="fe-sub">${t('click one to wear it')}</span><button class="fe-x" title="${t('Close')}">✕</button></div>
      <input class="cp-search" type="search" placeholder="${t('Search capes…')}" aria-label="${t('Search capes')}">
      <div class="cp-grid"></div>
      <p class="fe-hint cp-status" role="status">${t("Official capes are downloaded from Mojang's servers (the app's only online feature). Uploaded capes work offline.")}</p>
      <button class="cp-load" type="button">${t('Load capes')}</button>`;
    this.grid = this.el.querySelector('.cp-grid');
    this.statusEl = this.el.querySelector('.cp-status');
    this.loadBtn = this.el.querySelector('.cp-load');
    this.loadBtn.onclick = () => this.load(this.loaded);
    this.el.querySelector('.fe-x').onclick = () => this.toggle(false);
    this.el.querySelector('.cp-search').oninput = (e) => this.filter(e.target.value);
    this.loaded = false;
    this.reset();
  }

  toggle(show = this.el.style.display !== 'block') {
    this.el.style.display = show ? 'block' : 'none';
  }

  tile(label, sub, onClick, id) {
    const b = document.createElement('button');
    b.className = 'cp-tile';
    b.dataset.id = id;
    b.dataset.search = `${label} ${sub}`.toLowerCase();
    b.title = sub ? `${label} · ${sub}` : label;
    // Names can come from a third-party API: textContent, never innerHTML.
    const c = Object.assign(document.createElement('canvas'), { width: 40, height: 64 });
    b.append(c, Object.assign(document.createElement('span'), { textContent: label }));
    b.onclick = onClick;
    this.grid.append(b);
    return b;
  }

  /** Just the offline tiles: No cape and Upload your own. */
  reset() {
    this.grid.innerHTML = '';
    const none = this.tile(t('No cape'), '', () => this.app.removeCape(), 'none');
    none.querySelector('canvas').replaceWith(Object.assign(document.createElement('div'), { className: 'cp-icon', textContent: '∅' }));
    const up = this.tile(t('Upload your own'), '64×32 PNG', () => this.app.pickCapeFile(), 'custom');
    up.querySelector('canvas').replaceWith(Object.assign(document.createElement('div'), { className: 'cp-icon', textContent: '📁' }));
    this.refresh();
  }

  /** refresh (Reload capes): the server forgets past failures and fetches the cape list again. */
  async load(refresh = false) {
    this.loadBtn.disabled = true;
    this.statusEl.textContent = t('Loading capes…');
    this.reset();
    let catalog;
    try { catalog = await fetchCapeCatalog(refresh); }
    catch (e) { this.statusEl.textContent = e.message; this.loadBtn.disabled = false; return; }
    // Offline: only capes already downloaded are shown, so nothing waits on the network.
    const offline = catalog.offline;
    const list = offline ? catalog.capes.filter((c) => c.cached) : catalog.capes;
    let ok = 0, failed = 0;
    await Promise.all(list.map(async (entry) => {
      const b = this.tile(entry.name, entry.group || '', () => this.app.useOfficialCape(entry), entry.hash);
      b.disabled = true;
      try {
        drawCapeThumb(await loadImage(`/api/cape/${entry.hash}`), b.querySelector('canvas'));
        b.disabled = false; ok++;
      } catch {
        b.remove(); failed++;   // wrong/retired hash or offline
      }
    }));
    this.loaded = true;
    this.loadBtn.textContent = t('Reload capes');
    this.loadBtn.disabled = false;
    this.statusEl.textContent = offline
      ? (!ok ? t('No internet connection. Official capes need the internet; uploaded capes work offline.')
        : ok === 1 ? t('No internet connection: showing 1 saved cape. Official capes need the internet; uploaded capes work offline.')
          : t('No internet connection: showing {n} saved capes. Official capes need the internet; uploaded capes work offline.', { n: ok }))
      : ok
        ? `${failed ? t("{n} official capes ({failed} couldn't be downloaded).", { n: ok, failed }) : t('{n} official capes.', { n: ok })} ${t("Downloaded from Mojang's servers and saved for offline use.")}`
        : t('Could not download any capes. Is this PC online? You can still upload your own.');
    this.filter(this.el.querySelector('.cp-search').value);
    this.refresh();
  }

  filter(q) {
    q = q.trim().toLowerCase();
    for (const b of this.grid.children) b.style.display = !q || b.dataset.search.includes(q) ? '' : 'none';
  }

  /** Highlight the cape that's being worn. */
  refresh() {
    const id = this.app.settings.cape.id;
    for (const b of this.grid.children) b.classList.toggle('on', b.dataset.id === id);
  }
}
