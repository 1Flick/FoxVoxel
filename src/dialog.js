// The app's own confirm box. Never use the browser's confirm/alert/prompt: they look out of place
// (and Electron has no prompt). Resolves true for the OK button; Cancel or Esc resolve false.
import { t } from './i18n.js';

export function ask(message, { ok = t('OK'), danger = false } = {}) {
  const d = document.createElement('dialog');
  d.className = 'ask';
  d.innerHTML = '<form method="dialog"><p></p><div><button value=""></button><button value="ok"></button></div></form>';
  d.querySelector('button').textContent = t('Cancel');
  d.querySelector('p').textContent = message;
  const yes = d.querySelectorAll('button')[1];
  yes.textContent = ok;
  yes.classList.toggle('danger', danger);
  document.body.append(d);
  d.showModal();   // focuses Cancel first, so Enter never deletes by accident
  return new Promise((resolve) => d.addEventListener('close', () => { d.remove(); resolve(d.returnValue === 'ok'); }, { once: true }));
}
