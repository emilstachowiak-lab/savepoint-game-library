import { sha256 } from './http.mjs';

// Games with the same stored URL share one R2 object. Cleanup must use the exact same URL.
export const coverKey = async url => `covers/${await sha256(url)}.img`;
