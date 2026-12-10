/**
 * Mode hors ligne : garde sur l'appareil une copie complète de la version publiée (toujours chiffrée) et la sert
 * sans réseau. build_public.mjs remplace les deux valeurs ci-dessous et écrit le résultat dans site/sw.js.
 * Une version est gardée en entier ou pas du tout : l'empreinte de chaque fichier est vérifiée avant de remplacer
 * l'ancienne copie, pour ne jamais mélanger deux versions.
 */

/** Préfixe propre à l'app : les caches sont partagés avec les autres apps du même domaine (ne pas y toucher). */
const CACHE_PREFIX = 'storyboard-noob-offline-';
const CACHE_NAME = `${CACHE_PREFIX}${'764384a9f77ddda5'}`;
/** Chemin du fichier (depuis le dossier de l'app) → empreinte SHA-256 en hexadécimal. */
const OFFLINE_FILES = {
  "index.html": "45e5a4e70a0f16dcadeb283cdfad44036ef4f23ec6f46249606bc872f717c575",
  "app.enc": "3cb6de115a8e184ce9119a0ff2149b3cc9fbea6738f922a62344af93ea13cda8",
  "app.enc.json": "c69d0aae74c004116b4677b60d49b0913bc95343b37b89606df8a9b570243cf7",
  "manifest.webmanifest": "cb7a13952a0eefeb4b7a3b17bf37905119f161fee2e76b86eec1a22686a73d0f",
  "icons/icon-180.png": "45a60c374101e1ae27e1c1483401b7cf8ce7b60931f9a4b34a16f9bbaa2bde1d",
  "icons/icon-192.png": "f83657557f83f1609e395f6ae697efa15db5de147f8874fec95026af56eb9bbe",
  "icons/icon-512.png": "d4d836413396915b761d3a3a72bd04b40db3b6ac3409409b59c1ae77a9e967fb"
};

/**
 * Empreinte SHA-256 d'octets, en hexadécimal.
 * @param {ArrayBuffer} bytes
 * @returns {Promise<string>}
 */
async function computeFingerprint(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map((byteValue) => byteValue.toString(16).padStart(2, '0')).join('');
}

/**
 * Télécharge un fichier de cette version, sans passer par le cache du navigateur, et vérifie son empreinte.
 * @param {string} filePath
 * @param {string} expectedFingerprint
 * @returns {Promise<{fileUrl: string, response: Response}>}
 */
async function downloadVerifiedFile(filePath, expectedFingerprint) {
  const fileUrl = new URL(filePath, self.registration.scope).href;
  const response = await fetch(fileUrl, { cache: 'reload' });
  if (!response.ok) throw new Error(`[downloadVerifiedFile] ${filePath} : ${response.status}`);
  const fingerprint = await computeFingerprint(await response.clone().arrayBuffer());
  if (fingerprint !== expectedFingerprint) throw new Error(`[downloadVerifiedFile] ${filePath} : autre version`);
  return { fileUrl, response };
}

/** Télécharge toute la version, puis seulement ensuite l'enregistre. Un échec laisse l'ancienne copie en place. */
async function installOfflineCopy() {
  const downloads = Object.entries(OFFLINE_FILES).map(([filePath, fingerprint]) => downloadVerifiedFile(filePath, fingerprint));
  const files = await Promise.all(downloads);
  const cache = await caches.open(CACHE_NAME);
  await Promise.all(files.map(({ fileUrl, response }) => cache.put(fileUrl, response)));
  await self.skipWaiting();
}

/** Supprime les copies des anciennes versions de cette app et prend en charge les pages ouvertes. */
async function activateOfflineCopy() {
  const cacheNames = await caches.keys();
  const oldCacheNames = cacheNames.filter((cacheName) => cacheName.startsWith(CACHE_PREFIX) && cacheName !== CACHE_NAME);
  await Promise.all(oldCacheNames.map((cacheName) => caches.delete(cacheName)));
  await self.clients.claim();
}

/**
 * Chemin d'une requête dans la copie hors ligne (l'adresse de l'app elle-même = index.html).
 * @param {Request} request
 * @returns {string|null} null si le fichier n'en fait pas partie (pages test/ et paume/, autres sites)
 */
function findOfflineFilePath(request) {
  const requestUrl = new URL(request.url);
  const address = requestUrl.origin + requestUrl.pathname;
  if (request.method !== 'GET' || !address.startsWith(self.registration.scope)) return null;
  const filePath = address.slice(self.registration.scope.length) || 'index.html';
  return Object.hasOwn(OFFLINE_FILES, filePath) ? filePath : null;
}

/**
 * Fichier de la copie ; du réseau si le navigateur a effacé la copie.
 * @param {Request} request
 * @param {string} filePath
 * @returns {Promise<Response>}
 */
async function answerFromOfflineCopy(request, filePath) {
  const cache = await caches.open(CACHE_NAME);
  return (await cache.match(new URL(filePath, self.registration.scope).href)) ?? fetch(request);
}

self.addEventListener('install', (installEvent) => installEvent.waitUntil(installOfflineCopy()));
self.addEventListener('activate', (activateEvent) => activateEvent.waitUntil(activateOfflineCopy()));
self.addEventListener('fetch', (fetchEvent) => {
  const filePath = findOfflineFilePath(fetchEvent.request);
  if (filePath) fetchEvent.respondWith(answerFromOfflineCopy(fetchEvent.request, filePath));
});
