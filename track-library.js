/**
 * PHANTOM-SYNTH — Persistent Local Track Library (IndexedDB)
 */

const DB_NAME = 'phantom_synth_tracks_db';
const DB_VERSION = 1;
const STORE_NAME = 'tracks';

export class TrackLibrary {
  constructor() {
    this._db = null;
  }

  async _openDB() {
    if (this._db) return this._db;
    if (typeof indexedDB === 'undefined') {
      throw new Error('IndexedDB is not supported in this browser.');
    }

    this._db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('addedAt', 'addedAt', { unique: false });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Failed to open track library DB'));
    });

    return this._db;
  }

  /**
   * Saves an audio file's raw ArrayBuffer metadata into IndexedDB.
   * @param {{ name: string, type: string, buffer: ArrayBuffer }} track
   * @returns {Promise<Object>}
   */
  async addTrack({ name, type, buffer }) {
    const db = await this._openDB();
    const record = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: name || 'Untitled Track',
      type: type || 'audio/mpeg',
      buffer,
      addedAt: Date.now(),
    };

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.add(record);

      req.onsuccess = () => resolve({
        id: record.id,
        name: record.name,
        type: record.type,
        addedAt: record.addedAt,
      });
      req.onerror = () => reject(req.error || new Error('Failed to save track'));
    });
  }

  /**
   * Returns saved track metadata ordered newest-first.
   * @returns {Promise<Array<{ id: string, name: string, type: string, addedAt: number }>>}
   */
  async listTracks() {
    const db = await this._openDB();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();

      req.onsuccess = () => {
        const items = (req.result || [])
          .map(({ id, name, type, addedAt }) => ({ id, name, type, addedAt }))
          .sort((a, b) => b.addedAt - a.addedAt);
        resolve(items);
      };
      req.onerror = () => reject(req.error || new Error('Failed to load saved tracks'));
    });
  }

  /**
   * Fetches a full track record including its ArrayBuffer.
   * @param {string} id
   * @returns {Promise<Object|null>}
   */
  async getTrack(id) {
    const db = await this._openDB();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);

      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error('Failed to retrieve track'));
    });
  }

  /**
   * Removes a track from IndexedDB by id.
   * @param {string} id
   * @returns {Promise<void>}
   */
  async removeTrack(id) {
    const db = await this._openDB();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(id);

      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error || new Error('Failed to delete track'));
    });
  }
}
