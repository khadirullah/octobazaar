// Reads the claims inside a login token so the app knows who is logged in.
// The browser never checks the signature. Every service does that itself.

function decodeBase64Url(text) {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  // atob gives one character per byte. This turns the UTF-8 bytes back into text,
  // so a name written in Hindi or Tamil comes out right.
  const percentEncoded = Array.from(binary, (char) => `%${char.charCodeAt(0).toString(16).padStart(2, '0')}`).join('');
  return decodeURIComponent(percentEncoded);
}

// Returns the logged-in user from a token, or null when the token is
// missing, broken or past its expiry time.
export function userFromToken(token, nowSeconds = Date.now() / 1000) {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  let claims;
  try {
    claims = JSON.parse(decodeBase64Url(parts[1]));
  } catch {
    return null;
  }

  if (typeof claims.exp === 'number' && claims.exp <= nowSeconds) return null;

  return {
    id: String(claims.sub),
    email: claims.email,
    name: claims.name,
    role: claims.role,
    emailVerified: claims.emailVerified === true,
    expiresAt: claims.exp,
  };
}
