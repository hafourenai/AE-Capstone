export function parseCustomerRoute() {
  const path = window.location.pathname || '/';
  const params = new URLSearchParams(window.location.search || '');
  const token = params.get('t') || '';
  const match = path.match(/^\/lacak(?:\/([^/]+))?\/?$/i);
  if (match) {
    let refCode = '';
    if (match[1]) {
      try { refCode = decodeURIComponent(match[1]); } catch { refCode = match[1]; }
    }
    return { mode: 'track', reference: refCode.toUpperCase(), token };
  }
  return { mode: 'home', reference: '', token: '' };
}
