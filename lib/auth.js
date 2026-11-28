import http from 'k6/http';
import { BASE_URL, SETUP_CREDENTIALS } from '../config/env.js';

// Setup memakai akun khusus agar tidak mengambil akun yang dibebani skenario login.
export function getSetupToken() {
  const response = http.post(
    `${BASE_URL}/login`,
    JSON.stringify(SETUP_CREDENTIALS),
    {
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      tags: { endpoint: 'setup-login', phase: 'setup' },
    },
  );
  if (response.status !== 200 && response.status !== 201) return null;
  try {
    const body = response.json();
    return body?.result?.token || body?.token || null;
  } catch (e) {
    return null;
  }
}
