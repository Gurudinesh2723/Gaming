/* Theme before the first paint (see src/lib/theme.ts). A same origin file, not an inline script, so the Content Security
   Policy (script-src 'self') allows it.
   1. Colour palette for the whole site: Teal Ocean (default) or the saved Arctic Ice.
   2. Dashboard light mode: only signed in, only on dashboard routes. */
try {
  var t = localStorage.getItem('proxplay.theme') === 'arctic' ? 'arctic' : 'teal';
  document.documentElement.setAttribute('data-theme', t);
  if (t === 'arctic') { var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', '#04121D'); }
} catch (e) { document.documentElement.setAttribute('data-theme', 'teal'); }
try {
  if (localStorage.getItem('sax-dash-theme') === 'light' && localStorage.getItem('vortrix.token') &&
      /^\/(admin|dashboard|wallet|play|watch|tournaments|championships|leaderboards|games|agents|connect|docs)(\/|$)/.test(location.pathname)) {
    document.documentElement.setAttribute('data-dash-theme', 'light');
  }
} catch (e) {}
