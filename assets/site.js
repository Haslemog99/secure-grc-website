/* Analytics bootstrap (external so the strict CSP works), CTA tracking and mobile navigation. */
window.dataLayer = window.dataLayer || [];
function gtag() { dataLayer.push(arguments); }
gtag('js', new Date());
gtag('config', 'G-DWRF8C5HWB');
window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };

document.querySelectorAll('[data-cta]').forEach(function (link) {
  link.addEventListener('click', function () {
    gtag('event', 'cta_click', { source: link.dataset.cta });
  });
});

(function () {
  var header = document.querySelector('.site-header');
  var toggle = document.querySelector('.nav-toggle');
  if (!header || !toggle) return;

  function setOpen(open) {
    header.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
  }
  toggle.addEventListener('click', function () { setOpen(!header.classList.contains('open')); });
  header.querySelectorAll('.site-nav a').forEach(function (link) {
    link.addEventListener('click', function () { setOpen(false); });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && header.classList.contains('open')) {
      setOpen(false);
      toggle.focus();
    }
  });
})();
