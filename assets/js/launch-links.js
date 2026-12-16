/* Keep only UI deep links when entering through the decoy launch page. */
(function (root) {
  'use strict';
  if (!root.document || !root.location || !root.document.querySelectorAll) return;
  const allowed = ['general','gaming','cloaking','proxy','info','debug','backup','updates','workspace'];
  const source = new URLSearchParams(root.location.search);
  root.document.querySelectorAll('a[href="/?launch=1"]').forEach(link => {
    const query = new URLSearchParams({launch:'1'});
    const settings = source.get('settings');
    if (settings === '1' || allowed.includes(settings)) {
      query.set('settings',settings);
      if (allowed.includes(source.get('section'))) query.set('section',source.get('section'));
    }
    link.setAttribute('href','/?'+query.toString());
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
