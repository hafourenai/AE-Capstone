export function parseCustomerRoute() {
  const path = window.location.pathname || '/';
  const params = new URLSearchParams(window.location.search || '');
  const token = params.get('t') || '';
  const match = path.match(/^\/(?:lacak|track)(?:\/([^/]+))?\/?$/i);
  if (match) {
    let reference = '';
    if (match[1]) {
      try { reference = decodeURIComponent(match[1]); } catch { reference = match[1]; }
    }
    return { mode: 'track', reference: reference.toUpperCase(), token };
  }
  return { mode: 'home', reference: '', token: '' };
}
