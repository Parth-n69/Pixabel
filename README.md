# Pixabel — Luxury AI Image Generator & Editor

Generate stunning images from text prompts and edit them with precision using state-of-the-art diffusion models. Pixabel pairs a high-performance Flask API backend with an elegant, responsive React + Vite luxury client interface.

**AI Provider:** Cloudflare Workers AI (free daily tier)

![React](https://img.shields.io/badge/React-19-blue?logo=react)
![Vite](https://img.shields.io/badge/Vite-v8-purple?logo=vite)
![Python](https://img.shields.io/badge/Python-3.9+-blue?logo=python)
![Flask](https://img.shields.io/badge/Flask-3.x-lightgrey?logo=flask)
![License](https://img.shields.io/badge/License-MIT-green)

---

## 🗂️ Project Structure

```
image-gen-application/
├── backend/
│   ├── app.py                  # Flask API server with CORS
│   ├── models_config.py        # Centralized Cloudflare model registry
│   ├── providers/
│   │   └── cloudflare.py       # Cloudflare Workers AI provider
│   ├── .env                    # API keys & config (not committed)
│   ├── .env.example            # Backend env template
│   └── requirements.txt        # Python dependencies
├── frontend/
│   ├── public/                 # Static assets & icons
│   ├── src/
│   │   ├── components/         # Shared UI: Header, Tabs, Modal, Toast, Skeleton, etc.
│   │   ├── context/            # ThemeContext & AuthContext
│   │   ├── hooks/              # useCountdown, useGenerations
│   │   ├── lib/                # api.js, storage.js, supabase.js, autocorrect.js, download.js
│   │   ├── pages/              # Home, Login, ResetPassword, Profile, Terms, Privacy, NotFound
│   │   ├── styles/             # theme.css (luxury tokens, dark/light modes)
│   │   ├── App.jsx             # React Router route definitions
│   │   └── main.jsx            # Application entrypoint
│   ├── .env.local              # Local environment variables (git-ignored)
│   ├── .env.example            # Frontend env template
│   ├── vercel.json             # SPA production rewrite configuration
│   ├── vite.config.js          # Vite config (port 5173)
│   └── package.json            # React & Vite dependencies
└── README.md
```

---

## 🚀 Getting Started

### Prerequisites

- **Node.js 18+** & npm installed
- **Python 3.9+** installed
- A free **Cloudflare** account (for free daily image generation)
- A **Supabase** project for authentication

---

### 1. Backend Setup (Flask)

```bash
cd backend

# Create a virtual environment
python -m venv venv

# Activate it
# Windows:
venv\Scripts\activate
# macOS/Linux:
source venv/bin/activate

# Install dependencies
pip install -r requirements.txt
```

Create `backend/.env` with your credentials:

```ini
# ── Cloudflare Workers AI (free daily tier) ──
CLOUDFLARE_ACCOUNT_ID=your_account_id_here
CLOUDFLARE_API_TOKEN=your_api_token_here

# ── Rate limits (optional — defaults shown) ──
DAILY_LIMIT=20
CF_DAILY_LIMIT=20
CF_PER_MINUTE=5
```

Start the Flask server:

```bash
python app.py
```

The API runs on **http://127.0.0.1:5000**.

---

### 2. Frontend Setup (React + Vite)

```bash
cd frontend

# Install dependencies
npm install

# Start development server
npm run dev
```

The client will be running on **http://localhost:5173**.

Create `frontend/.env.local`:

```ini
VITE_API_URL=http://127.0.0.1:5000
VITE_SUPABASE_URL=https://your-project-id.supabase.co
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key_here
```

---

## 🔑 Provider Architecture

Pixabel is built exclusively on **Cloudflare Workers AI**:

| Provider | Status | Badge | Models |
|---|---|---|---|
| **Cloudflare Workers AI** | Active | "Free daily" | FLUX.1 Schnell, SDXL Lightning, Stable Diffusion XL |

- Direct integration via the Cloudflare Workers AI REST API.
- Generates high-resolution images with fast response times.
- Supports image-to-image restyling directly through SDXL Lightning.
- Credentials are read from `backend/.env` only and never exposed to the frontend or logs.

---

## 🎨 Feature Overview

### 1. Generate Tab
- **Cloudflare Models:** FLUX.1 Schnell, SDXL Lightning, and Stable Diffusion XL.
- **Default Model:** FLUX.1 Schnell on Cloudflare Workers AI.
- **Style Presets:** Realistic Photo, Anime, 3D Render, Digital Art, Oil Painting.
- **Aspect Ratios:** Square (1024×1024), Portrait (1024×1536), Landscape (1536×1024).
- **Multiline Prompts:** Auto-expanding prompt input up to 1000 characters with Shift+Enter newlines and seamless clipboard paste.
- **Advanced Controls:** Negative prompt input and AI Quality Enhancer toggle.
- **Prompt Autocorrect:** 100+ word dictionary correcting common prompt typos on space/Enter with toasts.
- **Collapsible Sidebar:** Inspiration prompts and recent creations history.
- **IndexedDB Auto-Save:** Every generation is automatically saved locally with metadata.
- **Rate Limit Display:** "X images left today" shown under the Generate button.

### 2. Gallery Tab
- **Filters:** View All, Favorites, or Edited creations.
- **Hover Card Overlays:** Quick actions for Favorite, Edit, Download, and Delete.
- **Lightbox Modal:** Full-resolution view with generation metadata, negative prompt, and **"Reuse Settings"** button.
- **Clear History Dialog:** Delete local history with option to preserve favorited creations.

### 3. Pixabel Multi-Layer Editor

The Pixabel Editor is a full-featured, non-destructive, multi-layer creative image & raster/vector suite:

- **Layer Types & Hierarchical Groups:** Image layers, vector Text layers (Google/local fonts, shadows, strokes), Vector Shapes & handcrafted Stickers, Paint layers (bitmap brush/eraser/bucket/gradient), Fill layers (solid & 2–5 stop linear/radial gradients), and nested Layer Groups (up to 3 levels, isolated blend modes, drag-and-drop reparenting, `Ctrl+G` / `Ctrl+Shift+G` / `Ctrl+E`).
- **Paint, Bucket & Gradient Tools:** Pressure-aware smooth quadratic Brush (`B`) & Eraser (`E`) with `[`/`]` size and `Shift+[`/`]` hardness, Paint Bucket & Gradient Fill (`G`), Eyedropper (`I` / `Alt+Click`), shared Recent Colors palette, and dirty-rectangle rendering for 4096×4096 responsiveness.
- **Selections & Magic Wand:** Rectangle/Ellipse Marquee (`M`), Freehand/Polygonal Lasso (`L`), Web Worker Magic Wand (`W`), Color Range, Grow/Shrink/Smooth/Feather Modify tools, Refine Edge overlay dialog, Layer via Copy (`Ctrl+J`), and zoom-crisp marching ants (`prefers-reduced-motion` aware).
- **Layer Masks & Clipping Masks:** Reveal All, Hide All, From Selection masks editable with Brush/Eraser, invert/enable/disable/apply/delete, red rubylith mask overlay (`\`), and `Clip to layer below` (`Alt+Click`).
- **Curves, Levels & Live Adjustments:** Hardware-accelerated LUT filter combining RGB + per-channel Levels (`black`/`gamma`/`white` + Auto) & monotone cubic spline Curves alongside Brightness, Contrast, Saturation, Blur, Grayscale, Sepia, and Invert + live Histogram.
- **Document Geometry:** Non-destructive Crop tool (`C`) with aspect ratios, Image Size resampling with lock aspect, and Canvas Size with 9-point anchor grid.
- **History Timeline, Snapshots, Grid & Clipboard:** Readable step history panel (`History` tab) with jump-to-step, up to 5 memory-capped Snapshots, Clear History confirmation, configurable artboard Grid + magnetic Snap Guides (`Alt` bypass), and full Copy/Cut/Paste/Paste-in-Place (`Ctrl+C`, `Ctrl+X`, `Ctrl+V`, `Ctrl+Shift+V`) with system PNG clipboard interop.
- **Viewport, Export & Autosave:** 5%–800% smooth `rAF` pan/zoom (`Space+Drag`, Hand `H`, Zoom `Z`), 1x/2x PNG/JPG/WebP export (4096px clamp), Save to Gallery, and 2-second debounced IndexedDB autosave with session recovery.

---

## 🏗️ Pixabel Editor Architecture

The editor is architected around the unidirectional data flow pattern where the Document Store is the single source of truth, and Fabric.js is strictly a reactive view.

```
                    ┌──────────────────────────┐
                    │      Document Store      │
                    │   (Zustand + Immer.js)   │
                    └────────────┬─────────────┘
                                 │
                 ┌───────────────┴───────────────┐
                 ▼                               ▼
       ┌───────────────────┐           ┌───────────────────┐
       │   FabricAdapter   │           │   React UI Tree   │
       │   (Fabric.js)     │           │  (Toolbar/Panels) │
       └─────────┬─────────┘           └───────────────────┘
                 │
                 ▼
       ┌───────────────────┐
       │    AssetStore     │ ◄─── IndexedDB Draft Autosave
       │ (Lossless Blobs)  │
       └───────────────────┘
```

### 1. Document Model & Immer Patch History
- **Document Schema:** Defined in `frontend/src/editor/document/schema.js`. Every document contains an ID, dimensions (clamped at 4096px), background fill, and an ordered array of layers with transform, opacity, blendMode, and adjustment states.
- **Patch-Based History:** Actions in `actions.js` are executed with Immer's `produceWithPatches`. Each user gesture generates minimal forward and inverse JSON patches stored in `_undoStack` and `_redoStack` (capped at 100 steps).
- **Gesture Coalescing:** High-frequency gestures (e.g. dragging an adjustment slider, continuous arrow key nudging) are framed with `beginGesture()` and `endGesture()`. The intermediate states are coalesced into a single undo/redo patch, guaranteeing that one undo returns the user exactly to their baseline.

### 2. AssetStore (Zero Pixel Baking)
- Defined in `frontend/src/editor/engine/assetStore.js`. Raw image files and edited frames are stored as binary `Blob` objects in an in-memory cache keyed by `assetId`.
- Image filters, rotations, and scalings are never baked into pixels during composition. When rendering or exporting, the engine references the clean master asset, preventing generational compression loss.

### 3. Viewport & FabricAdapter
- **FabricAdapter (`frontend/src/editor/engine/adapter.js`):** Subscribes to the document store and synchronizes canvas objects. Renders an artboard with a luxury dark checkerboard transparency pattern (`#26262c` / `#1e1e23`) with champagne gold border accents.
- **ViewportController (`frontend/src/editor/engine/viewport.js`):** Controls canvas zoom (5% to 800%) and panning. Supports Space+drag panning, middle-click pan, wheel zoom toward pointer coordinates, pinch gestures, and dedicated Move (`V`) and Hand (`H`) tools. All pan/zoom operations are throttled via `requestAnimationFrame` for 60/120 FPS performance.

### 4. Live Adjustment Filters
- Adjusted via `PropertiesPanel.jsx` and rendered via Fabric filters (`Brightness`, `Contrast`, `Saturation`, `Blur`, `Grayscale`, `Sepia`, `Invert`).
- Throttled via `requestAnimationFrame` with pending ref cancellation. Fabric objects compute filters directly on hardware using WebGL when available.

### 5. SDXL Lightning AI Restyle
- Accessible in the Properties Panel. Sends the selected layer's data URL to the backend `/edit` endpoint (or Cloudflare Workers AI `sdxl-lightning` img2img).
- Automatically inserts the generated image as a new layer named `"AI edit"` directly above the selected layer, keeping the original layer intact and enabling easy layer toggling, opacity blending, and undo.

### 6. Export Engine & Autosave
- **Export Engine (`frontend/src/editor/engine/exportEngine.js`):** Flattens visible layers into an offscreen canvas at 1x or 2x resolution (capped at 4096px on the longest side). Exports to PNG (preserving transparency), JPG (with user-selected background color), or WebP with configurable quality.
- **Persistence (`frontend/src/editor/document/persistence.js`):** Debounces document and asset saves to IndexedDB after 2 seconds of idle time. Reloading the page prompts the user to restore their editing session.

---

## ⌨️ Keyboard Shortcuts

| Shortcut | Action | Scope / Condition |
|---|---|---|
| <kbd>V</kbd> / <kbd>H</kbd> / <kbd>Z</kbd> | Move / Hand pan / Zoom tool | Canvas viewport |
| <kbd>M</kbd> / <kbd>L</kbd> / <kbd>W</kbd> | Marquee / Lasso / Magic Wand | Canvas viewport |
| <kbd>C</kbd> / <kbd>T</kbd> / <kbd>U</kbd> | Crop / Text / Shape tool | Canvas viewport |
| <kbd>B</kbd> / <kbd>E</kbd> / <kbd>G</kbd> / <kbd>I</kbd> | Brush / Eraser / Bucket or Gradient / Eyedropper | Canvas viewport |
| <kbd>[</kbd> / <kbd>]</kbd> | Brush size − / + | Paint & Mask |
| <kbd>Shift</kbd> + <kbd>[</kbd> / <kbd>]</kbd> | Brush hardness − / + | Paint & Mask |
| <kbd>Alt</kbd> + Click (Brush) | Sample color with Eyedropper | Brush tool |
| <kbd>Alt</kbd> + Drag (Move) | Temporarily disable Snap Guides | Move tool |
| <kbd>Space</kbd> + Drag | Temporary Pan | Canvas viewport |
| <kbd>Ctrl</kbd> + <kbd>+</kbd> / <kbd>-</kbd> / <kbd>0</kbd> / <kbd>1</kbd> | Zoom In / Out / Fit / 100% | Global (not typing) |
| <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Ctrl</kbd> + <kbd>Y</kbd> | Undo / Redo (or <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd>) | Global (not typing) |
| <kbd>Ctrl</kbd> + <kbd>C</kbd> / <kbd>X</kbd> / <kbd>V</kbd> | Copy / Cut / Paste layer, selection pixels, or external image | Global (not typing) |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>V</kbd> | Paste in place (exact coordinates) | Global (not typing) |
| <kbd>Ctrl</kbd> + <kbd>D</kbd> | Duplicate selected layer | Layer selected |
| <kbd>Ctrl</kbd> + <kbd>G</kbd> / <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>G</kbd> | Group / Ungroup layers | Layer / Group selected |
| <kbd>Ctrl</kbd> + <kbd>E</kbd> | Merge selected group | Group selected |
| <kbd>Ctrl</kbd> + <kbd>A</kbd> / <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>A</kbd> | Select All / Deselect (or <kbd>Esc</kbd>) | Global (not typing) |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>I</kbd> / <kbd>Ctrl</kbd> + <kbd>J</kbd> | Invert Selection / Layer via Copy | Global / Layer selected |
| <kbd>\\</kbd> | Toggle red layer mask overlay | Layer with mask |
| <kbd>Delete</kbd> / <kbd>Backspace</kbd> | Clear selection pixels on paint layer or Delete layer | Layer unlocked |
| <kbd>Ctrl</kbd> + <kbd>]</kbd> / <kbd>[</kbd> | Bring layer forward / Send layer backward | Layer selected |
| <kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd> (+ <kbd>Shift</kbd>) | Nudge layer 1px (10px with Shift) | Layer unlocked |
| <kbd>?</kbd> | Open Shortcuts Help modal | Global (not typing) |

---

## ✅ Phase B Feature Parity Checklist (Parts 0–12)

Every Phase B capability has been implemented and verified across the test suite (`part1`–`part12`, `upgradePhaseB`, `document`):

| Phase B Part & Feature | Status | Notes / Verification |
|---|---|---|
| **Part 0: Architecture & Pixel History Rule** | ✅ Verified | `schemaVersion: 2`, immutable `AssetStore` with 20-bitmap LRU, 200MB memory cap & GC (`upgradePhaseB.test.js`). |
| **Part 1: Crop, Image Size & Canvas Size** | ✅ Verified | Interactive `CropOverlay`, proportional Image Size, 9-anchor Canvas Size, paint/mask sync (`part1_crop_resize.test.js`). |
| **Part 2: Typography & Text Layers** | ✅ Verified | On-canvas `IText`, font family/weight/style, color, outline, shadow, letter/line spacing (`part2_text.test.js`). |
| **Part 3: Vector Shapes & Stickers** | ✅ Verified | Rect, Ellipse, Triangle, Line, Arrow, Star, Polygon + curated vector SVG sticker pack (`part3_shapes_stickers.test.js`). |
| **Part 4: Paint Layers, Brush & Eraser** | ✅ Verified | Quadratic smoothing, pressure, `[`/`]` size & `Shift+[`/`]` hardness, dirty-rect rendering (`part4_paint.test.js`). |
| **Part 5: Fill Layers, Gradients & Eyedropper** | ✅ Verified | 2–5 stop linear/radial Gradient Editor, Paint Bucket (`G`), Gradient Fill (`G`), Eyedropper (`I`) (`part5_fills_eyedropper.test.js`). |
| **Part 7: Curves & Levels** | ✅ Verified | RGB & channel Histogram, Levels (Black/Gamma/White/Auto), monotone cubic spline Curves LUT (`part7_curves_levels.test.js`). |
| **Part 8: Selections** | ✅ Verified | 8-bit selection mask (view state), Marquee (`M`), Lasso (`L`), Shift/Alt modes, Ctrl+J Copy Layer (`part8_selections.test.js`). |
| **Part 9: Magic Wand & Selection Refinement** | ✅ Verified | Scanline Worker Magic Wand (`W`), Color Range, Grow/Shrink/Smooth/Feather, Refine Edge (`part9_magic_wand_refine.test.js`). |
| **Part 10: Layer Masks & Clipping Masks** | ✅ Verified | Reveal/Hide/Selection masks, Brush/Eraser mask painting, Invert/Apply/Delete, `\` overlay, Clipping (`part10_masks.test.js`). |
| **Part 11: Layer Groups** | ✅ Verified | Flat `parentId` hierarchy up to 3 levels, isolated group compositing, drag reparenting, Merge Group (`part11_groups.test.js`). |
| **Part 12: Editor UX & 4096px Stress Check** | ✅ Verified | History panel + 5 Snapshots, Grid & Snap Guides, Clipboard Cut/Copy/Paste + PNG interop, shortcuts, 4K check (`part12_ux.test.js`). |
| **Phase A Legacy Parity** | ✅ Verified | All original Edit tab features (Gallery load, Adjustments, AI Restyle, Export, Autosave) & v1 migration preserved. |

### 4. Profile & Preferences
- **Overview:** Deterministic gradient avatar with initials, member since, last sign-in, and generation statistics.
- **Account:** Edit full name and username with client validation.
- **Security:** Current password verification, password strength meter, requirement checklist, and global sign-out across all devices (`scope: 'global'`).
- **Preferences:** Default theme, model, style preset, and aspect ratio saved to user metadata and local storage.

---

## 💎 Design System & Aesthetics

- **Typography:** *Cormorant Garamond* (headings & logo) and *Inter* (UI controls).
- **Color Palette:** Curated dark/light theme tokens with champagne gold accents (`#d4af37`), soft glows, and noise grain overlay.
- **Theme Switcher:** Dark, Light, and System modes with zero-flash initial loading.
- **Animations:** Subtle glassmorphism, shimmers, and accessible `prefers-reduced-motion` overrides.

---

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| **Frontend Framework** | React 19, Vite 8, React Router v7 |
| **Authentication & Cloud** | Supabase Auth (`@supabase/supabase-js`) |
| **Local Storage** | IndexedDB (`PixableDB` store) |
| **Styling** | Vanilla CSS tokens & variables (Theme System) |
| **Backend API** | Python 3, Flask, flask-cors, requests |
| **AI Provider** | Cloudflare Workers AI (FLUX.1 Schnell, SDXL Lightning, Stable Diffusion XL) |

---

## 📄 License

This project is licensed under the [MIT License](LICENSE).
