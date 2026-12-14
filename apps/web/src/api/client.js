export const API = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001/api/v1';

export const request = async (path, options = {}) => {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const error = new Error(payload.message || payload.error || `Permintaan gagal (${response.status})`);
    error.status = response.status;
    error.code = payload.error;
    error.payload = payload;
    throw error;
  }
  return response.status === 204 ? null : response.json();
};
