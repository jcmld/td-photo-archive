# Lightroom Classic Export Preset — "TD Photo Archive - Standard Reference"

Create this preset once. Then select photos in Lightroom, choose **File → Export with Preset → TD Photo Archive - Standard Reference**, and import the resulting folder into TD Photo Archive.

Lightroom stays the master: this only writes new JPEG copies to a folder. Your catalog and originals are not touched.

## Create the preset

1. In Lightroom Classic select any photo and open **File → Export…** (Ctrl/Cmd + Shift + E).
2. At the top, set **Export To:** *Hard Drive*.
3. Fill in each section:

| Section | Setting | Value |
|---|---|---|
| **Export Location** | Export To | Specific folder → your **TD Photo Archive** folder (e.g. `Documents/TD Photo Archive Exports`) |
| | Put in Subfolder | ✔ — type the path for this batch, e.g. `2026/Google Next 2026/General Session` (see folder structure below) |
| | Add to This Catalog | ✘ off |
| | Existing Files | *Ask what to do* |
| **File Naming** | Rename To | ✘ off — keeps the original filename (the archive uses it to match re-edits) |
| **File Settings** | Image Format | JPEG |
| | Quality | 80 |
| | Color Space | sRGB |
| | Limit File Size To | ✘ off |
| **Image Sizing** | Resize to Fit | ✔ **Long Edge** |
| | Size | **2048 pixels** |
| | Don't Enlarge | ✔ on |
| | Resolution | 72 pixels per inch (not used) |
| **Output Sharpening** | Sharpen For | Screen, Standard (optional) |
| **Metadata** | Include | **All Except Camera Raw Info** |
| | Remove Person Info | ✔ on |
| | Remove Location Info | ✔ on (GPS) — the archive also removes GPS by default |
| | Write Keywords as Lightroom Hierarchy | ✔ on (lets `Departments\|LED\|Curves`-style keywords pre-classify photos) |
| **Watermarking** | Watermark | ✘ off |
| **Post-Processing** | After Export | Do nothing |

4. In the left panel click **Add**, name it **TD Photo Archive - Standard Reference**, folder *User Presets*, **Create**.

### Other profiles

Duplicate the preset and change only **Image Sizing**:

| Preset name | Long edge | Use |
|---|---|---|
| TD Photo Archive - High Detail | 3840 px | equipment labels, serial numbers, wiring, rack fronts |
| TD Photo Archive - Original Resolution | Resize to Fit ✘ off | full-resolution technical reference (larger storage) |

In the archive, set **Settings → Stored rendition** to match (Standard Reference is the default). The archive never enlarges a smaller export.

## Recommended folder structure

```
TD Photo Archive Exports/
└── 2026/
    └── Google Next 2026/
        ├── General Session/
        ├── Breakout Rooms/
        ├── Registration/
        └── Site Survey/
```

- **Year / Event / Production space.** On import, pick the event and leave *Production space* on **From sub-folder names**: spaces are created from the third-level folder names automatically, and the event folder name is matched to existing events.
- Any other structure is accepted. Folder paths are always stored, so nothing needs reorganising in Lightroom.

## Optional: departments from Lightroom keywords

Keywords that exactly match a department or subcategory name pre-assign it (marked as *import*, not *verified*). Hierarchical keywords are best, for example:

```
Departments
├── LED
│   ├── Curves
│   └── Ground plates
└── Cameras
    └── Platforms
```

A subcategory that exists under two departments (for example *Lenses*, under both Cameras and Projection) is only assigned when its parent is also present.

## Optional: metadata manifest

Put a `manifest.csv` (or `.json`) in the folder to add or override metadata on import. Columns (any order):

```
filename,title,caption,keywords,rating,space,phase,departments,notes
JM_0412.jpg,Upstage curve,"ROE BP2V2, 10° curve",LED;ROE,4,General Session,installation,LED|Video Control,30 lb ballast per plate
```

Lists use `;` or `|`. `phase` accepts names like *load-in*, *rehearsals*, *show days*.
