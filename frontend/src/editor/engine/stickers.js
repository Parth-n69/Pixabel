/**
 * @module stickers.js
 * 24 100% ORIGINAL handcrafted SVG vector stickers across 6 luxury categories:
 * - Hearts (4)
 * - Stars (4)
 * - Speech Bubbles (4)
 * - Arrows (4)
 * - Badges (4)
 * - Frames (4)
 *
 * Drawn purely with vector SVG paths in a 100x100 viewBox.
 * Fully recolorable via fill & stroke in the Pixabel editor.
 */

export const STICKER_CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'hearts', label: 'Hearts' },
  { id: 'stars', label: 'Stars' },
  { id: 'bubbles', label: 'Bubbles' },
  { id: 'arrows', label: 'Arrows' },
  { id: 'badges', label: 'Badges' },
  { id: 'frames', label: 'Frames' },
];

export const STICKERS = [
  // ── 1. HEARTS ─────────────────────────────────────────────
  {
    id: 'heart-classic',
    name: 'Classic Heart',
    category: 'hearts',
    viewBox: '0 0 100 100',
    path: 'M 50,28 C 50,14 38,4 25,4 C 11,4 0,15 0,30 C 0,54 36,78 50,96 C 64,78 100,54 100,30 C 100,15 89,4 75,4 C 62,4 50,14 50,28 Z',
  },
  {
    id: 'heart-sparkle',
    name: 'Sparkle Heart',
    category: 'hearts',
    viewBox: '0 0 100 100',
    path: 'M 44,28 C 44,15 34,6 22,6 C 10,6 0,16 0,30 C 0,52 32,75 44,92 C 56,75 88,52 88,30 C 88,16 78,6 66,6 C 57,6 49,12 46,20 C 46,20 45,20 44,28 Z M 80,4 Q 80,14 70,14 Q 80,14 80,24 Q 80,14 90,14 Q 80,14 80,4 Z',
  },
  {
    id: 'heart-double',
    name: 'Double Hearts',
    category: 'hearts',
    viewBox: '0 0 100 100',
    path: 'M 65,18 C 65,9 58,2 50,2 C 42,2 35,9 35,17 C 35,32 55,47 65,58 C 75,47 95,32 95,17 C 95,9 88,2 80,2 C 72,2 65,9 65,18 Z M 35,38 C 35,26 27,18 18,18 C 8,18 0,26 0,38 C 0,56 22,76 35,92 C 48,76 70,56 70,38 C 70,26 62,18 52,18 C 43,18 35,26 35,38 Z',
  },
  {
    id: 'heart-cupid',
    name: 'Cupid Heart',
    category: 'hearts',
    viewBox: '0 0 100 100',
    path: 'M 50,28 C 50,14 38,4 25,4 C 11,4 0,15 0,30 C 0,54 36,78 50,96 C 64,78 100,54 100,30 C 100,15 89,4 75,4 C 62,4 50,14 50,28 Z M 8,88 L 22,74 L 18,70 L 6,80 L 2,76 L 14,64 L 10,60 L 2,68 L 2,88 Z M 80,20 L 98,2 L 86,2 L 80,8 L 74,2 L 74,14 Z',
  },

  // ── 2. STARS ──────────────────────────────────────────────
  {
    id: 'star-sparkle-4',
    name: 'Diamond Sparkle',
    category: 'stars',
    viewBox: '0 0 100 100',
    path: 'M 50,0 Q 50,50 0,50 Q 50,50 50,100 Q 50,50 100,50 Q 50,50 50,0 Z',
  },
  {
    id: 'star-badge-8',
    name: '8-Point Star',
    category: 'stars',
    viewBox: '0 0 100 100',
    path: 'M 50,0 L 61,35 L 96,25 L 72,50 L 96,75 L 61,65 L 50,100 L 39,65 L 4,75 L 28,50 L 4,25 L 39,35 Z',
  },
  {
    id: 'star-shooting',
    name: 'Shooting Star',
    category: 'stars',
    viewBox: '0 0 100 100',
    path: 'M 28,6 L 35,24 L 54,24 L 38,36 L 44,54 L 28,42 L 12,54 L 18,36 L 2,24 L 21,24 Z M 48,46 C 65,55 78,72 96,94 L 88,96 C 72,76 58,62 42,54 Z M 60,34 C 74,45 86,62 98,82 L 92,84 C 80,66 70,51 56,42 Z',
  },
  {
    id: 'star-cluster',
    name: 'Star Cluster',
    category: 'stars',
    viewBox: '0 0 100 100',
    path: 'M 45,10 Q 45,35 20,35 Q 45,35 45,60 Q 45,35 70,35 Q 45,35 45,10 Z M 78,45 Q 78,60 63,60 Q 78,60 78,75 Q 78,60 93,60 Q 78,60 78,45 Z M 22,65 Q 22,75 12,75 Q 22,75 22,85 Q 22,75 32,75 Q 22,75 22,65 Z',
  },

  // ── 3. SPEECH BUBBLES ─────────────────────────────────────
  {
    id: 'bubble-round',
    name: 'Round Bubble',
    category: 'bubbles',
    viewBox: '0 0 100 100',
    path: 'M 50,10 C 25,10 5,26 5,46 C 5,57 12,67 24,74 L 16,90 L 36,80 C 40,81 45,82 50,82 C 75,82 95,66 95,46 C 95,26 75,10 50,10 Z',
  },
  {
    id: 'bubble-comic',
    name: 'Comic Bubble',
    category: 'bubbles',
    viewBox: '0 0 100 100',
    path: 'M 15,12 L 85,12 C 91,12 96,17 96,23 L 96,61 C 96,67 91,72 85,72 L 45,72 L 24,88 L 29,72 L 15,72 C 9,72 4,67 4,61 L 4,23 C 4,17 9,12 15,12 Z',
  },
  {
    id: 'bubble-thought',
    name: 'Thought Bubble',
    category: 'bubbles',
    viewBox: '0 0 100 100',
    path: 'M 30,22 C 32,12 44,8 54,12 C 62,6 74,9 78,18 C 88,18 95,27 94,36 C 98,45 95,57 86,62 C 84,72 72,76 64,72 C 54,78 40,76 34,68 C 24,70 14,63 12,54 C 4,48 4,36 12,28 C 14,18 24,16 30,22 Z M 22,80 A 5,5 0 1,1 22,90 A 5,5 0 1,1 22,80 Z M 12,92 A 3,3 0 1,1 12,98 A 3,3 0 1,1 12,92 Z',
  },
  {
    id: 'bubble-shout',
    name: 'Shout Burst',
    category: 'bubbles',
    viewBox: '0 0 100 100',
    path: 'M 50,6 L 62,22 L 82,14 L 78,32 L 96,40 L 82,54 L 92,72 L 72,70 L 68,90 L 52,76 L 36,92 L 32,74 L 8,82 L 18,64 L 4,48 L 20,40 L 14,22 L 34,26 Z',
  },

  // ── 4. ARROWS ─────────────────────────────────────────────
  {
    id: 'arrow-curved',
    name: 'Curved Swoop',
    category: 'arrows',
    viewBox: '0 0 100 100',
    path: 'M 15,85 C 20,45 45,20 80,20 L 80,6 L 100,28 L 80,50 L 80,36 C 52,36 34,54 28,85 Z',
  },
  {
    id: 'arrow-chunky',
    name: 'Chunky Arrow',
    category: 'arrows',
    viewBox: '0 0 100 100',
    path: 'M 8,36 L 54,36 L 54,16 L 94,50 L 54,84 L 54,64 L 8,64 Z',
  },
  {
    id: 'arrow-chevron-double',
    name: 'Double Chevron',
    category: 'arrows',
    viewBox: '0 0 100 100',
    path: 'M 10,14 L 46,50 L 10,86 L 24,86 L 60,50 L 24,14 Z M 44,14 L 80,50 L 44,86 L 58,86 L 94,50 L 58,14 Z',
  },
  {
    id: 'arrow-loop',
    name: 'Loop Arrow',
    category: 'arrows',
    viewBox: '0 0 100 100',
    path: 'M 50,16 C 68,16 82,30 82,48 C 82,66 68,80 50,80 C 36,80 24,71 19,58 L 33,54 C 36,61 42,66 50,66 C 60,66 68,58 68,48 C 68,38 60,30 50,30 L 50,42 L 26,23 L 50,4 Z',
  },

  // ── 5. BADGES ─────────────────────────────────────────────
  {
    id: 'badge-rosette',
    name: 'Rosette Award',
    category: 'badges',
    viewBox: '0 0 100 100',
    path: 'M 50,6 C 54,6 57,9 60,11 C 64,10 68,10 71,13 C 74,15 76,19 79,21 C 83,23 85,27 86,31 C 88,35 88,39 88,43 C 89,47 87,51 86,55 C 84,59 81,62 78,65 L 86,94 L 70,86 L 56,94 L 62,68 C 58,70 54,71 50,71 C 46,71 42,70 38,68 L 44,94 L 30,86 L 14,94 L 22,65 C 19,62 16,59 14,55 C 13,51 11,47 12,43 C 12,39 12,35 14,31 C 15,27 17,23 21,21 C 24,19 26,15 29,13 C 32,10 36,10 40,11 C 43,9 46,6 50,6 Z',
  },
  {
    id: 'badge-shield',
    name: 'Noble Shield',
    category: 'badges',
    viewBox: '0 0 100 100',
    path: 'M 50,6 L 88,18 C 88,56 50,88 50,94 C 50,88 12,56 12,18 Z',
  },
  {
    id: 'badge-ribbon',
    name: 'Banner Ribbon',
    category: 'badges',
    viewBox: '0 0 100 100',
    path: 'M 20,32 L 80,32 L 74,58 L 26,58 Z M 20,32 L 6,18 L 16,42 L 2,64 L 24,56 Z M 80,32 L 94,18 L 84,42 L 98,64 L 76,56 Z',
  },
  {
    id: 'badge-seal',
    name: 'Luxury Seal',
    category: 'badges',
    viewBox: '0 0 100 100',
    path: 'M 50,4 L 59,12 L 70,8 L 76,19 L 88,19 L 90,31 L 100,36 L 97,48 L 100,60 L 90,65 L 88,77 L 76,77 L 70,88 L 59,84 L 50,92 L 41,84 L 30,88 L 24,77 L 12,77 L 10,65 L 0,60 L 3,48 L 0,36 L 10,31 L 12,19 L 24,19 L 30,8 L 41,12 Z',
  },

  // ── 6. FRAMES ─────────────────────────────────────────────
  {
    id: 'frame-polaroid',
    name: 'Photo Frame',
    category: 'frames',
    viewBox: '0 0 100 100',
    path: 'M 6,4 L 94,4 C 96,4 98,6 98,8 L 98,92 C 98,94 96,96 94,96 L 6,96 C 4,96 2,94 2,92 L 2,8 C 2,6 4,4 6,4 Z M 12,12 L 12,72 L 88,72 L 88,12 Z',
  },
  {
    id: 'frame-corners',
    name: 'Photo Corners',
    category: 'frames',
    viewBox: '0 0 100 100',
    path: 'M 4,4 L 32,4 L 32,12 L 12,12 L 12,32 L 4,32 Z M 96,4 L 68,4 L 68,12 L 88,12 L 88,32 L 96,32 Z M 4,96 L 32,96 L 32,88 L 12,88 L 12,68 L 4,68 Z M 96,96 L 68,96 L 68,88 L 88,88 L 88,68 L 96,68 Z',
  },
  {
    id: 'frame-oval-ornate',
    name: 'Cameo Border',
    category: 'frames',
    viewBox: '0 0 100 100',
    path: 'M 50,4 C 76,4 96,24 96,50 C 96,76 76,96 50,96 C 24,96 4,76 4,50 C 4,24 24,4 50,4 Z M 50,12 C 28,12 12,29 12,50 C 12,71 28,88 50,88 C 72,88 88,71 88,50 C 88,29 72,12 50,12 Z M 50,16 L 53,20 L 47,20 Z M 50,84 L 53,80 L 47,80 Z M 16,50 L 20,47 L 20,53 Z M 84,50 L 80,47 L 80,53 Z',
  },
  {
    id: 'frame-geometric',
    name: 'Art Deco Frame',
    category: 'frames',
    viewBox: '0 0 100 100',
    path: 'M 4,4 L 96,4 L 96,96 L 4,96 Z M 10,10 L 10,90 L 90,90 L 90,10 Z M 50,12 L 88,50 L 50,88 L 12,50 Z M 50,20 L 20,50 L 50,80 L 80,50 Z',
  },
];
