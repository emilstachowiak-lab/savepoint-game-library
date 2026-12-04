import { sha256 } from './http.mjs';

export const coverKey = async url => `covers/${await sha256(url)}.img`;
